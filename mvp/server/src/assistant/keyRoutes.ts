import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import type { IngestConfig } from '../ingest/openIngest.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import { endAssistantKey, KEY_NAME_MAX, KEYS_PER_ACCOUNT, listAssistantKeys, makeAssistantKey, mayUseAssistants } from './keys.js';

/**
 * A reader's access keys for AI assistants (NEWS-544). Mounted on /api after the session guard.
 *
 * GET    /api/me/assistant-keys       { ok, keys }: the keys that still work, newest first
 * POST   /api/me/assistant-keys       { name } answers 201 { ok, key, secret }; the secret is never shown again
 * DELETE /api/me/assistant-keys/:id   { ok } ends it at once
 *
 * An account that may not use assistant access gets 404 from all three. Making or ending a key
 * needs an email sign-in (403 for the site-password one).
 */

type CheckedUser = { user: { id: string; email: string } | null } | undefined;

const refuse = (res: Response, status: number, error: string): void => {
  res.status(status).json({ ok: false, error });
};

export function createAssistantKeyRouter(deps: { ingest?: IngestConfig; operatorEmail?: string }): Router {
  const router = Router();

  function route(work: (req: Request, res: Response, pool: Pool, userId: string) => Promise<void>) {
    return (req: Request, res: Response): void => {
      res.set('Cache-Control', 'private, no-store');
      const user = (res.locals.checkedUser as CheckedUser)?.user;
      if (!user || !mayUseAssistants(user.email, deps.operatorEmail)) return refuse(res, 404, 'not found');
      if (req.method !== 'GET' && req.session?.emailSignIn !== true) {
        return refuse(res, 403, 'sign in with your email to change your access keys');
      }
      const config = deps.ingest;
      const pool = config?.pool;
      if (!pool) return refuse(res, 503, 'data unavailable');
      void (async () => {
        await config.ready();
        await work(req, res, pool, user.id);
      })().catch((error: unknown) => {
        const name = error instanceof Error ? error.name : typeof error;
        console.error(`Assistant keys failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
        if (!res.headersSent) refuse(res, 503, 'data unavailable');
      });
    };
  }

  router.get(
    '/me/assistant-keys',
    route(async (_req, res, pool, userId) => {
      res.json({ ok: true, keys: await listAssistantKeys(pool, userId) });
    }),
  );

  router.post(
    '/me/assistant-keys',
    route(async (req, res, pool, userId) => {
      const raw = (req.body as { name?: unknown } | undefined)?.name;
      const name = typeof raw === 'string' ? raw.trim() : '';
      if (name === '' || name.length > KEY_NAME_MAX || /\p{Cc}/u.test(name)) {
        return refuse(res, 422, `name must be 1 to ${KEY_NAME_MAX} characters`);
      }
      const stamp: unknown = req.session?.stamp;
      const made = await makeAssistantKey(pool, { userId, stamp: typeof stamp === 'string' ? stamp : '' }, name);
      if (made === 'ended') return refuse(res, 401, 'Unauthorized');
      if (made === 'full') return refuse(res, 409, `an account can have ${KEYS_PER_ACCOUNT} keys; turn one off first`);
      res.status(201).json({ ok: true, ...made });
    }),
  );

  router.delete(
    '/me/assistant-keys/:id',
    route(async (req, res, pool, userId) => {
      if (await endAssistantKey(pool, userId, req.params.id ?? '')) res.json({ ok: true });
      else refuse(res, 404, 'not found');
    }),
  );
  return router;
}
