import express, { Router, type ErrorRequestHandler, type Request, type Response } from 'express';
import { ipBucket } from '../auth/signInLimiter.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { createRateWindow } from '../rateWindow.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import { apiOf, siteOf } from './address.js';
import {
  ACCESS_MS,
  callbackWith,
  CLAUDE_CALLBACK,
  CLAUDE_CLIENT_ID,
  isChallenge,
  renewTokens,
  signRequest,
  tradeCode,
} from './connections.js';
import { mayUseAssistants } from './keys.js';

/**
 * The sign-in that connects Claude's own apps (NEWS-545): what they read to find it, where they
 * send the reader, and where they trade a code for tokens. Mounted ahead of the session
 * middleware: nothing here reads a cookie or writes for someone who isn't signed in. The
 * reader's own answer is given on the approval page, through connectRoutes.ts.
 *
 * GET  /.well-known/oauth-protected-resource (and …/mcp)   what /mcp is and who signs readers in
 * GET  /.well-known/oauth-authorization-server             where to, and what is supported
 * GET  /oauth/authorize                                    checks the ask, then opens the approval page
 * POST /oauth/token                                        a code or a refresh token for new tokens
 *
 * One client is accepted, Claude's published one, with its one callback. Nothing is fetched and
 * nobody can register another. Codes, tokens and what was asked are never logged.
 */

export const SCOPE = 'stories:read';
export const BAD_TOKENS_PER_MINUTE = 30;
/** Claude's own value, sent back unread. The bound keeps the page's address usable. */
const STATE_MAX = 2_000;

/** A parameter given once, as text; undefined when it is missing. Null when it is repeated or not text. */
function one(from: unknown, name: string): string | undefined | null {
  const value = (from as Record<string, unknown> | undefined)?.[name];
  return value === undefined || typeof value === 'string' ? value : null;
}

const isThisServer = (resource: string | undefined | null, req: Request): boolean =>
  resource === undefined || resource?.replace(/\/$/, '') === `${apiOf(req)}/mcp`;

/** What Claude reads to find the sign-in. Mounted on /.well-known. */
export function createOauthMetadataRouter(): Router {
  const router = Router();
  const describeResource = (req: Request, res: Response): void => {
    res.set('Cache-Control', 'no-store').json({
      resource: `${apiOf(req)}/mcp`,
      authorization_servers: [apiOf(req)],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'Informed News',
    });
  };
  router.get('/oauth-protected-resource', describeResource);
  router.get('/oauth-protected-resource/mcp', describeResource);

  router.get('/oauth-authorization-server', (req, res) => {
    const issuer = apiOf(req);
    res.set('Cache-Control', 'no-store').json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      scopes_supported: [SCOPE],
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      // Both are needed for Claude to use its published client.
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });
  return router;
}

/** Where Claude sends the reader, and where it gets its tokens. Mounted on /oauth. */
export function createAssistantOauthRouter(deps: {
  ingest?: IngestConfig;
  operatorEmail?: string;
  now: () => Date;
  /** Milliseconds now, for the limit on bad tokens (tests move it). */
  clock?: () => number;
}): Router {
  const router = Router();
  const clock = deps.clock ?? Date.now;
  const badTokens = createRateWindow(BAD_TOKENS_PER_MINUTE);

  router.get('/authorize', (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    const ask = (name: string) => one(req.query, name);
    const page = `${siteOf(req)}/shell/connect`;
    const state = ask('state');
    // Not Claude, or not its callback: say so here, and send nothing anywhere else.
    if (
      ask('client_id') !== CLAUDE_CLIENT_ID ||
      ask('redirect_uri') !== CLAUDE_CALLBACK ||
      state === null ||
      (state?.length ?? 0) > STATE_MAX
    ) {
      res.redirect(302, page);
      return;
    }
    const request = { state: state ?? null, issuer: apiOf(req) };
    const refuse = (error: string, error_description: string): void =>
      res.redirect(302, callbackWith(request, { error, error_description }));
    if (ask('response_type') !== 'code') return refuse('unsupported_response_type', 'response_type must be code');
    const challenge = ask('code_challenge');
    if (ask('code_challenge_method') !== 'S256' || !challenge || !isChallenge(challenge)) {
      return refuse('invalid_request', 'an S256 code_challenge is required');
    }
    if (!isThisServer(ask('resource'), req)) return refuse('invalid_target', 'unknown resource');
    const signed = signRequest({ ...request, challenge }, deps.now());
    res.redirect(302, `${page}?request=${encodeURIComponent(signed)}`);
  });

  async function token(req: Request, res: Response): Promise<void> {
    const given = (name: string) => one(req.body, name);
    if (given('client_id') !== CLAUDE_CLIENT_ID) {
      res.status(400).json({ error: 'invalid_client' });
      return;
    }
    if (!isThisServer(given('resource'), req)) {
      res.status(400).json({ error: 'invalid_target' });
      return;
    }
    const grant = given('grant_type');
    if (grant !== 'authorization_code' && grant !== 'refresh_token') {
      res.status(400).json({ error: 'unsupported_grant_type' });
      return;
    }
    const pool = deps.ingest?.pool;
    if (!pool) {
      res.status(503).json({ error: 'temporarily_unavailable' });
      return;
    }
    await deps.ingest?.ready();
    let tokens = null;
    if (grant === 'refresh_token') {
      tokens = await renewTokens(pool, given('refresh_token') ?? '', deps.now(), (email) =>
        mayUseAssistants(email, deps.operatorEmail),
      );
    } else if (given('redirect_uri') === CLAUDE_CALLBACK) {
      tokens = await tradeCode(pool, given('code') ?? '', given('code_verifier') ?? '', deps.now());
    }
    if (tokens === null) {
      // Every reader's Claude calls from the same few addresses, so only a bad one is ever made to wait.
      const wait = badTokens.take(ipBucket(req.ip ?? req.socket.remoteAddress ?? 'unknown'), clock());
      if (wait > 0) {
        res.status(429).set('Retry-After', String(wait)).json({ error: 'temporarily_unavailable' });
        return;
      }
      res.status(400).json({ error: 'invalid_grant' });
      return;
    }
    res.json({
      access_token: tokens.access,
      token_type: 'Bearer',
      expires_in: ACCESS_MS / 1000,
      refresh_token: tokens.refresh,
      scope: SCOPE,
    });
  }

  router.post(
    '/token',
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
    express.urlencoded({ extended: false, limit: '16kb' }),
    (req, res) => {
      void token(req, res).catch((error: unknown) => {
        const name = error instanceof Error ? error.name : typeof error;
        console.error(`Assistant sign-in failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
        if (!res.headersSent) res.status(503).json({ error: 'temporarily_unavailable' });
      });
    },
  );

  const badBody: ErrorRequestHandler = (_error, _req, res, _next) => {
    res.status(400).json({ error: 'invalid_request' });
  };
  router.use('/token', badBody);
  return router;
}
