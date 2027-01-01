import { activeMaintenanceFields, readMaintenanceNotice } from './maintenanceNotice.js';
import { createStreamRouter, type StreamOptions } from './stream/streamRoutes.js';
import cors from 'cors';
import express from 'express';
import type { Express, RequestHandler, Response } from 'express';
import {
  requireApiSession,
  requireCheckedSession,
  createAuthRouter,
  createSessionMiddleware,
  type Accounts,
} from './auth/index.js';
import { requireAdmin, type AdminRule } from './auth/admin.js';
import {
  createBriefCacheRouter,
  createBriefOverviewRouter,
  createKiteBriefRouter,
  createTopicSummaryReader,
  createManualSeed,
  ManualSeedConflictError,
  ManualSeedValidationError,
  parseManualSeedBody,
  removeManualSeed,
  parseTopicCreate,
  parseTopicPatch,
  TopicValidationError,
  lessLikeThis,
  markBriefSeen,
  unmarkBriefSeen,
} from './services/index.js';
import {
  addMuteRule,
  createTopic,
  getArticleById,
  readArticles,
  readBriefSeen,
  readMuteRules,
  readMeta,
  readTopics,
  readTriage,
  removeMuteRule,
  removeTopic,
  TopicConflictError,
  updateBriefSeen,
  updateTopic,
} from './store/index.js';
import { shellOwnsPath } from './serveShell.js';
import type { Article } from './types/article.js';
import { createDashboardRouter } from './dashboard/dashboardRoutes.js';
import { createAssistantConnectRouter } from './assistant/connectRoutes.js';
import { createAssistantKeyRouter } from './assistant/keyRoutes.js';
import { createAssistantOauthRouter, createOauthMetadataRouter } from './assistant/oauthRoutes.js';
import { createAssistantMcpRouter } from './assistant/mcpRoutes.js';
import { createMeSettingsRouter } from './dashboard/meSettingsRoutes.js';
import { createTopicFollowRouter } from './dashboard/topicFollowRoutes.js';
import { createPrivateStoryRouter } from './dashboard/privateStoryRoutes.js';
import { createAdminUsersRouter } from './auth/adminUsersRoutes.js';
import { createAdminAgentsRouter } from './auth/adminAgentsRoutes.js';
import { createAdminStoriesRouter } from './auth/adminStoriesRoutes.js';
import { createAdminStoryEditRouter } from './auth/adminStoryEditRoutes.js';
import { createSuggestionRouter } from './dashboard/suggestionRoutes.js';
import { createPublicFeaturedRouter } from './dashboard/publicFeaturedRoutes.js';
import { createSearchRouter } from './dashboard/searchRoutes.js';
import type { QueryVector } from './embed/queryVector.js';
import type { TopicSummary } from './services/topicSummaries.js';
import { createIngestRouter } from './ingest/ingestRoutes.js';
import { readAppVersion } from './appVersion.js';
import { isTrustedPeer } from './auth/sessionCookie.js';
import { createSignInLimiter, type SignInLimits } from './auth/signInLimiter.js';
import { isPublicHostRequest, publicApiHost } from './publicHost.js';
import { securityHeaders } from './securityHeaders.js';
import type { IngestConfig } from './ingest/openIngest.js';

export type CreateAppDeps = {
  readArticles?: typeof readArticles;
  readMeta?: typeof readMeta;
  createManualSeed?: typeof createManualSeed;
  parseManualSeedBody?: typeof parseManualSeedBody;
  removeManualSeed?: typeof removeManualSeed;
  getArticleById?: typeof getArticleById;
  readMuteRules?: typeof readMuteRules;
  addMuteRule?: typeof addMuteRule;
  removeMuteRule?: typeof removeMuteRule;
  readTopics?: typeof readTopics;
  /** The topic rows the search route matches (NEWS-387). Default: built from the Brief. */
  readTopicSummaries?: () => Promise<TopicSummary[]>;
  /** Search by meaning (NEWS-533). Without it, search matches words only. */
  queryVector?: QueryVector;
  /** NEWS-534: the item kinds whose story links show on story pages. Default: none. */
  matchKinds?: readonly string[];
  createTopic?: typeof createTopic;
  updateTopic?: typeof updateTopic;
  removeTopic?: typeof removeTopic;
  readTriage?: typeof readTriage;
  readBriefSeen?: typeof readBriefSeen;
  /** Queued brief-seen read-modify-write (NEWS-157). Default: store `updateBriefSeen`. */
  updateBriefSeen?: typeof updateBriefSeen;
  now?: () => Date;
  /**
   * Built shell app handler (NEWS-170). When present, mounted after every API
   * route, and `GET /` is not the JSON message. Brief (`/`, `/latest`, …) and
   * `/shell` paths reach it; any other path is a 404.
   */
  shellHandler?: RequestHandler;
  /**
   * User accounts (NEWS-254), present when the server has a Postgres store.
   * Absent: email sign-in answers 503 and the MVP password works as before.
   */
  accounts?: Accounts;
  /** The ingest contract's token and database (NEWS-228). Missing means the route answers 503. */
  ingest?: IngestConfig;
  /** Live push options (NEWS-384); tests shorten the keep-alive and the stream's age. */
  stream?: StreamOptions;
  /** Case-insensitive admin email for the dashboard (NEWS-225). index.ts passes OPERATOR_EMAIL. */
  operatorEmail?: string;
  /** Sign-in rate limits (NEWS-422); tests shorten them. Default: DEFAULT_SIGN_IN_LIMITS. */
  signInLimits?: Partial<SignInLimits>;
  /** Clock for the sign-in limiter, in ms; tests move it. Default: Date.now. */
  signInClock?: () => number;
  /** Milliseconds now for the public featured read's cache and rate limit (NEWS-486; tests). */
  publicFeaturedClock?: () => number;
  /** Milliseconds now for the /mcp request limits (NEWS-544; tests). */
  assistantClock?: () => number;
};

/** Ingest paths (NEWS-422): every path under /api/ingest, as the proxy matches it, without regard to case. */
const INGEST_PATH = /^\/api\/ingest/i;
/** Assistant access (NEWS-544) is for tools, never for a page on another site. */
const MCP_PATH = /^\/(mcp|oauth|\.well-known)(\/|$)/i;

/**
 * Every path, under /api, of the reader routes that read or write the database (NEWS-526). They refuse a session
 * that could not be checked; topics and the Brief are files and do not. Admin routes, `/api/me` and
 * the password change are not here: they refuse such a session themselves. A test walks the
 * routers and fails for a route that is missing here.
 */
const DATABASE_PATHS = [
  '/stream',
  '/dashboard',
  '/morning',
  '/stories',
  '/sources',
  '/cfp',
  '/weather',
  '/me/settings',
  '/me/assistant-keys',
  '/me/assistant-connect',
  '/me/assistant-connections',
  '/topic-states',
  '/suggestions',
  '/topics/:id/follow-state',
  '/my-stories',
  '/search',
];

/** Preflight answers for the shell's credentialed calls (NEWS-422). */
const CORS_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const CORS_HEADERS = ['Content-Type'];
const CORS_MAX_AGE_SECONDS = 600;

const SEEN_IDS_MAX = 100;

/** `articleIds`: array of 1–SEEN_IDS_MAX non-empty strings; else null. */
function parseSeenArticleIds(body: unknown): string[] | null {
  const raw = (body as { articleIds?: unknown } | null)?.articleIds;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > SEEN_IDS_MAX) return null;
  const ids: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string' || value.trim() === '') return null;
    ids.push(value.trim());
  }
  return ids;
}

function sendTopicWriteError(res: Response, verb: string, err: unknown): void {
  if (err instanceof TopicValidationError) {
    res.status(400).json({ ok: false, error: err.message });
    return;
  }
  if (err instanceof TopicConflictError) {
    res.status(409).json({ ok: false, error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Topic ${verb} failed:`, message);
  res.status(500).json({ ok: false, error: message });
}

/** Newest first by publishedAt, then fetchedAt. */
function sortNewestFirst(articles: readonly Article[]): Article[] {
  return [...articles].sort((a, b) => {
    const aKey = a.publishedAt || a.fetchedAt || '';
    const bKey = b.publishedAt || b.fetchedAt || '';
    return bKey.localeCompare(aKey);
  });
}

/** NEWS-403: shell font files served with a year-long immutable cache. */
const CACHED_SHELL_FONTS = new Set(['/shell/fonts/Geist-Variable.woff2', '/shell/fonts/GeistMono-Variable.woff2']);

/**
 * NEWS-403: add the year-long cache header just before the font response's headers go out, and only
 * when the font was found (200) or still current (304), so a missing font is never cached.
 */
function cacheFontWhenFound(res: Response): void {
  const writeHead = res.writeHead;
  res.writeHead = function (this: Response, ...args: Parameters<typeof writeHead>) {
    const status = typeof args[0] === 'number' ? args[0] : res.statusCode;
    if (status === 200 || status === 304) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return writeHead.apply(this, args);
  } as typeof writeHead;
}

export function createApp(deps: CreateAppDeps = {}): Express {
  const readAllArticles = deps.readArticles ?? readArticles;
  const readServerMeta = deps.readMeta ?? readMeta;
  const seed = deps.createManualSeed ?? createManualSeed;
  const parseSeedBody = deps.parseManualSeedBody ?? parseManualSeedBody;
  const removeSeed = deps.removeManualSeed ?? removeManualSeed;
  const readMutes = deps.readMuteRules ?? readMuteRules;
  const addMute = deps.addMuteRule ?? addMuteRule;
  const removeMute = deps.removeMuteRule ?? removeMuteRule;
  const readTopicList = deps.readTopics ?? readTopics;
  const createOneTopic = deps.createTopic ?? createTopic;
  const updateOneTopic = deps.updateTopic ?? updateTopic;
  const removeOneTopic = deps.removeTopic ?? removeTopic;
  const readTriageStore = deps.readTriage ?? readTriage;
  const getById = deps.getArticleById ?? getArticleById;
  const readSeen = deps.readBriefSeen ?? readBriefSeen;
  const updateSeen = deps.updateBriefSeen ?? updateBriefSeen;
  const now = deps.now ?? (() => new Date());
  // NEWS-445: shared topics, mutes and the Brief's shared-store actions are the admin's.
  const adminRule: AdminRule = { operatorEmail: deps.operatorEmail, accountsOn: deps.accounts !== undefined };
  const adminOnly = requireAdmin(adminRule);

  // A malformed PUBLIC_API_HOST stops the server at start, not on a request.
  publicApiHost();

  const app = express();
  app.disable('x-powered-by');
  // NEWS-422: the proxies in front (Caddy, Tailscale Serve, the Docker hop) are on
  // the private ranges the session cookie already trusts. One definition serves
  // both: req.ip reads X-Forwarded-For only through those peers.
  app.set('trust proxy', (addr: string) => isTrustedPeer(addr));
  app.use(securityHeaders());

  // NEWS-422: on the public name, ingest does not exist. The proxy refuses it too.
  app.use((req, res, next) => {
    if (INGEST_PATH.test(req.path) && isPublicHostRequest(req)) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    next();
  });

  // NEWS-267: CORS only for origins listed in CORS_ORIGINS (read per request so
  // tests can change it). Unset or empty means no CORS headers (same-origin only).
  // NEWS-422: preflight names the shell's methods and headers; ingest never gets CORS.
  app.use(
    cors((req, callback) => {
      const allowed = (process.env.CORS_ORIGINS ?? '')
        .split(',')
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean);
      const origin = req.headers.origin;
      const path = (req.url ?? '').split('?')[0] ?? '';
      const ok = typeof origin === 'string' && allowed.includes(origin) && !INGEST_PATH.test(path) && !MCP_PATH.test(path);
      callback(
        null,
        ok
          ? {
              origin,
              credentials: true,
              methods: CORS_METHODS,
              allowedHeaders: CORS_HEADERS,
              maxAge: CORS_MAX_AGE_SECONDS,
            }
          : { origin: false },
      );
    }),
  );
  // NEWS-486: the public featured-story read. Its cache is cleared by any agent
  // write and any admin story change, so a story made private or removed drops out.
  const publicFeatured = createPublicFeaturedRouter({ ingest: deps.ingest, clock: deps.publicFeaturedClock, now });

  // Ingest contract (NEWS-228): token auth, its own body limit, no session.
  // Mounted ahead of the /api JSON parser and the session guard.
  app.use('/api/ingest', createIngestRouter(deps.ingest, { onWrite: publicFeatured.clear }));

  // NEWS-486: the one story read open signed out. Ahead of the JSON parser and the
  // session middleware, so it reads no body or cookie and makes no session. Only
  // GET /api/public/featured answers here; anything else falls through to the guard.
  app.use('/api/public', publicFeatured.router);

  // NEWS-544: story reads for a reader's AI assistant, by access key. Ahead of the session
  // middleware, so it never reads a cookie.
  app.use(
    '/mcp',
    createAssistantMcpRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail, now, clock: deps.assistantClock }),
  );
  // NEWS-545: the sign-in for Claude's own apps, outside /api because that is where they look for it.
  app.use('/.well-known', createOauthMetadataRouter());
  app.use(
    '/oauth',
    createAssistantOauthRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail, now, clock: deps.assistantClock }),
  );

  app.use('/api', express.json());
  app.use(createSessionMiddleware());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', app: 'mvp-server' });
  });

  // NEWS-435: the version lets the shell deploy check what live runs. `status` stays first, so
  // the Docker health check (r.ok) and the uptime keyword "status":"ok" keep matching.
  // NEWS-450: `notice` and `until` follow only while a valid planned-maintenance notice is active.
  const maintenance = readMaintenanceNotice(process.env);
  app.get('/healthz', (_req, res) => {
    res.json({
      status: 'ok',
      version: readAppVersion(),
      ...activeMaintenanceFields(maintenance, now().getTime()),
    });
  });

  if (!deps.shellHandler) {
    app.get('/', (_req, res) => {
      res.json({ message: 'Informed News MVP server' });
    });
  }

  const briefDeps = {
    readArticles: readAllArticles,
    readTriage: readTriageStore,
    readTopics: readTopicList,
    readMuteRules: readMutes,
    readBriefSeen: readSeen,
    readMeta: readServerMeta,
    now,
  };
  // The Brief overview answers signed out too, with the version only (NEWS-365), so it is ahead of
  // the session guard. Every other Brief route is behind it.
  app.use(
    '/api',
    createBriefOverviewRouter({ ...briefDeps, accounts: deps.accounts }),
  );

  // Ahead of the guard, so its 401 on a Brief route is private to caches as well (NEWS-507).
  app.use('/api', createBriefCacheRouter());
  app.use('/api', requireApiSession(deps.accounts));
  // The Brief adapter (NEWS-44): topics, counts and stories, signed in only (NEWS-365).
  app.use('/api', createKiteBriefRouter(briefDeps));
  // NEWS-526: ahead of the routers that need the database.
  // Mounted on /api like those routers, so both match the same path (`/api//stories` too).
  app.use('/api', express.Router().use(DATABASE_PATHS, requireCheckedSession));
  // Live push (NEWS-384): after the session guard, so the stream is signed-in only.
  app.use('/api', createStreamRouter(deps.ingest, adminRule, deps.stream));
  app.use(
    '/api',
    createDashboardRouter({
      ingest: deps.ingest,
      operatorEmail: deps.operatorEmail,
      accountsOn: adminRule.accountsOn,
      matchKinds: deps.matchKinds,
    }),
  );
  app.use('/api', createMeSettingsRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail }));
  app.use('/api', createAssistantKeyRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail, now }));
  app.use('/api', createAssistantConnectRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail, now }));
  app.use('/api', createTopicFollowRouter({ ingest: deps.ingest, readTopics: readTopicList }));
  app.use('/api', createPrivateStoryRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail }));
  // Admin accounts (NEWS-451): the OPERATOR_EMAIL account only; 404 to anyone else.
  app.use('/api', createAdminUsersRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail }));
  // Admin agents and categories (NEWS-453): the OPERATOR_EMAIL account only; 404 to anyone else.
  app.use('/api', createAdminAgentsRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail, now }));
  // Admin stories (NEWS-452): the OPERATOR_EMAIL account only; 404 to anyone else.
  app.use(
    '/api',
    createAdminStoriesRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail, onChange: publicFeatured.clear }),
  );
  // Create and edit stories (NEWS-522): same gate.
  app.use(
    '/api',
    createAdminStoryEditRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail, onChange: publicFeatured.clear }),
  );
  // Suggest a story (NEWS-522): a reader's own, and the admin's queue under /admin.
  app.use('/api', createSuggestionRouter({ ingest: deps.ingest, operatorEmail: deps.operatorEmail, now }));
  // Cmd-K search (NEWS-387): signed in only, so after the session guard.
  app.use(
    '/api',
    createSearchRouter({
      ingest: deps.ingest,
      operatorEmail: deps.operatorEmail,
      readTopicSummaries:
        deps.readTopicSummaries ??
        createTopicSummaryReader(briefDeps),
      queryVector: deps.queryVector,
    }),
  );
  app.use(
    '/api',
    createAuthRouter(deps.accounts, {
      signInLimiter: createSignInLimiter(deps.signInLimits, deps.signInClock),
      admin: adminRule,
    }),
  );

  /**
   * List articles newest-first (publishedAt, then fetchedAt).
   */
  app.get('/api/articles', async (_req, res) => {
    try {
      const [articles, meta] = await Promise.all([readAllArticles(), readServerMeta()]);
      res.json({ articles: sortNewestFirst(articles), meta });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  /**
   * Topic Brief read marks (NEWS-88): body { articleIds: string[] } (1–100).
   * A story marked read leaves the Brief after the next cleanup run; unknown ids are ignored.
   */
  app.post('/api/brief/seen', async (req, res) => {
    const articleIds = parseSeenArticleIds(req.body);
    if (!articleIds) {
      res.status(400).json({
        ok: false,
        error: `articleIds must be an array of 1–${SEEN_IDS_MAX} non-empty strings`,
      });
      return;
    }
    try {
      let recorded = 0;
      await updateSeen(async (seen) => {
        const triage = await readTriageStore();
        const result = markBriefSeen({ seen, triage, articleIds, now: now() });
        recorded = result.recorded;
        return result.store;
      });
      res.json({ ok: true, recorded });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief seen write failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Mark as unread (NEWS-206): clears the story's seen record so the next
   * cleanup run keeps it. Idempotent; unknown ids → { cleared: 0 }.
   */
  app.delete('/api/brief/seen/:articleId', async (req, res) => {
    const articleId = req.params.articleId.trim();
    if (articleId === '') {
      res.status(400).json({ ok: false, error: 'articleId is required' });
      return;
    }
    try {
      let cleared = 0;
      await updateSeen(async (seen) => {
        const result = unmarkBriefSeen({ seen, articleIds: [articleId], now: now() });
        cleared = result.cleared;
        return result.store;
      });
      res.json({ ok: true, cleared });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief unseen write failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * "Less like this" (NEWS-90): body { kind: 'outlet' } or
   * { kind: 'subject', name, keywords?, description? } → undesired topic.
   * 201 created · 200 outlet already blocked · 400 / 404 / 409 / 500 { ok: false, error }.
   */
  app.post('/api/brief/stories/:articleId/less-like-this', adminOnly, async (req, res) => {
    try {
      const result = await lessLikeThis(req.params.articleId, req.body, {
        getArticle: async (id) => (await readAllArticles()).find((a) => a.id === id) ?? null,
        readTopics: readTopicList,
        createTopic: createOneTopic,
      });
      if (!result.ok) {
        res.status(result.status).json({ ok: false, error: result.error });
        return;
      }
      res.status(result.created ? 201 : 200).json({
        ok: true,
        created: result.created,
        topic: result.topic,
        topics: result.topics,
      });
    } catch (err) {
      sendTopicWriteError(res, 'less-like-this', err);
    }
  });

  /**
   * Global mute rules: veto on the Brief.
   */
  app.get('/api/brief/mutes', async (_req, res) => {
    try {
      const store = await readMutes();
      res.json({ ok: true, rules: store.rules, updatedAt: store.updatedAt });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Mute rules read failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post('/api/brief/mutes', adminOnly, async (req, res) => {
    try {
      const keywordRaw = req.body?.keyword;
      const keyword = typeof keywordRaw === 'string' ? keywordRaw.trim() : '';
      if (!keyword) {
        res.status(400).json({ ok: false, error: 'keyword is required' });
        return;
      }
      const sourceRaw = req.body?.source;
      const source = typeof sourceRaw === 'string' ? sourceRaw : null;

      const result = await addMute(keyword, source);
      res.json({ ok: true, rules: result.rules });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Mute rule create failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.delete('/api/brief/mutes/:id', adminOnly, async (req, res) => {
    try {
      const result = await removeMute(req.params.id);
      res.json({ ok: true, rules: result.rules });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Mute rule delete failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Operator topic list (NEWS-85).
   * Mute rules still apply and always win over desired topics.
   */
  app.get('/api/topics', async (_req, res) => {
    try {
      const store = await readTopicList();
      res.json({ ok: true, topics: store.topics, updatedAt: store.updatedAt });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Topics read failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post('/api/topics', adminOnly, async (req, res) => {
    try {
      const fields = parseTopicCreate(req.body);
      const result = await createOneTopic(fields);
      res.status(201).json({ ok: true, topic: result.topic, topics: result.topics });
    } catch (err) {
      sendTopicWriteError(res, 'create', err);
    }
  });

  app.patch('/api/topics/:id', adminOnly, async (req, res) => {
    try {
      const patch = parseTopicPatch(req.body);
      const result = await updateOneTopic(req.params.id, patch);
      if (!result) {
        res.status(404).json({ ok: false, error: 'topic not found' });
        return;
      }
      res.json({ ok: true, topic: result.topic, topics: result.topics });
    } catch (err) {
      sendTopicWriteError(res, 'update', err);
    }
  });

  app.delete('/api/topics/:id', adminOnly, async (req, res) => {
    try {
      const result = await removeOneTopic(req.params.id);
      res.json({ ok: true, removed: result.removed, topics: result.topics });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Topic delete failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Save an operator seed as a kept story under one desired topic (NEWS-98).
   * 409 when a mute would hide it or it duplicates a kept story.
   */
  app.post('/api/brief/seed', adminOnly, async (req, res) => {
    try {
      const input = parseSeedBody(req.body);
      const result = await seed(input);
      res.json({
        ok: true,
        articleId: result.article.id,
        clusterId: result.article.clusterId!,
        topicId: result.topicId,
      });
    } catch (err) {
      if (err instanceof ManualSeedValidationError) {
        res.status(400).json({ ok: false, error: err.message });
        return;
      }
      if (err instanceof ManualSeedConflictError) {
        res.status(409).json(err.body);
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief seed failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Remove an operator seed from the Brief (NEWS-98). Deletes its triage record;
   * 404 story_not_found · 409 not_a_seed.
   */
  app.post('/api/brief/stories/:articleId/remove', adminOnly, async (req, res) => {
    try {
      const result = await removeSeed(req.params.articleId);
      if (!result.ok) {
        res.status(result.status).json({ ok: false, error: result.error });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief seed remove failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * One article by id.
   */
  app.get('/api/articles/:id', async (req, res) => {
    try {
      const article = await getById(req.params.id);
      if (!article) {
        res.status(404).json({ error: 'Article not found' });
        return;
      }
      res.json({ article });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  // Shell UI (NEWS-170 / NEWS-200): after every API route. Paths the shell does
  // not own fall through to Express' 404.
  if (deps.shellHandler) {
    const shellHandler = deps.shellHandler;
    app.use((req, res, next) => {
      if (!shellOwnsPath(req.path)) {
        next();
        return;
      }
      // NEWS-403: the two self-hosted fonts are cached for a year so a reload uses them instead of
      // re-checking them. The shell asks for them with a ?v= version (fonts.css, app.html); a
      // repo test pins their bytes, so a new font file must bump it. Other paths are left alone.
      if (CACHED_SHELL_FONTS.has(req.path)) cacheFontWhenFound(res);
      shellHandler(req, res, (err?: unknown) => {
        if (err) {
          next(err);
          return;
        }
        if (!res.headersSent) res.status(404).end();
      });
    });
  }

  return app;
}

