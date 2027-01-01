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
  classifyArticleById,
  classifyUnclassifiedArticles,
  createBriefCacheRouter,
  createBriefOverviewRouter,
  createKiteBriefRouter,
  createTopicSummaryReader,
  createManualSeed,
  enrichAcceptedClaims,
  enrichUnenrichedClusters,
  extractClaimsFromArticles,
  listTriageRecords,
  ManualSeedConflictError,
  ManualSeedValidationError,
  buildFilteredOut,
  parseFilteredOutScope,
  parseManualSeedBody,
  removeManualSeed,
  parseTopicCreate,
  parseTopicPatch,
  sortNewestFirst,
  TopicValidationError,
  buildRadarFeed,
  briefClusterKey,
  clusterMatchesMute,
  createRefreshRunner,
  generateFullStory,
  getRefreshRunner,
  lessLikeThis,
  loadClaimsRadar,
  markBriefSeen,
  unmarkBriefSeen,
  summarizeBriefStory,
} from './services/index.js';
import type { RefreshRunner, RefreshSteps } from './services/index.js';
import {
  acceptCluster,
  acceptClaim,
  ackTrackedClaimUpdate,
  FeedbackValidationError,
  addMuteRule,
  createFeedback,
  feedbackTopicNames,
  readFeedback,
  removeFeedback,
  updateFeedback,
  dismissClaimReview,
  ackTrackedUpdate,
  createTopic,
  getArticleById,
  getClaimById,
  readArticles,
  readBriefMembership,
  readBriefSeen,
  readBriefFullStories,
  readBriefSummaries,
  readClaimMembership,
  readMuteRules,
  readMeta,
  readTopics,
  readTrackedClaims,
  readTrackedStories,
  readTriage,
  removeMuteRule,
  removeTopic,
  TopicConflictError,
  trackClaim,
  trackCluster,
  unacceptCluster,
  unacceptClaim,
  untrackClaim,
  untrackCluster,
  updateBriefSeen,
  updateTopic,
} from './store/index.js';
import { shellOwnsPath } from './serveShell.js';
import type { FeedbackSnapshot, FeedbackTopicSnapshot, TrackedEntry } from './store/index.js';
import type { TrackedClaimEntry } from './store/index.js';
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
  /** Default: the process runner, or one built from `refresh` when that is injected */
  refreshRunner?: RefreshRunner;
  /** Builds a fresh runner from these steps; all are required so none falls back to mvp/data or Ollama. */
  refresh?: RefreshSteps;
  readArticles?: typeof readArticles;
  /** Route reads only; a runner built from `refresh` reads `refresh.readMeta`. */
  readMeta?: typeof readMeta;
  acceptCluster?: typeof acceptCluster;
  unacceptCluster?: typeof unacceptCluster;
  readBriefMembership?: typeof readBriefMembership;
  createManualSeed?: typeof createManualSeed;
  parseManualSeedBody?: typeof parseManualSeedBody;
  removeManualSeed?: typeof removeManualSeed;
  trackCluster?: typeof trackCluster;
  untrackCluster?: typeof untrackCluster;
  ackTrackedUpdate?: typeof ackTrackedUpdate;
  readTrackedStories?: typeof readTrackedStories;
  getArticleById?: typeof getArticleById;
  classifyUnclassifiedArticles?: typeof classifyUnclassifiedArticles;
  classifyArticleById?: typeof classifyArticleById;
  extractClaimsFromArticles?: typeof extractClaimsFromArticles;
  enrichUnenrichedClusters?: typeof enrichUnenrichedClusters;
  enrichAcceptedClaims?: typeof enrichAcceptedClaims;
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
  readFeedback?: typeof readFeedback;
  createFeedback?: typeof createFeedback;
  updateFeedback?: typeof updateFeedback;
  removeFeedback?: typeof removeFeedback;
  /** Topic names for the feedback snapshot. Default reads topics.json and does not seed it. */
  feedbackTopicNames?: typeof feedbackTopicNames;
  readTriage?: typeof readTriage;
  loadClaimsRadar?: typeof loadClaimsRadar;
  readClaimMembership?: typeof readClaimMembership;
  acceptClaim?: typeof acceptClaim;
  dismissClaimReview?: typeof dismissClaimReview;
  unacceptClaim?: typeof unacceptClaim;
  readTrackedClaims?: typeof readTrackedClaims;
  trackClaim?: typeof trackClaim;
  untrackClaim?: typeof untrackClaim;
  ackTrackedClaimUpdate?: typeof ackTrackedClaimUpdate;
  getClaimById?: typeof getClaimById;
  readBriefSeen?: typeof readBriefSeen;
  /** Queued brief-seen read-modify-write (NEWS-157). Default: store `updateBriefSeen`. */
  updateBriefSeen?: typeof updateBriefSeen;
  readBriefSummaries?: typeof readBriefSummaries;
  readBriefFullStories?: typeof readBriefFullStories;
  summarizeBriefStory?: typeof summarizeBriefStory;
  generateFullStory?: typeof generateFullStory;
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

const SUMMARY_ERROR_STATUS = {
  not_in_brief: 404,
  rate_limited: 429,
  error: 502,
  parse_failed: 502,
} as const;

function parseClusterId(body: unknown): string | null {
  const raw = (body as { clusterId?: unknown } | null)?.clusterId;
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseClaimId(body: unknown): string | null {
  const raw = (body as { claimId?: unknown } | null)?.claimId;
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseClaimIds(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const claimIds = raw
      .filter((value): value is string => typeof value === 'string')
      .map((value) => value.trim())
      .filter(Boolean);
    return claimIds.length > 0 ? claimIds : undefined;
  }

  if (typeof raw === 'string' && raw.trim()) {
    const claimIds = raw
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    return claimIds.length > 0 ? claimIds : undefined;
  }

  return undefined;
}

function parseBooleanLike(raw: unknown): boolean | undefined {
  return raw === undefined || raw === ''
    ? undefined
    : typeof raw === 'boolean'
      ? raw
      : typeof raw === 'number'
        ? raw !== 0
        : typeof raw === 'string'
          ? ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase())
          : undefined;
}

function httpUrl(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed;
  return null;
}

function feedbackSource(article: Pick<Article, 'publisherDomain' | 'sourceKind'>): string {
  const raw = article.publisherDomain?.trim().toLowerCase().replace(/\.$/, '') ?? '';
  const domain = raw.replace(/^www\./, '');
  return domain.length > 0 ? domain : article.sourceKind;
}

function feedbackSnapshot(
  article: Article,
  topicIds: readonly string[],
  names: ReadonlyMap<string, string>,
): FeedbackSnapshot {
  const topics: FeedbackTopicSnapshot[] = [];
  const seen = new Set<string>();
  for (const raw of topicIds) {
    const id = raw.trim();
    if (id.length === 0 || seen.has(id)) continue;
    seen.add(id);
    const name = names.get(id)?.trim();
    topics.push({ id, name: name && name.length > 0 ? name : id });
  }
  return {
    headline: article.title.trim() || article.publisherTitle?.trim() || 'Untitled',
    source: feedbackSource(article),
    url: httpUrl(article.publisherUrl) ?? httpUrl(article.canonicalUrl) ?? article.canonicalUrl,
    topics,
  };
}

function sendFeedbackError(res: Response, verb: string, err: unknown): void {
  if (err instanceof FeedbackValidationError) {
    res.status(400).json({ ok: false, error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Feedback ${verb} failed:`, message);
  res.status(500).json({ ok: false, error: message });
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

function countMembersForClusterId(
  articles: ReadonlyArray<Pick<Article, 'id' | 'clusterId'>>,
  clusterId: string,
): number {
  let count = 0;
  for (const article of articles) {
    if (briefClusterKey(article) === clusterId) {
      count += 1;
    }
  }
  return count;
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
  const refreshRunner =
    deps.refreshRunner ??
    (deps.refresh ? createRefreshRunner(deps.refresh) : getRefreshRunner());
  const accept = deps.acceptCluster ?? acceptCluster;
  const unaccept = deps.unacceptCluster ?? unacceptCluster;
  const readMembership = deps.readBriefMembership ?? readBriefMembership;
  const seed = deps.createManualSeed ?? createManualSeed;
  const parseSeedBody = deps.parseManualSeedBody ?? parseManualSeedBody;
  const removeSeed = deps.removeManualSeed ?? removeManualSeed;
  const track = deps.trackCluster ?? trackCluster;
  const untrack = deps.untrackCluster ?? untrackCluster;
  const ackTracked = deps.ackTrackedUpdate ?? ackTrackedUpdate;
  const readTracked = deps.readTrackedStories ?? readTrackedStories;
  const readMutes = deps.readMuteRules ?? readMuteRules;
  const addMute = deps.addMuteRule ?? addMuteRule;
  const removeMute = deps.removeMuteRule ?? removeMuteRule;
  const readTopicList = deps.readTopics ?? readTopics;
  const createOneTopic = deps.createTopic ?? createTopic;
  const updateOneTopic = deps.updateTopic ?? updateTopic;
  const removeOneTopic = deps.removeTopic ?? removeTopic;
  const readFeedbackStore = deps.readFeedback ?? readFeedback;
  const createOneFeedback = deps.createFeedback ?? createFeedback;
  const updateOneFeedback = deps.updateFeedback ?? updateFeedback;
  const removeOneFeedback = deps.removeFeedback ?? removeFeedback;
  const topicNamesForFeedback = deps.feedbackTopicNames ?? feedbackTopicNames;
  const readTriageStore = deps.readTriage ?? readTriage;
  const getById = deps.getArticleById ?? getArticleById;
  const classifyBatch = deps.classifyUnclassifiedArticles ?? classifyUnclassifiedArticles;
  const classifyOne = deps.classifyArticleById ?? classifyArticleById;
  const extractClaims = deps.extractClaimsFromArticles ?? extractClaimsFromArticles;
  const enrich = deps.enrichUnenrichedClusters ?? enrichUnenrichedClusters;
  const enrichClaims = deps.enrichAcceptedClaims ?? enrichAcceptedClaims;
  const loadRadarClaims = deps.loadClaimsRadar ?? loadClaimsRadar;
  const readClaimMember = deps.readClaimMembership ?? readClaimMembership;
  const acceptOneClaim = deps.acceptClaim ?? acceptClaim;
  const dismissOneClaimReview = deps.dismissClaimReview ?? dismissClaimReview;
  const unacceptOneClaim = deps.unacceptClaim ?? unacceptClaim;
  const readClaimTracked = deps.readTrackedClaims ?? readTrackedClaims;
  const trackOneClaim = deps.trackClaim ?? trackClaim;
  const untrackOneClaim = deps.untrackClaim ?? untrackClaim;
  const ackTrackedClaim = deps.ackTrackedClaimUpdate ?? ackTrackedClaimUpdate;
  const getClaim = deps.getClaimById ?? getClaimById;
  const readSeen = deps.readBriefSeen ?? readBriefSeen;
  const updateSeen = deps.updateBriefSeen ?? updateBriefSeen;
  const readSummaries = deps.readBriefSummaries ?? readBriefSummaries;
  const readFullStories = deps.readBriefFullStories ?? readBriefFullStories;
  const summarizeStory = deps.summarizeBriefStory ?? summarizeBriefStory;
  const generateStory = deps.generateFullStory ?? generateFullStory;
  const now = deps.now ?? (() => new Date());
  // NEWS-445: shared topics, mutes, Refresh and the Brief's shared-store actions are the admin's.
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
    readBriefSummaries: readSummaries,
    readBriefFullStories: readFullStories,
    readMeta: readServerMeta,
    readBriefMembership: readMembership,
    now,
  };
  // The Brief overview answers signed out too, with the version only (NEWS-365), so it is ahead of
  // the session guard. Every other Brief route is behind it.
  app.use(
    '/api',
    createBriefOverviewRouter({
      ...briefDeps,
      isRefreshRunning: () => refreshRunner.isRunning(),
      refreshRunningSince: () => refreshRunner.runningSince(),
      accounts: deps.accounts,
    }),
  );

  // Ahead of the guard, so its 401 on a Brief route is private to caches as well (NEWS-507).
  app.use('/api', createBriefCacheRouter());
  app.use('/api', requireApiSession(deps.accounts));
  // The Brief adapter (NEWS-44): topics, counts, stories and claims, signed in only (NEWS-365).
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
   * Unified refresh: CFP → curated RSS → topic search → triage → Brief summaries
   * (shared single-flight runner with the timer).
   * Optional body/query: { limit?: number, feedUrl?: string } — ignored when joining a running refresh.
   * Empty/missing radar-sources.json skips curated without failing CFP.
   * Curated/topic search errors are returned in the payload; CFP still succeeds.
   * X/Twitter history is not part of refresh (NEWS-123); see docs/BIRDCLAW.md.
   */
  app.post('/api/fetch', adminOnly, async (req, res) => {
    try {
      const limitRaw = req.body?.limit ?? req.query.limit;
      const feedUrlRaw = req.body?.feedUrl ?? req.query.feedUrl;
      const limit =
        limitRaw !== undefined && limitRaw !== '' ? Number(limitRaw) : undefined;
      const feedUrl = typeof feedUrlRaw === 'string' ? feedUrlRaw : undefined;

      const refresh = await refreshRunner.run('manual', { limit, feedUrl });
      const result = refresh.fetch;

      res.json({
        ok: true,
        feedUrl: result.cfp.feedUrl,
        limit: result.cfp.limit,
        fetched: result.fetched,
        tiers: result.tiers,
        clustered: result.clustered,
        clusters: result.clusters,
        cfp: { fetched: result.cfp.fetched, articles: result.cfp.upserted },
        curated: {
          skipped: result.curated.skipped,
          sources: result.curated.sources,
          fetched: result.curated.fetched,
          errors: result.curated.errors,
          articles: result.curated.upserted,
        },
        topicSearch: {
          skipped: result.topicSearch.skipped,
          providers: result.topicSearch.providers,
          fetched: result.topicSearch.fetched,
          perTopic: result.topicSearch.perTopic,
          errors: result.topicSearch.errors,
          articles: result.topicSearch.upserted.length,
        },
        triage: {
          skipped: result.triage.skipped,
          candidates: result.triage.candidates,
          kept: result.triage.kept,
          dropped: result.triage.dropped,
          byReason: result.triage.byReason,
          jev: result.triage.jev,
          summaryBudget: result.triage.summaryBudget,
          errors: result.triage.errors,
        },
        articles: result.articles,
        refresh: {
          trigger: refresh.trigger,
          joined: refresh.joined,
          startedAt: refresh.startedAt,
          completedAt: refresh.completedAt,
        },
        brief: { summaries: refresh.brief.summaries },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Fetch failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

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
   * Brief membership: accepted cluster ids for the session operator.
   */
  app.get('/api/brief/membership', async (_req, res) => {
    try {
      const membership = await readMembership();
      res.json({
        ok: true,
        acceptedClusterIds: membership.acceptedClusterIds,
        updatedAt: membership.updatedAt,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief membership read failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Topic Brief read marks (NEWS-88): body { articleIds: string[] } (1–100).
   * Snapshots each kept record so the story stays hidden after the next
   * refresh unless significantly updated; unknown ids are ignored.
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
   * refresh keeps it. Idempotent; unknown ids → { cleared: 0 }.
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
   * On-demand AI summary for a story visible in the topic Brief (NEWS-88).
   * 404 not_in_brief · 429 rate_limited · 502 error (Ollama / store).
   */
  app.post('/api/brief/stories/:articleId/summary', async (req, res) => {
    try {
      const result = await summarizeStory(
        req.params.articleId,
        { now: now() },
        {
          readTopics: readTopicList,
          readMuteRules: readMutes,
          readArticles: readAllArticles,
          readTriage: readTriageStore,
          readBriefSeen: readSeen,
          readBriefSummaries: readSummaries,
          readMeta: readServerMeta,
        },
      );
      if (!result.ok) {
        res
          .status(SUMMARY_ERROR_STATUS[result.code])
          .json({ ok: false, error: result.code, message: result.error });
        return;
      }
      res.json({
        ok: true,
        summary: { status: result.summary.status, text: result.summary.text },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief summary failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * On-demand rich story for a story visible in the topic Brief (NEWS-89).
   * 404 not_in_brief · 429 rate_limited · 502 error (Ollama / store).
   */
  app.post('/api/brief/stories/:articleId/full', async (req, res) => {
    try {
      const result = await generateStory(
        req.params.articleId,
        { now: now() },
        {
          readTopics: readTopicList,
          readMuteRules: readMutes,
          readArticles: readAllArticles,
          readTriage: readTriageStore,
          readBriefSeen: readSeen,
          readBriefSummaries: readSummaries,
          readMeta: readServerMeta,
          readBriefFullStories: readFullStories,
        },
      );
      if (!result.ok) {
        res
          .status(SUMMARY_ERROR_STATUS[result.code])
          .json({ ok: false, error: result.code, message: result.error });
        return;
      }
      const { enrichment, deterministic, status, changeSummary } = result.record;
      res.json({
        ok: true,
        fullStory: {
          status,
          ...(enrichment ?? {}),
          ...(deterministic.perspectives ? { perspectives: deterministic.perspectives } : {}),
          ...(deterministic.quote ?? {}),
          ...(changeSummary ? { changeSummary } : {}),
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief full story failed:', message);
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
   * Global mute rules: veto on Radar + Brief.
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
   * Like / Not relevant (NEWS-169). Soft signal only — does not mute.
   * One entry per item; a later POST for the same itemId replaces it.
   */
  app.get('/api/feedback', async (_req, res) => {
    try {
      const store = await readFeedbackStore();
      res.json({ ok: true, entries: store.entries, updatedAt: store.updatedAt });
    } catch (err) {
      sendFeedbackError(res, 'read', err);
    }
  });

  app.post('/api/feedback', async (req, res) => {
    try {
      const itemIdRaw = (req.body as { itemId?: unknown } | null)?.itemId;
      const itemId = typeof itemIdRaw === 'string' ? itemIdRaw.trim() : '';
      if (!itemId) {
        res.status(400).json({ ok: false, error: 'itemId is required' });
        return;
      }
      const found = await getById(itemId);
      if (!found) {
        res.status(404).json({ ok: false, error: 'item not found' });
        return;
      }
      const triage = await readTriageStore();
      const record = triage.records[found.id];
      const topicIds = record ? record.topicIds : (found.topicIds ?? []);
      const names = await topicNamesForFeedback(topicIds);
      const result = await createOneFeedback({
        itemId: found.id,
        signal: (req.body as { signal?: unknown } | null)?.signal,
        comment: (req.body as { comment?: unknown } | null)?.comment,
        snapshot: feedbackSnapshot(found, topicIds, names),
      });
      res.status(result.replaced ? 200 : 201).json({
        ok: true,
        replaced: result.replaced,
        entry: result.entry,
        entries: result.entries,
      });
    } catch (err) {
      sendFeedbackError(res, 'create', err);
    }
  });

  app.patch('/api/feedback/:id', async (req, res) => {
    try {
      const raw = req.body;
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        res.status(400).json({ ok: false, error: 'signal or comment is required' });
        return;
      }
      const body = raw as { signal?: unknown; comment?: unknown };
      const patch: { signal?: unknown; comment?: unknown } = {};
      if ('signal' in body) patch.signal = body.signal;
      if ('comment' in body) patch.comment = body.comment;
      const result = await updateOneFeedback(req.params.id, patch);
      if (!result) {
        res.status(404).json({ ok: false, error: 'feedback not found' });
        return;
      }
      res.json({ ok: true, entry: result.entry, entries: result.entries });
    } catch (err) {
      sendFeedbackError(res, 'update', err);
    }
  });

  app.delete('/api/feedback/:id', async (req, res) => {
    try {
      const result = await removeOneFeedback(req.params.id);
      if (!result) {
        res.status(404).json({ ok: false, error: 'feedback not found' });
        return;
      }
      res.json({ ok: true, removed: true, entries: result.entries });
    } catch (err) {
      sendFeedbackError(res, 'delete', err);
    }
  });

  /**
   * Triage records (NEWS-87): newest first, capped, joined with article fields,
   * plus the last run summary from meta.
   */
  app.get('/api/triage', async (_req, res) => {
    try {
      const [store, articles, meta] = await Promise.all([
        readTriageStore(),
        readAllArticles(),
        readServerMeta(),
      ]);
      res.json({
        ok: true,
        run: meta.triage ?? null,
        records: listTriageRecords(store, articles),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Triage read failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Filtered out (NEWS-90): dropped records for `scope=last` (default; the last
   * triage run) or `scope=window` (last TRIAGE_WINDOW_HOURS), grouped by reason.
   * Unreadable mute rules → no rules, as triage does.
   */
  app.get('/api/triage/filtered', async (req, res) => {
    try {
      const [store, articles, topics, mutes, meta] = await Promise.all([
        readTriageStore(),
        readAllArticles(),
        readTopicList(),
        readMutes().catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          console.warn('Filtered out: mute rules unreadable, continuing without them:', message);
          return { rules: [] };
        }),
        readServerMeta(),
      ]);
      res.json({
        ok: true,
        ...buildFilteredOut({
          store,
          articles,
          topics: topics.topics,
          muteRules: mutes.rules,
          run: meta.triage ?? null,
          scope: parseFilteredOutScope(req.query.scope),
          now: now(),
        }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Filtered out read failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Accept a cluster onto the Brief (idempotent).
   * Also default-track it for developing-story alerts (idempotent).
   */
  app.post('/api/brief/accept', async (req, res) => {
    try {
      const clusterId = parseClusterId(req.body);
      if (!clusterId) {
        res.status(400).json({ ok: false, error: 'clusterId is required' });
        return;
      }

      const result = await accept(clusterId);
      const articles = await readAllArticles();
      const memberCount = countMembersForClusterId(articles, clusterId);
      await track(clusterId, memberCount);

      res.json({ ok: true, acceptedClusterIds: result.acceptedClusterIds });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief accept failed:', message);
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
   * Remove an operator seed from the Brief (NEWS-98). Deletes its triage record
   * (no Filtered out trace); 404 story_not_found · 409 not_a_seed.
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
   * Remove a cluster from Brief membership (idempotent).
   */
  app.post('/api/brief/unaccept', async (req, res) => {
    try {
      const clusterId = parseClusterId(req.body);
      if (!clusterId) {
        res.status(400).json({ ok: false, error: 'clusterId is required' });
        return;
      }

      const result = await unaccept(clusterId);
      res.json({ ok: true, acceptedClusterIds: result.acceptedClusterIds });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief unaccept failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Track a developing story (idempotent).
   * Does NOT Accept the cluster (Track ≠ Accept).
   */
  app.post('/api/brief/track', async (req, res) => {
    try {
      const clusterId = parseClusterId(req.body);
      if (!clusterId) {
        res.status(400).json({ ok: false, error: 'clusterId is required' });
        return;
      }

      const articles = await readAllArticles();
      const memberCount = countMembersForClusterId(articles, clusterId);
      const result = await track(clusterId, memberCount);
      res.json({ ok: true, entries: result.entries satisfies TrackedEntry[] });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief track failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /** Untrack a developing story (idempotent). */
  app.post('/api/brief/untrack', async (req, res) => {
    try {
      const clusterId = parseClusterId(req.body);
      if (!clusterId) {
        res.status(400).json({ ok: false, error: 'clusterId is required' });
        return;
      }

      const result = await untrack(clusterId);
      res.json({ ok: true, entries: result.entries satisfies TrackedEntry[] });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief untrack failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Ack a tracked story update (idempotent).
   * Clears pendingUpdate and bumps memberCountSnapshot to the current full-store count.
   */
  app.post('/api/brief/tracked/ack', async (req, res) => {
    try {
      const clusterId = parseClusterId(req.body);
      if (!clusterId) {
        res.status(400).json({ ok: false, error: 'clusterId is required' });
        return;
      }

      const articles = await readAllArticles();
      const memberCount = countMembersForClusterId(articles, clusterId);
      const result = await ackTracked(clusterId, memberCount);
      res.json({ ok: true, entries: result.entries satisfies TrackedEntry[] });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief tracked ack failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /** List tracked developing stories for the operator. */
  app.get('/api/brief/tracked', async (_req, res) => {
    try {
      const [tracked, articles, mutes] = await Promise.all([
        readTracked(),
        readAllArticles(),
        readMutes(),
      ]);

      const membersByClusterId = new Map<string, Article[]>();
      for (const article of articles) {
        const key = briefClusterKey(article);
        const list = membersByClusterId.get(key) ?? [];
        list.push(article);
        membersByClusterId.set(key, list);
      }

      const entries = tracked.entries.map((entry) => {
        const members = membersByClusterId.get(entry.clusterId) ?? [];
        const muted =
          members.length > 0
            ? clusterMatchesMute({ articles: members }, mutes.rules)
            : false;
        return { ...entry, muted };
      });

      res.json({
        ok: true,
        entries: entries satisfies Array<TrackedEntry & { muted: boolean }>,
        updatedAt: tracked.updatedAt,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Brief tracked read failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Radar feed: clustered CFP + curated RSS headlines only.
   */
  app.get('/api/radar', async (_req, res) => {
    try {
      const [articles, meta, membership, tracked, mutes] = await Promise.all([
        readAllArticles(),
        readServerMeta(),
        readMembership(),
        readTracked(),
        readMutes(),
      ]);
      const allClusters = buildRadarFeed(
        articles,
        membership.acceptedClusterIds,
        tracked.entries.map((entry) => ({
          clusterId: entry.clusterId,
          pendingUpdate: entry.pendingUpdate,
        })),
      );
      const hiddenMutedCount = allClusters.filter((cluster) =>
        clusterMatchesMute(cluster, mutes.rules),
      ).length;
      const clusters = allClusters.filter(
        (cluster) => !clusterMatchesMute(cluster, mutes.rules),
      );
      res.json({
        ok: true,
        clusters,
        hiddenMutedCount,
        meta: {
          lastFetchAt: meta.lastFetchAt,
          lastError: meta.lastError,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Radar feed failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Claims radar inbox: claims + evidence summary + linked headlines.
   */
  app.get('/api/claims/radar', async (_req, res) => {
    try {
      const feed = await loadRadarClaims();
      res.json({ ok: true, ...feed });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claims radar feed failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /** Claim membership: accepted claimIds for the operator. */
  app.get('/api/claims/membership', async (_req, res) => {
    try {
      const membership = await readClaimMember();
      res.json({
        ok: true,
        acceptedClaimIds: membership.acceptedClaimIds,
        updatedAt: membership.updatedAt,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claim membership read failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Accept a claim onto membership (idempotent).
   * Also default-track it for developing-claim alerts (idempotent).
   */
  app.post('/api/claims/accept', async (req, res) => {
    try {
      const claimId = parseClaimId(req.body);
      if (!claimId) {
        res.status(400).json({ ok: false, error: 'claimId is required' });
        return;
      }

      const existing = await getClaim(claimId);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Claim not found' });
        return;
      }

      const result = await acceptOneClaim(claimId);
      await trackOneClaim(claimId);
      await dismissOneClaimReview(claimId);

      res.json({ ok: true, acceptedClaimIds: result.acceptedClaimIds });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claim accept failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post('/api/claims/review/dismiss', async (req, res) => {
    try {
      const claimId = parseClaimId(req.body);
      if (!claimId) {
        res.status(400).json({ ok: false, error: 'claimId is required' });
        return;
      }

      const existing = await getClaim(claimId);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Claim not found' });
        return;
      }

      const result = await dismissOneClaimReview(claimId);
      res.json({ ok: true, dismissedClaimIds: result.dismissedClaimIds });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claim review dismiss failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post('/api/claims/review/dismiss-all', async (_req, res) => {
    try {
      const feed = await loadRadarClaims();
      const claimIds = Array.from(
        new Set(feed.needsReview.map((claim) => claim.claimId)),
      );
      const dismissedClaimIds: string[] = [];

      for (const claimId of claimIds) {
        const result = await dismissOneClaimReview(claimId);
        dismissedClaimIds.push(...result.dismissedClaimIds);
      }

      res.json({ ok: true, dismissedClaimIds });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claim review dismiss-all failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /** Remove a claim from membership (idempotent). */
  app.post('/api/claims/unaccept', async (req, res) => {
    try {
      const claimId = parseClaimId(req.body);
      if (!claimId) {
        res.status(400).json({ ok: false, error: 'claimId is required' });
        return;
      }

      const result = await unacceptOneClaim(claimId);
      res.json({ ok: true, acceptedClaimIds: result.acceptedClaimIds });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claim unaccept failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /** List tracked claims for the operator. */
  app.get('/api/claims/tracked', async (_req, res) => {
    try {
      const tracked = await readClaimTracked();
      res.json({
        ok: true,
        entries: tracked.entries satisfies TrackedClaimEntry[],
        updatedAt: tracked.updatedAt,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Tracked claims read failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Track a claim for updates (idempotent).
   * Does NOT Accept the claim (Track ≠ Accept).
   */
  app.post('/api/claims/track', async (req, res) => {
    try {
      const claimId = parseClaimId(req.body);
      if (!claimId) {
        res.status(400).json({ ok: false, error: 'claimId is required' });
        return;
      }

      const existing = await getClaim(claimId);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Claim not found' });
        return;
      }

      const result = await trackOneClaim(claimId);
      res.json({ ok: true, entries: result.entries satisfies TrackedClaimEntry[] });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claim track failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /** Untrack a claim (idempotent). */
  app.post('/api/claims/untrack', async (req, res) => {
    try {
      const claimId = parseClaimId(req.body);
      if (!claimId) {
        res.status(400).json({ ok: false, error: 'claimId is required' });
        return;
      }

      const result = await untrackOneClaim(claimId);
      res.json({ ok: true, entries: result.entries satisfies TrackedClaimEntry[] });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claim untrack failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Ack a tracked claim update (idempotent).
   * Clears pendingUpdate.
   */
  app.post('/api/claims/tracked/ack', async (req, res) => {
    try {
      const claimId = parseClaimId(req.body);
      if (!claimId) {
        res.status(400).json({ ok: false, error: 'claimId is required' });
        return;
      }

      const existing = await getClaim(claimId);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Claim not found' });
        return;
      }

      const result = await ackTrackedClaim(claimId);
      res.json({ ok: true, entries: result.entries satisfies TrackedClaimEntry[] });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claim tracked ack failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * One article by id (includes classification fields).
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

  /**
   * Classify unclassified articles (batch). Optional body/query: { limit?: number }
   */
  app.post('/api/classify', async (req, res) => {
    try {
      const limitRaw = req.body?.limit ?? req.query.limit;
      const limit =
        limitRaw !== undefined && limitRaw !== '' ? Number(limitRaw) : undefined;

      const result = await classifyBatch({ limit });
      res.json({
        ok: true,
        limit: result.limit,
        attempted: result.attempted,
        succeeded: result.succeeded,
        failed: result.failed,
        bySourceKind: result.bySourceKind,
        articles: result.articles,
        joined: result.joined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Batch classify failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Reclassify a single article by id.
   */
  app.post('/api/classify/:id', async (req, res) => {
    try {
      const result = await classifyOne(req.params.id);
      if (!result) {
        res.status(404).json({ ok: false, error: 'Article not found' });
        return;
      }
      res.json({
        ok: result.ok,
        article: result.article,
        ...(result.error ? { error: result.error } : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Classify by id failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Extract claims from articles (propose → judge → persist).
   * Optional body/query: { limit?: number, force?: boolean, articleIds?: string[] }
   */
  app.post('/api/claims/extract', async (req, res) => {
    try {
      const limitRaw = req.body?.limit ?? req.query.limit;
      const limit =
        limitRaw !== undefined && limitRaw !== '' ? Number(limitRaw) : undefined;

      const forceRaw = req.body?.force ?? req.query.force;
      const force = parseBooleanLike(forceRaw);

      const articleIdsRaw = req.body?.articleIds ?? req.query.articleIds;
      const articleIds = parseClaimIds(articleIdsRaw);

      const result = await extractClaims({
        limit,
        force,
        articleIds,
        readMuteRulesFn: readMutes,
      });
      res.json({
        ok: result.ok,
        limit: result.limit,
        attempted: result.attempted,
        proposed: result.proposed,
        judged: result.judged,
        persistedClaims: result.persistedClaims,
        persistedEvidence: result.persistedEvidence,
        needsReview: result.needsReview,
        failed: result.failed,
        articlesProcessed: result.articlesProcessed,
        skippedMuted: result.skippedMuted,
        claims: result.claims,
        evidence: result.evidence,
        reviewQueued: result.reviewQueued,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claims extract failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Enrich unenriched clusters (batch). Optional body/query: { limit?: number, force?: boolean }
   */
  app.post('/api/enrich', async (req, res) => {
    try {
      const limitRaw = req.body?.limit ?? req.query.limit;
      const limit =
        limitRaw !== undefined && limitRaw !== '' ? Number(limitRaw) : undefined;

      const forceRaw = req.body?.force ?? req.query.force;
      const force = parseBooleanLike(forceRaw);

      const result = await enrich({ limit, force });
      res.json({
        ok: true,
        limit: result.limit,
        attempted: result.attempted,
        succeeded: result.succeeded,
        failed: result.failed,
        keys: result.keys,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Batch enrich failed:', message);
      res.status(500).json({ ok: false, error: message });
    }
  });

  /**
   * Enrich accepted claims with AI-assisted verbiage.
   * Optional body/query: { claimIds?: string[], force?: boolean }
   */
  app.post('/api/claims/enrich', async (req, res) => {
    try {
      const forceRaw = req.body?.force ?? req.query.force;
      const force = parseBooleanLike(forceRaw);
      const claimIdsRaw = req.body?.claimIds ?? req.query.claimIds;
      const claimIds = parseClaimIds(claimIdsRaw);

      const result = await enrichClaims({ claimIds, force });
      res.json({
        ok: true,
        attempted: result.attempted,
        succeeded: result.succeeded,
        failed: result.failed,
        claimIds: result.claimIds,
        skippedClaimIds: result.skippedClaimIds,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Claim enrich failed:', message);
      res.status(500).json({ ok: false, error: message });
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

