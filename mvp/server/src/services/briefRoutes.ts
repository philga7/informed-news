import { buildTopicSummaries, type TopicSummary } from './topicSummaries.js';
import type { Topic } from '../types/topic.js';
import type { TriageStore } from '../types/triage.js';
import { Router } from 'express';
import type { Response } from 'express';
import { readArticles, readBriefSeen, readMeta, readMuteRules, readTopics, readTriage } from '../store/index.js';
import type { StoreMeta } from '../types/article.js';
import type { BriefSeenStore } from '../types/brief.js';
import { readAppVersion } from '../appVersion.js';
import { isSignedInSession, type Accounts } from '../auth/index.js';
import {
  OWNED_BATCH_ID,
  type BriefDegradedStore,
  buildBriefOverview,
  buildOwnedCategoryMetadata,
  buildTopicBriefBatchInfo,
  buildTopicBriefCategoriesResponse,
  buildTopicBriefStoriesResponse,
} from './briefAdapter.js';
import { composeTopicBrief, type TopicBrief } from './topicBrief.js';

export type CreateKiteBriefRouterDeps = {
  readArticles?: typeof readArticles;
  readTriage?: typeof readTriage;
  readTopics?: typeof readTopics;
  readMuteRules?: typeof readMuteRules;
  readBriefSeen?: typeof readBriefSeen;
  readMeta?: typeof readMeta;
  now?: () => Date;
  /** User accounts, for the overview's `signedIn` (NEWS-256, NEWS-365). Absent: the session cookie decides. */
  accounts?: Accounts;
};

/** `degraded` lists regenerable stores that could not be read (treated as empty). */
type OwnedBrief = {
  brief: TopicBrief;
  meta: StoreMeta;
  degraded: BriefDegradedStore[];
  triage: TriageStore;
  topics: Topic[];
};

function isOwnedBatchId(batchId: string): boolean {
  return batchId === OWNED_BATCH_ID || batchId === 'latest';
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Loads the owned Brief the brief routes answer from (lifted out of `createKiteBriefRouter` for
 * NEWS-387's search route, with no change in behaviour).
 */
export function createOwnedBriefLoader(deps: CreateKiteBriefRouterDeps = {}): (at: Date) => Promise<OwnedBrief> {
  const readAllArticles = deps.readArticles ?? readArticles;
  const readTriageStore = deps.readTriage ?? readTriage;
  const readTopicList = deps.readTopics ?? readTopics;
  const readMutes = deps.readMuteRules ?? readMuteRules;
  const readSeen = deps.readBriefSeen ?? readBriefSeen;
  const readServerMeta = deps.readMeta ?? readMeta;

  return async function loadOwnedBrief(at: Date): Promise<OwnedBrief> {
    const degraded: BriefDegradedStore[] = [];
    const [articles, triage, topics, mutes, seen, meta] = await Promise.all([
      readAllArticles(),
      readTriageStore(),
      readTopicList(),
      readMutes(),
      readSeen().catch((): BriefSeenStore => {
        degraded.push('seen');
        return { seen: {}, updatedAt: null };
      }),
      readServerMeta(),
    ]);
    const brief = composeTopicBrief({
      topics: topics.topics,
      muteRules: mutes.rules,
      articles,
      triage,
      seen,
      refresh: meta.refresh ?? null,
      now: at,
    });
    return { brief, meta, degraded, triage, topics: topics.topics };
  };
}

function summariesOf(owned: OwnedBrief): TopicSummary[] {
  const { sections, quiet } = buildBriefOverview({ brief: owned.brief });
  return buildTopicSummaries({ topics: owned.topics, sections, quiet, triage: owned.triage });
}

/**
 * The My topics rows for a signed-in reader (keywords included), from the same Brief the
 * overview answers with: what the search route (NEWS-387) matches topics against.
 */
export function createTopicSummaryReader(deps: CreateKiteBriefRouterDeps = {}): () => Promise<TopicSummary[]> {
  const loadOwnedBrief = createOwnedBriefLoader(deps);
  const now = deps.now ?? (() => new Date());
  return async () => summariesOf(await loadOwnedBrief(now()));
}

/**
 * Kite-shaped brief endpoints: topics, counts and stories. The app mounts
 * them after the session guard, so signed out each one is a 401 (NEWS-365). The
 * one brief read open signed out is `createBriefOverviewRouter`.
 */
export function createKiteBriefRouter(
  deps: CreateKiteBriefRouterDeps = {},
): Router {
  const now = deps.now ?? (() => new Date());
  const router = Router();

  const loadOwnedBrief = createOwnedBriefLoader(deps);

  async function sendBatchInfo(res: Response): Promise<void> {
    const at = now();
    const owned = await loadOwnedBrief(at);
    res.json(buildTopicBriefBatchInfo(owned.brief, at));
  }

  router.get('/batches/latest', async (_req, res) => {
    try {
      await sendBatchInfo(res);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  router.get('/batches/:batchId/categories/:categoryId/stories', async (req, res) => {
    try {
      if (!isOwnedBatchId(req.params.batchId)) {
        res.status(404).json({ error: 'Batch not found' });
        return;
      }
      const at = now();
      const owned = await loadOwnedBrief(at);
      const body = buildTopicBriefStoriesResponse(owned.brief, req.params.categoryId, {
        now: at,
        lastSuccess: owned.meta.refresh?.lastSuccess ?? null,
      });
      if (!body) {
        res.status(404).json({ error: 'Category not found' });
        return;
      }
      res.json(body);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  router.get('/batches/:batchId/categories', async (req, res) => {
    try {
      if (!isOwnedBatchId(req.params.batchId)) {
        res.status(404).json({ error: 'Batch not found' });
        return;
      }
      const at = now();
      const owned = await loadOwnedBrief(at);
      res.json(
        buildTopicBriefCategoriesResponse(owned.brief, {
          now: at,
          lastSuccess: owned.meta.refresh?.lastSuccess ?? null,
        }),
      );
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  router.get('/categories/metadata', (_req, res) => {
    res.json(buildOwnedCategoryMetadata());
  });

  router.get('/chaos/history', (_req, res) => {
    res.json([]);
  });

  router.get('/batches/:batchId/chaos', (_req, res) => {
    res.status(404).json({ error: 'Chaos index not available for owned brief' });
  });

  router.get('/batches/:batchId', async (req, res) => {
    try {
      if (!isOwnedBatchId(req.params.batchId)) {
        res.status(404).json({ error: 'Batch not found' });
        return;
      }
      await sendBatchInfo(res);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  return router;
}

/** Where `createKiteBriefRouter`'s routes live; accountRoutes.test.ts fails when a new one is outside these. */
const SESSION_BRIEF_PATHS = ['/batches', '/categories/metadata', '/chaos/history'];

/**
 * Marks every answer under `createKiteBriefRouter`'s paths `private, no-cache` (NEWS-507): no shared
 * cache may keep it, and the browser asks the server before it uses its own copy, so the ETag and
 * the 304 keep working. The app mounts it ahead of the session guard, so the guard's 401 has it too.
 */
export function createBriefCacheRouter(): Router {
  const router = Router();
  router.use(SESSION_BRIEF_PATHS, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-cache');
    next();
  });
  return router;
}

/**
 * `GET /brief/overview`, the one brief read that answers signed out, so the app mounts it ahead of
 * the session guard. Signed out it says only the version and `signedIn: false`, which is all the
 * shell's header needs, and reads no store (NEWS-365). "Signed in" is the guard's own check.
 */
export function createBriefOverviewRouter(deps: CreateKiteBriefRouterDeps = {}): Router {
  const now = deps.now ?? (() => new Date());
  const loadOwnedBrief = createOwnedBriefLoader(deps);
  const router = Router();

  /**
   * Topic Brief layout (NEWS-88): section order, top/"More" split, quiet topics and notices.
   */
  router.get('/brief/overview', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!(await isSignedInSession(req.session, deps.accounts))) {
        res.json({ ok: true, version: readAppVersion(), signedIn: false });
        return;
      }
      const owned = await loadOwnedBrief(now());
      res.json({
        ...buildBriefOverview({ brief: owned.brief, degraded: owned.degraded }),
        topics: summariesOf(owned),
        version: readAppVersion(),
        signedIn: true,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
  });

  return router;
}
