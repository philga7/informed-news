import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Pool } from 'pg';
import { viewerFrom } from '../dashboard/dashboardRoutes.js';
import { removeMatch } from '../embed/storyMatches.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import {
  featureStory,
  listAdminStories,
  readAdminStory,
  setStoryVisibility,
  unfeatureStory,
} from '../store/postgres/adminStories.js';
import { closeStory, listScheduledChecks, reassignStory, setNextCheck } from '../store/postgres/dueChecks.js';
import { listMissingLinks } from '../store/postgres/missingLinks.js';
import { operatorRemoveStory } from '../store/postgres/softRemove.js';
import { DashboardStoreError, pgErrorCode } from '../store/postgres/storeSupport.js';
import { operatorCommand } from '../cli/usage.js';

/**
 * Admin stories routes (NEWS-452; docs/decisions/2026-12-18-admin-stories-routes.md).
 * Mounted on /api after the session guard, beside the admin accounts (NEWS-451)
 * and agents (NEWS-453) routes.
 *
 *   GET  /api/admin/stories                  every story, removed ones too, with counts
 *   POST /api/admin/stories/:id/close        { summary? }  closes it, as `checks close [--summary]`
 *   POST /api/admin/stories/:id/reassign     { to, dryRun?, reason? }  as `checks reassign`
 *   GET  /api/admin/checks                   every story with a next check and its state (NEWS-401), as `checks list`
 *   GET  /api/admin/missing-links            agents' new entries with no source link, by story (NEWS-547)
 *   POST /api/admin/stories/:id/check-now    {}  due at once, as `checks now`
 *   POST /api/admin/stories/:id/skip         {}  no next check, as `checks skip`
 *   POST /api/admin/stories/:id/remove       { reason }  a soft remove by the admin's account
 *   POST /api/admin/stories/:id/visibility   { visibility: "shared" } or
 *                                            { visibility: "private", ownerUserId }
 *   POST /api/admin/stories/:id/feature      {}  features it on the landing page,
 *                                            clearing any other (NEWS-486)
 *   POST /api/admin/stories/:id/unfeature    {}  clears its featured mark (NEWS-486)
 *   POST /api/admin/matches/:kind/:id/remove {}  unlinks an item the site matched to a
 *                                            story, for good (NEWS-534)
 *
 * Only the admin (the account whose email is OPERATOR_EMAIL) gets through;
 * anyone else gets the 404 of a path that does not exist. A session made with
 * the MVP password alone reads but changes nothing (403). Close, reassign, check
 * now and skip call the checks CLI's store functions. There is no hard delete
 * and no restore: both stay in SQL.
 */

const NOT_FOUND = { ok: false, error: 'not found' } as const;
const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NO_STORY = { ok: false, error: 'no story with that id' } as const;
const REMOVED = { ok: false, error: 'the story was removed' } as const;
const NEEDS_EMAIL_SIGN_IN = { ok: false, error: 'sign in with your email to change stories' } as const;

const ACTIONS = 'close|reassign|check-now|skip|remove|visibility|feature|unfeature';

class BadBody extends Error {}

/** The body as a plain object holding only the given keys; anything else is a 400. */
function fields(req: Request, allowed: readonly string[]): Record<string, unknown> {
  const body: unknown = req.body ?? {};
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadBody('the body must be an object');
  const record = body as Record<string, unknown>;
  const extra = Object.keys(record).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw new BadBody(`unknown field ${extra}`);
  return record;
}

/** Optional text, trimmed with inner runs of space made one, as the CLI does; blank is a 400. */
function optionalText(value: unknown, name: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new BadBody(`${name} must be text`);
  const clean = value.trim().replace(/\s+/g, ' ');
  if (clean === '') throw new BadBody(`${name} must not be blank`);
  return clean;
}

export function createAdminStoriesRouter(deps: {
  ingest?: IngestConfig;
  operatorEmail?: string;
  /** Called after a change is written, before the answer (NEWS-486: clears the public featured cache). */
  onChange?: () => void;
}): Router {
  const router = Router();
  const changed = (): void => deps.onChange?.();

  const adminOnly: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (viewerFrom(req, res, deps.operatorEmail).admin) {
      next();
      return;
    }
    res.status(404).json(NOT_FOUND);
  };
  router.use(['/admin/stories', '/admin/checks', '/admin/missing-links', '/admin/matches'], adminOnly);

  // Every change needs an email sign-in: the shared MVP password is not enough.
  const emailSignInOnly: RequestHandler = (req, res, next) => {
    if (req.session?.emailSignIn === true) {
      next();
      return;
    }
    res.status(403).json(NEEDS_EMAIL_SIGN_IN);
  };
  router.post(`/admin/stories/:id/:action(${ACTIONS})`, emailSignInOnly);

  // NEWS-522: a draft is edited, published or discarded (remove); nothing else until it is published.
  router.post('/admin/stories/:id/:action(close|reassign|check-now|skip|visibility|feature)', async (req, res, next) => {
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      if ((await readAdminStory(pool, idOf(req)))?.draft === true) {
        res.status(409).json({ ok: false, error: 'the story is a draft; publish it first' });
        return;
      }
      next();
    } catch (error) {
      failed(res, 'story change', error);
    }
  });

  router.post('/admin/matches/:kind/:id/remove', emailSignInOnly, async (req, res) => {
    try {
      fields(req, []);
      const adminUserId = typeof req.session?.userId === 'string' ? req.session.userId.trim() : '';
      const pool = await poolFor(res);
      if (!pool) return;
      const outcome = await removeMatch(pool, String(req.params.kind), idOf(req), adminUserId);
      if (outcome === 'missing') {
        res.status(404).json({ ok: false, error: 'no link for that item' });
        return;
      }
      res.json({ ok: true, outcome });
    } catch (error) {
      failed(res, 'match remove', error);
    }
  });

  function failed(res: Response, what: string, error: unknown): void {
    if (error instanceof BadBody) {
      res.status(400).json({ ok: false, error: error.message });
      return;
    }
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

  function idOf(req: Request): string {
    const { id } = req.params;
    return typeof id === 'string' ? id : '';
  }

  /** Answers 200 with the story as the list shows it now, plus any extra fields. */
  async function answerStory(res: Response, pool: Pool, id: string, extra: object = {}): Promise<void> {
    const story = await readAdminStory(pool, id);
    if (story === null) {
      res.status(404).json(NO_STORY);
      return;
    }
    res.json({ ok: true, ...extra, story });
  }

  router.get('/admin/stories', async (_req, res) => {
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      const { stories, counts } = await listAdminStories(pool);
      res.json({ ok: true, counts, stories });
    } catch (error) {
      failed(res, 'story list', error);
    }
  });

  router.get('/admin/checks', async (_req, res) => {
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      const checks = await listScheduledChecks(pool, new Date());
      const counts = { missed: 0, late: 0, due: 0, upcoming: 0 };
      for (const check of checks) counts[check.state] += 1;
      res.json({ ok: true, counts, checks });
    } catch (error) {
      failed(res, 'checks list', error);
    }
  });

  router.get('/admin/missing-links', async (_req, res) => {
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      res.json({ ok: true, stories: await listMissingLinks(pool, new Date()) });
    } catch (error) {
      failed(res, 'missing links list', error);
    }
  });

  router.post('/admin/stories/:id/close', async (req, res) => {
    try {
      const summary = optionalText(fields(req, ['summary']).summary, 'summary');
      const pool = await poolFor(res);
      if (!pool) return;
      const id = idOf(req);
      const outcome = await closeStory(pool, id, summary);
      switch (outcome.result) {
        case 'missing':
          res.status(404).json(NO_STORY);
          return;
        case 'removed':
          res.status(409).json(REMOVED);
          return;
        case 'no-summary':
          res.status(400).json({ ok: false, error: 'the story has no NOW line: give a summary' });
          return;
        case 'closed':
          changed();
          await answerStory(res, pool, id, { summaryGiven: outcome.summaryGiven });
          return;
      }
    } catch (error) {
      failed(res, 'story close', error);
    }
  });

  for (const action of ['check-now', 'skip'] as const) {
    router.post(`/admin/stories/:id/${action}`, async (req, res) => {
      try {
        fields(req, []);
        const pool = await poolFor(res);
        if (!pool) return;
        const id = idOf(req);
        const outcome = await setNextCheck(pool, id, action === 'check-now' ? new Date() : null);
        switch (outcome.result) {
          case 'missing':
            res.status(404).json(NO_STORY);
            return;
          case 'removed':
            res.status(409).json(REMOVED);
            return;
          case 'closed':
            res.status(409).json({ ok: false, error: 'the story is closed; an agent re-posts it open to check it again' });
            return;
          case 'set':
            changed();
            await answerStory(res, pool, id);
            return;
        }
      } catch (error) {
        failed(res, `story ${action}`, error);
      }
    });
  }

  router.post('/admin/stories/:id/reassign', async (req, res) => {
    try {
      const body = fields(req, ['to', 'dryRun', 'reason']);
      const to = optionalText(body.to, 'to');
      if (to === null) throw new BadBody('to (an agent name) is required');
      if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') throw new BadBody('dryRun must be true or false');
      const dryRun = body.dryRun === true;
      const reason = optionalText(body.reason, 'reason');
      const pool = await poolFor(res);
      if (!pool) return;
      const id = idOf(req);
      const outcome = await reassignStory(pool, { storyId: id, toAgent: to, reason, dryRun });
      switch (outcome.result) {
        case 'missing':
          res.status(404).json(NO_STORY);
          return;
        case 'removed':
          res.status(409).json(REMOVED);
          return;
        case 'unknown-agent':
          res.status(400).json({ ok: false, error: `no agent named ${to}` });
          return;
        case 'disabled-agent':
          res.status(409).json({ ok: false, error: `agent ${to} is disabled` });
          return;
        case 'user-created':
          res.status(409).json({ ok: false, error: "a reader's own story cannot be handed to an agent" });
          return;
        case 'no-creator':
          res.status(409).json({
            ok: false,
            error: `the story has no creator; claim it for an agent first (${operatorCommand('agents', 'claim --name <name>').repo})`,
          });
          return;
        case 'already-owned':
          await answerStory(res, pool, id, { result: 'already-owned', owner: outcome.owner });
          return;
        case 'reassigned': {
          const { result, dryRun: dry, from, to: target, moved, skipped } = outcome;
          if (!dry) changed();
          await answerStory(res, pool, id, { result, dryRun: dry, from, to: target, moved, skipped });
          return;
        }
      }
    } catch (error) {
      // Branches kept being added (NEWS-536): the message says so, and that a retry is safe.
      if (error instanceof DashboardStoreError && error.reason === 'conflict') {
        res.status(409).json({ ok: false, error: error.message });
        return;
      }
      failed(res, 'story reassign', error);
    }
  });

  router.post('/admin/stories/:id/remove', async (req, res) => {
    try {
      const raw = fields(req, ['reason']).reason;
      if (typeof raw !== 'string' || raw.trim() === '') throw new BadBody('reason is required');
      const reason = raw.trim();
      if (reason.length > 500) throw new BadBody('reason is longer than 500 characters');
      const adminUserId = typeof req.session?.userId === 'string' ? req.session.userId.trim() : '';
      if (adminUserId === '') {
        res.status(403).json(NEEDS_EMAIL_SIGN_IN);
        return;
      }
      const pool = await poolFor(res);
      if (!pool) return;
      const id = idOf(req);
      const { outcome } = await operatorRemoveStory(pool, adminUserId, id, reason);
      if (outcome === 'missing') {
        res.status(404).json(NO_STORY);
        return;
      }
      changed();
      await answerStory(res, pool, id, { outcome });
    } catch (error) {
      failed(res, 'story remove', error);
    }
  });

  router.post('/admin/stories/:id/visibility', async (req, res) => {
    try {
      const body = fields(req, ['visibility', 'ownerUserId']);
      let ownerUserId: string | null;
      if (body.visibility === 'shared') {
        if (body.ownerUserId !== undefined) throw new BadBody('a shared story has no ownerUserId');
        ownerUserId = null;
      } else if (body.visibility === 'private') {
        if (typeof body.ownerUserId !== 'string' || body.ownerUserId.trim() === '') {
          throw new BadBody('ownerUserId (an account id) is required to make a story private');
        }
        ownerUserId = body.ownerUserId.trim();
      } else {
        throw new BadBody('visibility must be "shared" or "private"');
      }
      const pool = await poolFor(res);
      if (!pool) return;
      const id = idOf(req);
      const outcome = await setStoryVisibility(pool, id, ownerUserId);
      switch (outcome.result) {
        case 'missing':
          res.status(404).json(NO_STORY);
          return;
        case 'removed':
          res.status(409).json(REMOVED);
          return;
        case 'reader-written':
          res.status(409).json({ ok: false, error: "a reader's own story stays private to them" });
          return;
        case 'unknown-account':
          res.status(400).json({ ok: false, error: 'no account with that id' });
          return;
        case 'not-allowed':
          res.status(422).json({ ok: false, error: outcome.error });
          return;
        case 'set':
          changed();
          await answerStory(res, pool, id);
          return;
      }
    } catch (error) {
      failed(res, 'story visibility', error);
    }
  });

  // NEWS-486: at most one story is featured; featuring one clears any other.
  router.post('/admin/stories/:id/feature', async (req, res) => {
    try {
      fields(req, []);
      const pool = await poolFor(res);
      if (!pool) return;
      const id = idOf(req);
      const outcome = await featureStory(pool, id);
      switch (outcome.result) {
        case 'missing':
          res.status(404).json(NO_STORY);
          return;
        case 'removed':
          res.status(409).json(REMOVED);
          return;
        case 'private':
          res.status(409).json({ ok: false, error: 'a private story cannot be featured' });
          return;
        case 'set':
          changed();
          await answerStory(res, pool, id);
          return;
      }
    } catch (error) {
      failed(res, 'story feature', error);
    }
  });

  router.post('/admin/stories/:id/unfeature', async (req, res) => {
    try {
      fields(req, []);
      const pool = await poolFor(res);
      if (!pool) return;
      const id = idOf(req);
      const outcome = await unfeatureStory(pool, id);
      if (outcome.result === 'missing') {
        res.status(404).json(NO_STORY);
        return;
      }
      changed();
      await answerStory(res, pool, id);
    } catch (error) {
      failed(res, 'story unfeature', error);
    }
  });

  return router;
}
