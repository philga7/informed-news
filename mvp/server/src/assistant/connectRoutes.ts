import { Router } from 'express';
import type { IngestConfig } from '../ingest/openIngest.js';
import { allowRequest, callbackWith, CLAUDE_CALLBACK, endConnection, openRequest, wasAllowed } from './connections.js';
import { accountRoute, refuse } from './keyRoutes.js';

/**
 * The reader's side of connecting Claude's own apps (NEWS-545). Mounted on /api after the session
 * guard, with the same rules as access keys: 404 for an account that may not use assistant access,
 * and an email sign-in (403) to change anything.
 *
 * GET    /api/me/assistant-connect?request=…   { ok, app, returnsTo }: who asks and where the answer goes
 * POST   /api/me/assistant-connect             { request, account, allow } answers { ok, redirect }, back to
 *                                              the app; 409 when `account` is not the one signed in now
 * DELETE /api/me/assistant-connections/:id     { ok } ends one at once
 *
 * The first two answer 410 for a request that has run out, was changed, or was allowed before.
 * Settings reads the connections with the keys, from GET /api/me/assistant-keys.
 */
export function createAssistantConnectRouter(deps: {
  ingest?: IngestConfig;
  operatorEmail?: string;
  now: () => Date;
}): Router {
  const router = Router();
  const gone = "this request can't be used";

  router.get(
    '/me/assistant-connect',
    accountRoute(deps, async (req, res, pool) => {
      const request = openRequest(typeof req.query.request === 'string' ? req.query.request : '', deps.now());
      if (request === null || (await wasAllowed(pool, request))) return refuse(res, 410, gone);
      res.json({ ok: true, app: 'Claude', returnsTo: new URL(CLAUDE_CALLBACK).host });
    }),
  );

  router.post(
    '/me/assistant-connect',
    accountRoute(deps, async (req, res, pool, userId) => {
      const body = req.body as { request?: unknown; account?: unknown; allow?: unknown } | undefined;
      if (typeof body?.allow !== 'boolean') return refuse(res, 422, 'allow must be true or false');
      // Another account may have signed in, in another window, since the page named this one.
      if (body.account !== userId) return refuse(res, 409, 'another account is signed in now');
      const now = deps.now();
      const request = openRequest(typeof body.request === 'string' ? body.request : '', now);
      if (request === null || (await wasAllowed(pool, request))) return refuse(res, 410, gone);
      if (!body.allow) {
        res.json({ ok: true, redirect: callbackWith(request, { error: 'access_denied' }) });
        return;
      }
      const stamp: unknown = req.session?.stamp;
      const code = await allowRequest(pool, { userId, stamp: typeof stamp === 'string' ? stamp : '' }, request, now);
      if (code === null) return refuse(res, 410, gone);
      res.json({ ok: true, redirect: callbackWith(request, { code }) });
    }),
  );

  router.delete(
    '/me/assistant-connections/:id',
    accountRoute(deps, async (req, res, pool, userId) => {
      if (await endConnection(pool, userId, req.params.id ?? '')) res.json({ ok: true });
      else refuse(res, 404, 'not found');
    }),
  );
  return router;
}
