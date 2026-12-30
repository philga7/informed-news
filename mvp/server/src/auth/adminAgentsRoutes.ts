import { Router, type RequestHandler, type Response } from 'express';
import type { Pool } from 'pg';
import { viewerFrom } from '../dashboard/dashboardRoutes.js';
import { feedHealth } from '../feeds/feedHealth.js';
import { feedRecords } from '../feeds/sourceRecords.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import {
  disableAgent,
  enableAgent,
  findAgentByName,
  listAgentsWithActivity,
  type AgentActivity,
} from '../store/postgres/agentStore.js';
import {
  CATEGORY_ID,
  addCategory,
  listCategories,
  normalizeCategoryName,
} from '../store/postgres/categoryStore.js';
import { listFeedReports } from '../store/postgres/feedReports.js';
import { ID_MAX, pgErrorCode } from '../store/postgres/storeSupport.js';

/**
 * Admin agents and categories routes (NEWS-453). Mounted on /api after the
 * session guard, beside the admin accounts routes (NEWS-451).
 *
 *   GET  /api/admin/agents                  every agent, oldest first, with when it last wrote
 *   POST /api/admin/agents/:name/disable    → { ok, agent }; its token is refused at ingest
 *   POST /api/admin/agents/:name/enable     → { ok, agent }; the same token works again
 *   GET  /api/admin/feeds                   every feed's state and its sources' records, problems first (NEWS-551)
 *   GET  /api/admin/categories              every category, in sort order
 *   POST /api/admin/categories              { id, name, sort? } → 201 { ok, category }
 *
 * Only the admin (the account whose email is OPERATOR_EMAIL) gets through;
 * anyone else gets the 404 of a path that does not exist. A session made with
 * the MVP password alone reads but changes nothing (403). Making and rotating
 * tokens stay in `npm run agents`: no answer carries a token or its hash.
 * Categories follow the categories CLI's rules (the same id shape and length, name
 * clean-up and clashes), and are only added: no rename or delete.
 */

const NOT_FOUND = { ok: false, error: 'not found' } as const;
const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NO_AGENT = { ok: false, error: 'no agent with that name' } as const;
const NEEDS_EMAIL_SIGN_IN = {
  ok: false,
  error: 'sign in with your email to change agents and categories',
} as const;

/** The agent fields an answer carries. Built field by field, so a hash can never ride along. */
function publicAgent(agent: AgentActivity) {
  return {
    id: agent.id,
    name: agent.name,
    enabled: agent.enabled,
    createdAt: agent.createdAt,
    lastWroteAt: agent.lastWroteAt,
  };
}

function bad(res: Response, error: string): void {
  res.status(400).json({ ok: false, error });
}

export function createAdminAgentsRouter(deps: {
  ingest?: IngestConfig;
  operatorEmail?: string;
  now?: () => Date;
}): Router {
  const router = Router();

  const adminOnly: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (viewerFrom(req, res, deps.operatorEmail).admin) {
      next();
      return;
    }
    res.status(404).json(NOT_FOUND);
  };
  router.use('/admin/agents', adminOnly);
  router.use('/admin/feeds', adminOnly);
  router.use('/admin/categories', adminOnly);

  // Every change needs an email sign-in: the shared MVP password is not enough.
  const emailSignInOnly: RequestHandler = (req, res, next) => {
    if (req.session?.emailSignIn === true) {
      next();
      return;
    }
    res.status(403).json(NEEDS_EMAIL_SIGN_IN);
  };
  router.post('/admin/agents/:name/:action(disable|enable)', emailSignInOnly);
  router.post('/admin/categories', emailSignInOnly);

  function failed(res: Response, what: string, error: unknown): void {
    const name = error instanceof Error ? error.name : typeof error;
    console.error(`Admin ${what} failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
    if (!res.headersSent) res.status(503).json(UNAVAILABLE);
  }

  /** The pool, ready; or answers 503 and returns null. */
  async function poolFor(res: Response): Promise<Pool | null> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return null;
    }
    await config.ready();
    return config.pool;
  }

  router.get('/admin/agents', async (_req, res) => {
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      res.json({ ok: true, agents: (await listAgentsWithActivity(pool)).map(publicAgent) });
    } catch (error) {
      failed(res, 'agent list', error);
    }
  });

  router.get('/admin/feeds', async (_req, res) => {
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      const feeds = feedHealth(feedRecords(), await listFeedReports(pool), deps.now?.() ?? new Date());
      res.json({ ok: true, feeds });
    } catch (error) {
      failed(res, 'feed list', error);
    }
  });

  for (const action of ['disable', 'enable'] as const) {
    router.post(`/admin/agents/:name/${action}`, async (req, res) => {
      const name = typeof req.params.name === 'string' ? req.params.name : '';
      try {
        const pool = await poolFor(res);
        if (!pool) return;
        const found = await findAgentByName(pool, name);
        if (!found) {
          res.status(404).json(NO_AGENT);
          return;
        }
        // Idempotent: asking for the state the agent is already in is not an error.
        if (action === 'disable') await disableAgent(pool, found.id);
        else await enableAgent(pool, found.id);
        const now = (await listAgentsWithActivity(pool)).find((agent) => agent.id === found.id);
        if (!now) {
          res.status(404).json(NO_AGENT);
          return;
        }
        res.json({ ok: true, agent: publicAgent(now) });
      } catch (error) {
        failed(res, `agent ${action}`, error);
      }
    });
  }

  router.get('/admin/categories', async (_req, res) => {
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      res.json({ ok: true, categories: await listCategories(pool) });
    } catch (error) {
      failed(res, 'category list', error);
    }
  });

  router.post('/admin/categories', async (req, res) => {
    const { id: rawId, name: rawName, sort: rawSort } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof rawId !== 'string' || typeof rawName !== 'string') {
      bad(res, 'id and name are required');
      return;
    }
    const id = rawId.trim();
    const name = normalizeCategoryName(rawName);
    // Before the shape check, so a huge id is never echoed back (NEWS-511).
    if (id.length > ID_MAX) {
      bad(res, `id is longer than ${ID_MAX} characters`);
      return;
    }
    if (!CATEGORY_ID.test(id)) {
      bad(res, `id ${id} must be lowercase letters and digits joined by hyphens`);
      return;
    }
    if (!name) {
      bad(res, 'name must not be blank');
      return;
    }
    let sort: number | undefined;
    if (rawSort !== undefined && rawSort !== null) {
      if (typeof rawSort !== 'number' || !Number.isSafeInteger(rawSort) || rawSort < 0) {
        bad(res, 'sort must be a whole number, 0 or more');
        return;
      }
      sort = rawSort;
    }
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      const outcome = await addCategory(pool, { id, name, sort });
      if (outcome.result === 'id-taken') {
        res.status(409).json({ ok: false, error: `a category with id ${id} already exists` });
        return;
      }
      if (outcome.result === 'name-taken') {
        res.status(409).json({ ok: false, error: `a category named ${name} already exists` });
        return;
      }
      res.status(201).json({ ok: true, category: outcome.category });
    } catch (error) {
      failed(res, 'category add', error);
    }
  });

  return router;
}
