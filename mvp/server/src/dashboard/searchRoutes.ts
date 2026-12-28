import { Router, type Request, type Response } from 'express';
import { createItemSearch, type ItemSearch } from '../embed/itemSearch.js';
import type { QueryVector } from '../embed/queryVector.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { readSources, readStoryList, storiesNewestFirst } from '../store/postgres/dashboardRead.js';
import { listFollowStates } from '../store/postgres/followStore.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import type { TopicSummary } from '../services/topicSummaries.js';
import { viewerFrom } from './dashboardRoutes.js';

/**
 * Cmd-K search (NEWS-387). Mounted on /api after the session guard.
 * GET /api/search?q= answers up to 5 matches in each of four groups:
 * - stories the viewer may see (the Stories page's read, so the dashboard's private,
 *   hidden and removed rules), by title or NOW line, newest entry first;
 * - desired topics the viewer has not hidden, by name or keyword, followed first, then
 *   the Brief's order;
 * - updates (NEWS-533): entries, Breaking and CFP items holding the words, then the closest
 *   by meaning (embed/itemSearch.ts);
 * - cited outlets from the Sources page's 30-day read, by name, most citations first.
 * The other three are a case-insensitive substring test in memory over reads the pages
 * already make. It writes nothing, and q is never logged.
 * A missing, blank, repeated or over-100-character q is 400. A missing database, a
 * rejected ready() or a failed story or outlet read is 503. A failed topic read (the Brief
 * or the viewer's topic states) leaves the topic group empty, and a failed update read the
 * update group.
 */

const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const BAD_QUERY = { ok: false, error: 'q must be 1 to 100 characters' } as const;

export const SEARCH_MAX_QUERY = 100;
export const SEARCH_GROUP_LIMIT = 5;
/** How long the topic rows are reused, so typing does not recompose the Brief on every read. */
export const SEARCH_TOPICS_TTL_MS = 60_000;

export type SearchStory = {
  id: string;
  title: string;
  status: string;
  role: string;
  hubTitle: string | null;
  newCount: number;
  latestEntryAt: string | null;
  latestEntryPrecision: string | null;
};

function queryOf(req: Request): string | null {
  const raw = req.query.q;
  if (typeof raw !== 'string') return null;
  const q = raw.trim();
  if (q === '' || q.length > SEARCH_MAX_QUERY) return null;
  return q;
}

function userIdOf(req: Request): string | null {
  const raw = req.session?.userId;
  return typeof raw === 'string' && raw.trim() !== '' ? raw : null;
}

export function createSearchRouter(deps: {
  ingest?: IngestConfig;
  operatorEmail?: string;
  readTopicSummaries: () => Promise<TopicSummary[]>;
  /** Without it, updates are matched by their words only. */
  queryVector?: QueryVector;
  now?: () => number;
}): Router {
  const router = Router();
  const now = deps.now ?? Date.now;
  const pool = deps.ingest?.pool;
  const searchItems: ItemSearch | null = pool ? createItemSearch(pool, deps.queryVector) : null;
  let cached: { at: number; topics: Promise<TopicSummary[]> } | null = null;

  function topicSummaries(): Promise<TopicSummary[]> {
    const at = now();
    if (cached === null || at - cached.at >= SEARCH_TOPICS_TTL_MS) {
      const topics = deps.readTopicSummaries();
      cached = { at, topics };
      // A failed read is not kept: the next search tries again.
      topics.catch(() => {
        if (cached?.topics === topics) cached = null;
      });
    }
    return cached.topics;
  }

  async function readUpdates(q: string, viewer: ReturnType<typeof viewerFrom>) {
    try {
      return (await searchItems?.(viewer, q, SEARCH_GROUP_LIMIT, new Date())) ?? [];
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Search update read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      return [];
    }
  }

  router.get('/search', (req, res) => {
    void respond(req, res);
  });

  async function respond(req: Request, res: Response): Promise<void> {
    const q = queryOf(req);
    if (q === null) {
      res.status(400).json(BAD_QUERY);
      return;
    }
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    const needle = q.toLowerCase();
    const has = (text: string | null | undefined): boolean => (text ?? '').toLowerCase().includes(needle);
    const viewer = viewerFrom(req, res, deps.operatorEmail);
    try {
      await config.ready();
      const [list, outlets, topics, updates] = await Promise.all([
        // A closed story stays findable (NEWS-404).
        readStoryList(config.pool, viewer, new Date(), { includeClosed: true }),
        readSources(config.pool, viewer, '30d'),
        readTopics(config.pool),
        readUpdates(q, viewer),
      ]);
      const stories: SearchStory[] = storiesNewestFirst(list)
        .filter((row) => row.removed === undefined && (has(row.title) || has(row.nowSummary)))
        .slice(0, SEARCH_GROUP_LIMIT)
        .map((row) => ({
          id: row.id,
          title: row.title,
          status: row.status,
          role: row.role,
          hubTitle: row.hubTitle,
          newCount: row.newCount,
          latestEntryAt: row.latestEntryAt,
          latestEntryPrecision: row.latestEntryPrecision,
        }));
      const sources = outlets
        .filter((outlet) => has(outlet.name))
        .sort((a, b) => b.citations - a.citations || a.name.localeCompare(b.name))
        .slice(0, SEARCH_GROUP_LIMIT)
        .map((outlet) => ({ name: outlet.name, citations: outlet.citations }));
      res.set('Cache-Control', 'private, no-store');
      if (!res.headersSent) res.json({ ok: true, q, stories, updates, topics, sources });
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Search read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }

    async function readTopics(pool: NonNullable<IngestConfig['pool']>) {
      let summaries: TopicSummary[];
      const states = new Map<string, 'follow' | 'hide'>();
      try {
        summaries = await topicSummaries();
        const userId = userIdOf(req);
        if (userId !== null) {
          for (const record of await listFollowStates(pool, userId)) {
            if (record.subject.kind === 'topic') states.set(record.subject.topicId, record.state);
          }
        }
      } catch (error: unknown) {
        // With no topic states a hidden topic could show, so the whole group is left out.
        const name = error instanceof Error ? error.name : typeof error;
        console.error(`Search topic read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
        return [];
      }
      const matched = summaries.filter(
        (t) => states.get(t.topicId) !== 'hide' && (has(t.name) || t.keywords.some((k) => has(k))),
      );
      const followed = matched.filter((t) => states.get(t.topicId) === 'follow');
      const rest = matched.filter((t) => states.get(t.topicId) !== 'follow');
      return [...followed, ...rest]
        .slice(0, SEARCH_GROUP_LIMIT)
        .map((t) => ({ topicId: t.topicId, name: t.name, shown: t.shown }));
    }
  }

  return router;
}
