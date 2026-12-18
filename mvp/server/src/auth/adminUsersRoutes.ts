import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Pool } from 'pg';
import { createLocalAccountIssuer, type AccountIssuer } from './accountIssuer.js';
import { viewerFrom } from '../dashboard/dashboardRoutes.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { DashboardStoreError, pgErrorCode } from '../store/postgres/storeSupport.js';
import {
  disableUser,
  enableUser,
  listUsers,
  readUserActivity,
  type UserRecord,
} from '../store/postgres/userStore.js';

/**
 * Admin accounts routes (NEWS-451). Mounted on /api after the session guard.
 *
 *   GET  /api/admin/users                 every account, oldest first, with follow counts
 *   POST /api/admin/users                 { email, displayName } → 201 { ok, user, password }
 *   POST /api/admin/users/:id/disable     → { ok, user }; signed out on its next request
 *   POST /api/admin/users/:id/enable      → { ok, user }; clears disabled_at
 *   POST /api/admin/users/:id/password    → { ok, user, password }; old sessions end
 *
 * Only the admin (the account whose email is OPERATOR_EMAIL, read from the
 * database on this request by the session guard) gets through. Anyone else,
 * signed in, gets 404 before any route runs, the same answer as a path that
 * does not exist. A session made with the MVP password alone reads the list
 * but changes nothing (403), as it reads but does not write a private story
 * (NEWS-343). A generated password is in the answer once and is never stored;
 * no answer carries a password hash.
 */

const NOT_FOUND = { ok: false, error: 'not found' } as const;
const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NO_ACCOUNT = { ok: false, error: 'no account with that id' } as const;
const NOT_YOURSELF_DISABLE = { ok: false, error: 'you cannot disable your own account' } as const;
const NOT_YOURSELF_PASSWORD = { ok: false, error: 'set your own password with the users script' } as const;
const NEEDS_EMAIL_SIGN_IN = { ok: false, error: 'sign in with your email to change accounts' } as const;

/** The account fields an answer carries. Built field by field, so a hash can never ride along. */
function publicUser(user: UserRecord) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt,
    disabledAt: user.disabledAt,
  };
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function createAdminUsersRouter(deps: {
  ingest?: IngestConfig;
  operatorEmail?: string;
  /** Tests and Supabase Auth (NEWS-424) swap how create and reset make a password. */
  issuer?: (pool: Pool) => AccountIssuer;
}): Router {
  const router = Router();
  const makeIssuer = deps.issuer ?? ((pool: Pool) => createLocalAccountIssuer(pool));

  const adminOnly: RequestHandler = (req, res, next) => {
    // Answers carry every account's email and, once, a plaintext password.
    res.set('Cache-Control', 'private, no-store');
    if (viewerFrom(req, res, deps.operatorEmail).admin) {
      next();
      return;
    }
    res.status(404).json(NOT_FOUND);
  };
  router.use('/admin/users', adminOnly);

  // Every change needs an email sign-in: the shared MVP password is not enough
  // to make accounts or hand out another account's password.
  const emailSignInOnly: RequestHandler = (req, res, next) => {
    if (req.session?.emailSignIn === true) {
      next();
      return;
    }
    res.status(403).json(NEEDS_EMAIL_SIGN_IN);
  };
  router.post('/admin/users', emailSignInOnly);
  router.post('/admin/users/:id/:action', emailSignInOnly);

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

  function idOf(req: Request): string {
    const { id } = req.params;
    return typeof id === 'string' ? id : '';
  }

  router.get('/admin/users', async (_req, res) => {
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      const [users, activity] = await Promise.all([listUsers(pool), readUserActivity(pool)]);
      const operator = deps.operatorEmail?.trim().toLowerCase() ?? '';
      res.json({
        ok: true,
        users: users.map((user) => {
          const seen = activity.get(user.id);
          return {
            ...publicUser(user),
            admin: operator !== '' && user.email === operator,
            follows: { stories: seen?.followedStories ?? 0, topics: seen?.followedTopics ?? 0 },
            started: seen?.started ?? false,
          };
        }),
      });
    } catch (error) {
      failed(res, 'account list', error);
    }
  });

  router.post('/admin/users', async (req, res) => {
    const email = text(req.body?.email);
    const displayName = text(req.body?.displayName);
    if (email === null || displayName === null) {
      res.status(400).json({ ok: false, error: 'email and displayName are required' });
      return;
    }
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      const issued = await makeIssuer(pool).create({ email, displayName });
      res.status(201).json({ ok: true, user: publicUser(issued.user), password: issued.password });
    } catch (error) {
      if (error instanceof DashboardStoreError) {
        res.status(error.reason === 'conflict' ? 409 : 400).json({ ok: false, error: error.message });
        return;
      }
      failed(res, 'account create', error);
    }
  });

  router.post('/admin/users/:id/disable', async (req, res) => {
    const id = idOf(req);
    // Disabling the admin's own account would lock the admin out of this page.
    if (id === viewerFrom(req, res, deps.operatorEmail).userId) {
      res.status(409).json(NOT_YOURSELF_DISABLE);
      return;
    }
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      const user = await disableUser(pool, id);
      if (!user) {
        res.status(404).json(NO_ACCOUNT);
        return;
      }
      res.json({ ok: true, user: publicUser(user) });
    } catch (error) {
      failed(res, 'account disable', error);
    }
  });

  router.post('/admin/users/:id/enable', async (req, res) => {
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      const user = await enableUser(pool, idOf(req));
      if (!user) {
        res.status(404).json(NO_ACCOUNT);
        return;
      }
      res.json({ ok: true, user: publicUser(user) });
    } catch (error) {
      failed(res, 'account enable', error);
    }
  });

  router.post('/admin/users/:id/password', async (req, res) => {
    const id = idOf(req);
    // A reset ends the sessions made with the old password, this one included.
    if (id === viewerFrom(req, res, deps.operatorEmail).userId) {
      res.status(409).json(NOT_YOURSELF_PASSWORD);
      return;
    }
    try {
      const pool = await poolFor(res);
      if (!pool) return;
      const issued = await makeIssuer(pool).resetPassword(id);
      if (!issued) {
        res.status(404).json(NO_ACCOUNT);
        return;
      }
      res.json({ ok: true, user: publicUser(issued.user), password: issued.password });
    } catch (error) {
      failed(res, 'password reset', error);
    }
  });

  return router;
}
