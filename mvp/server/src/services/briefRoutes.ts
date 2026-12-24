import { buildTopicSummaries, type TopicSummary } from './topicSummaries.js';
import type { Topic } from '../types/topic.js';
import type { TriageStore } from '../types/triage.js';
import { Router } from 'express';
import type { Response } from 'express';
import {
  readArticles,
  readBriefMembership,
  readBriefSeen,
  readBriefFullStories,
  readBriefSummaries,
  readCitationCheckLogs,
  readClaimEnrichments,
  readClaimMembership,
  readClaims,
  readClusterEnrichments,
  readEvidenceLinks,
  readMeta,
  readMuteRules,
  readTopics,
  readTriage,
} from '../store/index.js';
import type { Article, StoreMeta } from '../types/article.js';
import type { BriefSeenStore, BriefSummariesStore } from '../types/brief.js';
import type { BriefFullStoriesStore } from '../types/briefFullStory.js';
import type { CitationCheckLogStore } from '../types/citationGuard.js';
import { readAppVersion } from '../appVersion.js';
import { isSignedInSession, type Accounts } from '../auth/index.js';
import {
  OWNED_BATCH_ID,
  type BriefDegradedStore,
  buildBriefOverview,
  buildOwnedBatchInfo,
  buildOwnedCategoryMetadata,
  buildOwnedCategoriesResponse,
  buildOwnedStoriesResponse,
  buildTopicBriefBatchInfo,
  buildTopicBriefCategoriesResponse,
  buildTopicBriefStoriesResponse,
  ownedBriefFixtureEnrichments,
  resolveOwnedBriefArticles,
  type KiteBatchStoriesResponse,
} from './briefAdapter.js';
import { loadBriefClaims } from './briefClaims.js';
import { resolveRefreshIntervalHours } from './briefConfig.js';
import { getRefreshRunner } from './refreshRunner.js';
import { composeTopicBrief, currentProviderConfig, providerKeysOn, type TopicBrief } from './topicBrief.js';

export type CreateKiteBriefRouterDeps = {
  loadBriefClaims?: typeof loadBriefClaims;
  readArticles?: typeof readArticles;
  readTriage?: typeof readTriage;
  readTopics?: typeof readTopics;
  readMuteRules?: typeof readMuteRules;
  readBriefSeen?: typeof readBriefSeen;
  readBriefSummaries?: typeof readBriefSummaries;
  readBriefFullStories?: typeof readBriefFullStories;
  readCitationCheckLogs?: typeof readCitationCheckLogs;
  readMeta?: typeof readMeta;
  readBriefMembership?: typeof readBriefMembership;
  readClusterEnrichments?: typeof readClusterEnrichments;
  now?: () => Date;
  /** Default: the process refresh runner */
  isRefreshRunning?: () => boolean;
  /** In-flight run start, or null when idle. Default: the process refresh runner. */
  refreshRunningSince?: () => string | null;
  /** Read for `REFRESH_INTERVAL_HOURS`; default `process.env` */
  env?: NodeJS.ProcessEnv;
  /** User accounts, for the overview's `signedIn` (NEWS-256, NEWS-365). Absent: the session cookie decides. */
  accounts?: Accounts;
};

/**
 * Empty article store → the fixture stories; otherwise the topic Brief from triage kept records.
 * `degraded` lists regenerable stores that could not be read (treated as empty).
 */
type OwnedBrief =
  | { fixture: true; articles: Article[] }
  | {
    fixture: false;
    brief: TopicBrief;
    fullStories: BriefFullStoriesStore;
    citationCheckLogs: CitationCheckLogStore;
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
  const readSummaries = deps.readBriefSummaries ?? readBriefSummaries;
  const readFullStories = deps.readBriefFullStories ?? readBriefFullStories;
  const readCheckLogs = deps.readCitationCheckLogs ?? readCitationCheckLogs;
  const readServerMeta = deps.readMeta ?? readMeta;
  const readMembership = deps.readBriefMembership ?? readBriefMembership;

  return async function loadOwnedBrief(at: Date): Promise<OwnedBrief> {
    const stored = await readAllArticles();
    if (stored.length === 0) {
      const [membership, mutes] = await Promise.all([readMembership(), readMutes()]);
      const { articles } = resolveOwnedBriefArticles(
        stored,
        membership.acceptedClusterIds,
        at,
        mutes.rules,
      );
      return { fixture: true, articles };
    }

    const degraded: BriefDegradedStore[] = [];
    const [triage, topics, mutes, seen, summaries, fullStories, citationCheckLogs, meta] =
      await Promise.all([
        readTriageStore(),
        readTopicList(),
        readMutes(),
        readSeen().catch((): BriefSeenStore => {
          degraded.push('seen');
          return { seen: {}, updatedAt: null };
        }),
        readSummaries().catch((): BriefSummariesStore => {
          degraded.push('summaries');
          return { summaries: {}, updatedAt: null };
        }),
        readFullStories().catch((): BriefFullStoriesStore => {
          degraded.push('fullStories');
          return { fullStories: {}, updatedAt: null };
        }),
        // Missing / unreadable citation log → empty; old stories without a log still load.
        readCheckLogs().catch((): CitationCheckLogStore => ({ logs: {}, updatedAt: null })),
        readServerMeta(),
      ]);
    degraded.sort();
    const brief = composeTopicBrief({
      topics: topics.topics,
      muteRules: mutes.rules,
      articles: stored,
      triage,
      seen,
      summaries,
      refresh: meta.refresh ?? null,
      now: at,
    });
    return { fixture: false, brief, fullStories, citationCheckLogs, meta, degraded, triage, topics: topics.topics };
  };
}

/**
 * The My topics rows for a signed-in reader (keywords included), from the same Brief the
 * overview answers with: what the search route (NEWS-387) matches topics against.
 */
export function createTopicSummaryReader(deps: CreateKiteBriefRouterDeps = {}): () => Promise<TopicSummary[]> {
  const loadOwnedBrief = createOwnedBriefLoader(deps);
  const now = deps.now ?? (() => new Date());
  return async () => {
    const at = now();
    const owned = await loadOwnedBrief(at);
    if (owned.fixture) return [];
    const overview = buildBriefOverview({
      brief: owned.brief,
      meta: owned.meta,
      intervalHours: resolveRefreshIntervalHours(deps.env ?? process.env),
      running: false,
      runningSince: null,
      degraded: owned.degraded,
      providers: currentProviderConfig(deps.env ?? process.env),
    });
    return buildTopicSummaries({
      topics: owned.topics,
      sections: overview.sections,
      quiet: overview.quiet,
      triage: owned.triage,
      now: at,
    });
  };
}

/**
 * Kite-shaped brief endpoints: topics, counts, stories and claims. The app mounts
 * them after the session guard, so signed out each one is a 401 (NEWS-365). The
 * one brief read open signed out is `createBriefOverviewRouter`.
 */
export function createKiteBriefRouter(
  deps: CreateKiteBriefRouterDeps = {},
): Router {
  const loadClaims = deps.loadBriefClaims ?? loadBriefClaims;
  const readEnrichments = deps.readClusterEnrichments ?? readClusterEnrichments;
  const now = deps.now ?? (() => new Date());
  const router = Router();

  const loadOwnedBrief = createOwnedBriefLoader(deps);

  async function loadEnrichments() {
    const records = await readEnrichments();
    const map = new Map(
      records
        .filter((r) => r.enrichment !== null)
        .map((r) => [r.key, r.enrichment!] as const),
    );

    const fixture = ownedBriefFixtureEnrichments();
    for (const [key, enrichment] of fixture.entries()) {
      if (!map.has(key)) map.set(key, enrichment);
    }

    return map;
  }

  async function sendBatchInfo(res: Response): Promise<void> {
    const at = now();
    const owned = await loadOwnedBrief(at);
    res.json(
      owned.fixture
        ? buildOwnedBatchInfo(owned.articles)
        : buildTopicBriefBatchInfo(owned.brief, at),
    );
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
      let body: KiteBatchStoriesResponse | null;
      if (owned.fixture) {
        const limitRaw = req.query.limit;
        const limit =
          limitRaw !== undefined && limitRaw !== ''
            ? Number(limitRaw)
            : undefined;
        body = buildOwnedStoriesResponse(owned.articles, req.params.categoryId, {
          limit: Number.isFinite(limit) ? limit : undefined,
          enrichments: await loadEnrichments(),
        });
      } else {
        body = buildTopicBriefStoriesResponse(owned.brief, req.params.categoryId, {
          now: at,
          lastSuccess: owned.meta.refresh?.lastSuccess ?? null,
          fullStories: owned.fullStories.fullStories,
          citationCheckLogs: owned.citationCheckLogs.logs,
        });
      }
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
        owned.fixture
          ? buildOwnedCategoriesResponse(owned.articles)
          : buildTopicBriefCategoriesResponse(owned.brief, {
              now: at,
              lastSuccess: owned.meta.refresh?.lastSuccess ?? null,
            }),
      );
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  router.get('/batches/:batchId/claims', async (req, res) => {
    try {
      const batchId = req.params.batchId;
      if (batchId !== OWNED_BATCH_ID && batchId !== 'latest') {
        res.status(404).json({ error: 'Batch not found' });
        return;
      }

      const body = await loadClaims({
        readClaims,
        readEvidenceLinks,
        readArticles: deps.readArticles ?? readArticles,
        readMuteRules,
        readClaimMembership,
        readClaimEnrichments,
      });
      res.json({ ok: true, claims: body.claims });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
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
  const readServerMeta = deps.readMeta ?? readMeta;
  const now = deps.now ?? (() => new Date());
  const isRefreshRunning = deps.isRefreshRunning ?? (() => getRefreshRunner().isRunning());
  const refreshRunningSince =
    deps.refreshRunningSince ?? (() => getRefreshRunner().runningSince());
  const loadOwnedBrief = createOwnedBriefLoader(deps);
  const router = Router();

  /**
   * Topic Brief layout for Kite (NEWS-88): section order, top/"More" split,
   * quiet topics, refresh status and plain-language notices.
   */
  router.get('/brief/overview', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!(await isSignedInSession(req.session, deps.accounts))) {
        res.json({ ok: true, version: readAppVersion(), signedIn: false });
        return;
      }
      const env = deps.env ?? process.env;
      const owned = await loadOwnedBrief(now());
      const meta = owned.fixture ? await readServerMeta() : owned.meta;
      const overview = buildBriefOverview({
        brief: owned.fixture ? null : owned.brief,
        meta,
        intervalHours: resolveRefreshIntervalHours(env),
        running: isRefreshRunning(),
        runningSince: refreshRunningSince(),
        degraded: owned.fixture ? [] : owned.degraded,
        providers: currentProviderConfig(env),
      });
      const topics = owned.fixture
        ? []
        : buildTopicSummaries({
            topics: owned.topics,
            sections: overview.sections,
            quiet: overview.quiet,
            triage: owned.triage,
            now: now(),
          });
      res.json({
        ...overview,
        topics,
        version: readAppVersion(),
        keysOn: providerKeysOn(env),
        signedIn: true,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
  });

  return router;
}
