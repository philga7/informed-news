import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import type { IngestConfig } from '../ingest/openIngest.js';
import type { AdminRule } from '../auth/admin.js';
import { NO_MORNING, morningOn } from './morningAccess.js';
import { mayAddressStory } from './storyAccess.js';
import { editRefusal } from '../store/postgres/storyEdit.js';
import { mayWriteStory } from './privateStoryRoutes.js';
import { readNewestCfpRoundupTime } from '../store/postgres/cfpRead.js';
import {
  readDashboard,
  readDashboardUpdates,
  readSources,
  readStoryList,
  storiesFollowedFirst,
  type DashboardViewer,
  readLatestWeatherPostedAt,
} from '../store/postgres/dashboardRead.js';
import { isStoryRemoved, readStory, type StoryRecord } from '../store/postgres/dashboardStore.js';
import { clearFollowState, setFollowState } from '../store/postgres/followStore.js';
import { markOpened, markRead, markReadAndOpened, seedFollowReadPlace, type ReadMarkerRecord } from '../store/postgres/readMarkerStore.js';
import { isMorningCard, isMorningDate, readMarketSeries, readMorningDay } from '../store/postgres/morningRead.js';
import { readStoryRail } from '../store/postgres/storyRailRead.js';
import { readNewestEntryTime, readStoryTimeline } from '../store/postgres/storyTimelineRead.js';
import { DashboardStoreError, asInstant, pgErrorCode } from '../store/postgres/storeSupport.js';

/**
 * Dashboard routes (NEWS-225). Mounted on /api after the session guard.
 * GET /api/dashboard reads the home shell.
 * GET /api/stories reads the Stories page (NEWS-341): every story this viewer may see,
 * most recently updated first, with the hidden titles and the category counts.
 * GET /api/sources?range=30d|all reads the Sources page (NEWS-342): cited outlets with
 * their counts and articles. A missing range is 30d; any other value is 400.
 * GET /api/stories/:id/timeline reads the story timeline. `?ahead=1` (NEWS-361) adds the
 * entries dated after now for a session that may write the story; for anyone else, and any
 * other value, it changes nothing about the answer.
 * GET /api/stories/:id/rail reads the story page's right rail (NEWS-281):
 * seat panels, next dates, source counts, and related stories. It writes nothing.
 * PUT and DELETE /api/stories/:id/follow-state set or clear follow and hide.
 * PUT /api/stories/:id/read-marker records how far the reader has got.
 * PUT /api/cfp/read-marker does the same for the CFP block (NEWS-227).
 * PUT /api/weather/read-marker does the same for the Weather card (NEWS-347).
 * GET /api/morning/market/series?days=N reads the Market quote series for the Home
 * sparklines (NEWS-380). It is registered before the dated read. It writes nothing.
 * GET /api/morning/:card/:date reads one Morning card's post for one ET day,
 * for its detail page (NEWS-367). It writes nothing.
 * NEWS-446: a session without Morning (morningAccess.ts) gets no `.morning`, weather
 * tracker or weather-alerts time from /api/dashboard and /api/dashboard/updates, and 404
 * from both Morning reads and PUT /api/weather/read-marker, before any other check.
 * A missing database, a rejected ready(), or a failed query is 503 with no
 * SQL in the body.
 */

const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NEEDS_ACCOUNT = { ok: false, error: 'needs an account' } as const;
const STORY_NOT_FOUND = { ok: false, error: 'Story not found' } as const;
const BAD_RANGE = { ok: false, error: 'range must be 30d or all' } as const;
const BAD_STATE = { ok: false, error: 'state must be follow or hide' } as const;
const BAD_MARKER_TIME = { ok: false, error: 'readUpTo or openedAt must be a time' } as const;
const READ_AFTER_NEWEST = { ok: false, error: 'readUpTo is after the newest entry' } as const;
const BAD_CFP_TIME = { ok: false, error: 'readUpTo must be a time' } as const;
const READ_AFTER_NEWEST_ROUNDUP = { ok: false, error: 'readUpTo is after the newest roundup' } as const;
const READ_AFTER_LATEST_WEATHER = { ok: false, error: 'readUpTo is after the latest weather card' } as const;
const OPENED_TOO_AHEAD = { ok: false, error: 'openedAt is too far ahead' } as const;

const UNKNOWN_CARD = { ok: false, error: 'unknown card' } as const;
const BAD_MORNING_DATE = { ok: false, error: 'date must be YYYY-MM-DD' } as const;
const BAD_SERIES_DAYS = { ok: false, error: 'days must be a whole number' } as const;
const MORNING_NOT_FOUND = { ok: false, error: 'no morning post on or before that date' } as const;

const SERIES_DEFAULT_DAYS = 7;
const SERIES_MIN_DAYS = 2;
const SERIES_MAX_DAYS = 30;
const OPENED_AHEAD_MS = 5 * 60 * 1000;

type FollowWrite = 'set' | 'clear';

type CheckedUser = { user: { email: string } | null } | undefined;

export function viewerFrom(req: Request, res: Response, operatorEmail: string | undefined): DashboardViewer {
  const rawId = req.session?.userId;
  const userId = typeof rawId === 'string' && rawId.trim() !== '' ? rawId : null;
  const checked = res.locals.checkedUser as CheckedUser;
  const email = typeof checked?.user?.email === 'string' ? checked.user.email.trim() : '';
  const operator = operatorEmail?.trim().toLowerCase() ?? '';
  const admin = userId !== null && email !== '' && operator !== '' && email.toLowerCase() === operator;
  return { userId, admin };
}

function storyIdOf(req: Request): string {
  const { id } = req.params;
  return typeof id === 'string' ? id : '';
}

/** `"follow"` or `"hide"`. Anything else, including a missing state, is refused. */
function requestedState(body: unknown): 'follow' | 'hide' | null {
  if (typeof body !== 'object' || body === null) return null;
  const state = (body as { state?: unknown }).state;
  if (state === 'follow' || state === 'hide') return state;
  return null;
}

/**
 * The story a follow or read-marker write may act on. For everyone but the
 * operator, a removed story is not there (NEWS-335). The check is best-effort:
 * a removal that lands between it and the write can leave a row no reader sees.
 */
async function storyForViewer(pool: Pool, id: string, viewer: DashboardViewer): Promise<StoryRecord | null> {
  const story = await readStory(pool, id);
  if (!story || !mayAddressStory(story.ownerUserId, viewer)) return null;
  if (!viewer.admin && (await isStoryRemoved(pool, story.id))) return null;
  return story;
}

type MarkerFields = { readUpTo?: string; openedAt?: string };

/** At least one of readUpTo or openedAt must be present; each present field must be a string. */
function markerFields(body: unknown): MarkerFields | null {
  if (typeof body !== 'object' || body === null) return null;
  const raw = body as Record<string, unknown>;
  const readUpTo = raw.readUpTo;
  const openedAt = raw.openedAt;
  const hasRead = readUpTo !== undefined;
  const hasOpen = openedAt !== undefined;
  if (!hasRead && !hasOpen) return null;
  if (hasRead && typeof readUpTo !== 'string') return null;
  if (hasOpen && typeof openedAt !== 'string') return null;
  const out: MarkerFields = {};
  if (hasRead) out.readUpTo = readUpTo;
  if (hasOpen) out.openedAt = openedAt;
  return out;
}

function parseMarkerInstant(value: string, label: string): string | null {
  try {
    return asInstant(value, label);
  } catch (error: unknown) {
    if (error instanceof DashboardStoreError) return null;
    throw error;
  }
}

function markerJson(record: ReadMarkerRecord) {
  return { ok: true as const, readUpTo: record.readUpTo, lastOpenedAt: record.lastOpenedAt };
}

export function createDashboardRouter(deps: {
  ingest?: IngestConfig;
  operatorEmail?: string;
  /** True when the server has user accounts; with them off the MVP password is the operator (NEWS-445). */
  accountsOn: boolean;
  /** NEWS-534: the item kinds whose story links show on story pages. */
  matchKinds?: readonly string[];
}): Router {
  const router = Router();
  const morningRule: AdminRule = { operatorEmail: deps.operatorEmail, accountsOn: deps.accountsOn };

  /** NEWS-446: whether this session reads Morning. */
  function mayReadMorning(pool: Pool, viewer: DashboardViewer, req: Request, res: Response): Promise<boolean> {
    return morningOn(pool, viewer, req, res, morningRule);
  }

  router.get('/dashboard', (req, res) => {
    void respond(req, res);
  });

  /** The header's update times for shell pages other than Home (NEWS-340). */
  router.get('/dashboard/updates', (req, res) => {
    void respondUpdates(req, res);
  });

  async function respondUpdates(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      const viewer = viewerFrom(req, res, deps.operatorEmail);
      // No Morning: no weather card, so no weather-alerts time (NEWS-446).
      const weather = (await mayReadMorning(config.pool, viewer, req, res)) ? 'read' : null;
      const updates = await readDashboardUpdates(config.pool, viewer, weather);
      if (!res.headersSent) res.json({ ok: true, updates });
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Dashboard updates read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  async function respond(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      const viewer = viewerFrom(req, res, deps.operatorEmail);
      const morning = await mayReadMorning(config.pool, viewer, req, res);
      const body = await readDashboard(config.pool, viewer, { morning });
      if (!res.headersSent) res.json({ ok: true, ...body });
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Dashboard read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  router.get('/morning/market/series', (req, res) => {
    void respondMarketSeries(req, res);
  });

  async function respondMarketSeries(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      if (!(await mayReadMorning(config.pool, viewerFrom(req, res, deps.operatorEmail), req, res))) {
        res.status(404).json(NO_MORNING);
        return;
      }
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Market series read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
      return;
    }
    const raw = req.query.days;
    let requested = SERIES_DEFAULT_DAYS;
    if (raw !== undefined) {
      if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
        res.status(400).json(BAD_SERIES_DAYS);
        return;
      }
      requested = Number(raw);
    }
    const days = Math.min(SERIES_MAX_DAYS, Math.max(SERIES_MIN_DAYS, requested));
    try {
      const series = await readMarketSeries(config.pool, days);
      if (!res.headersSent) res.json({ ok: true, limit: days, ...series });
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Market series read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  router.get('/morning/:card/:date', (req, res) => {
    void respondMorning(req, res);
  });

  async function respondMorning(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    const viewer = viewerFrom(req, res, deps.operatorEmail);
    try {
      await config.ready();
      if (!(await mayReadMorning(config.pool, viewer, req, res))) {
        res.status(404).json(NO_MORNING);
        return;
      }
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Morning read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
      return;
    }
    const card = typeof req.params.card === 'string' ? req.params.card : '';
    const date = typeof req.params.date === 'string' ? req.params.date : '';
    if (!isMorningCard(card)) {
      res.status(404).json(UNKNOWN_CARD);
      return;
    }
    if (!isMorningDate(date)) {
      res.status(400).json(BAD_MORNING_DATE);
      return;
    }
    try {
      const result = await readMorningDay(config.pool, viewer, card, date);
      if (res.headersSent) return;
      if (result.status === 'bad_date') res.status(400).json(BAD_MORNING_DATE);
      else if (result.status === 'not_found') res.status(404).json(MORNING_NOT_FOUND);
      else res.json({ ok: true, ...result.answer });
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Morning read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  router.get('/stories', (req, res) => {
    void respondStories(req, res);
  });

  async function respondStories(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      // NEWS-404: closed stories only with ?closed=1 (the Stories page's "Include closed").
      const includeClosed = req.query.closed === '1';
      const read = await readStoryList(config.pool, viewerFrom(req, res, deps.operatorEmail), new Date(), {
        includeClosed,
      });
      if (!res.headersSent) {
        res.json({
          ok: true,
          stories: storiesFollowedFirst(read),
          hidden: read.hidden,
          categories: read.categories,
          closedCount: read.closedCount,
        });
      }
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Stories read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  router.get('/sources', (req, res) => {
    void respondSources(req, res);
  });

  async function respondSources(req: Request, res: Response): Promise<void> {
    const raw = req.query.range;
    const range = raw === undefined ? '30d' : raw === '30d' || raw === 'all' ? raw : null;
    if (range === null) {
      res.status(400).json(BAD_RANGE);
      return;
    }
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      const outlets = await readSources(config.pool, viewerFrom(req, res, deps.operatorEmail), range);
      if (!res.headersSent) res.json({ ok: true, range, outlets });
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Sources read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  router.get('/stories/:id/timeline', (req, res) => {
    void readTimeline(req, res);
  });

  router.get('/stories/:id/rail', (req, res) => {
    void readRail(req, res);
  });

  async function readRail(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      const rail = await readStoryRail(config.pool, storyIdOf(req), viewerFrom(req, res, deps.operatorEmail), {
        matchKinds: deps.matchKinds,
      });
      if (rail === null) {
        res.status(404).json(STORY_NOT_FOUND);
        return;
      }
      if (!res.headersSent) res.json({ ok: true, ...rail });
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Story rail read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  async function readTimeline(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      const writable = await mayWriteStory(config.pool, storyIdOf(req), req);
      const viewer = viewerFrom(req, res, deps.operatorEmail);
      // The writing screen lists entries dated ahead; so does the admin's Edit page (NEWS-522).
      const includeAhead =
        req.query.ahead === '1' &&
        (writable || (viewer.admin && req.session?.emailSignIn === true && (await editRefusal(config.pool, storyIdOf(req))) === null));
      const timeline = await readStoryTimeline(config.pool, storyIdOf(req), viewer, { includeAhead });
      if (timeline === null) {
        res.status(404).json(STORY_NOT_FOUND);
        return;
      }
      // A live story says whether this session may write it (NEWS-343); a removal stub does not.
      if (res.headersSent) return;
      if (includeAhead) res.set('Cache-Control', 'private, no-store');
      res.json({ ok: true, ...timeline, ...('removed' in timeline ? {} : { writable }) });
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Story timeline read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  router.put('/stories/:id/follow-state', (req, res) => {
    void writeFollow(req, res, 'set');
  });

  router.delete('/stories/:id/follow-state', (req, res) => {
    void writeFollow(req, res, 'clear');
  });

  router.put('/stories/:id/read-marker', (req, res) => {
    void writeReadMarker(req, res);
  });

  async function writeFollow(req: Request, res: Response, mode: FollowWrite): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      const viewer = viewerFrom(req, res, deps.operatorEmail);
      const userId = viewer.userId;
      if (userId === null) {
        res.status(403).json(NEEDS_ACCOUNT);
        return;
      }
      const story = await storyForViewer(config.pool, storyIdOf(req), viewer);
      if (!story) {
        res.status(404).json(STORY_NOT_FOUND);
        return;
      }
      switch (mode) {
        case 'set': {
          const state = requestedState(req.body);
          if (state === null) {
            res.status(400).json(BAD_STATE);
            return;
          }
          const record = await setFollowState(config.pool, userId, { kind: 'story', storyId: story.id }, state);
          // A new follow starts with the story's latest 3 entries new (NEWS-449).
          if (state === 'follow') await seedFollowReadPlace(config.pool, userId, story.id);
          if (!res.headersSent) res.json({ ok: true, state: record.state, updatedAt: record.updatedAt });
          return;
        }
        case 'clear': {
          await clearFollowState(config.pool, userId, { kind: 'story', storyId: story.id });
          if (!res.headersSent) res.status(204).end();
          return;
        }
        default: {
          const unexpected: never = mode;
          throw new Error(`unexpected follow mode ${String(unexpected)}`);
        }
      }
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Follow state failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  async function writeReadMarker(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      const viewer = viewerFrom(req, res, deps.operatorEmail);
      const userId = viewer.userId;
      if (userId === null) {
        res.status(403).json(NEEDS_ACCOUNT);
        return;
      }
      const story = await storyForViewer(config.pool, storyIdOf(req), viewer);
      if (!story) {
        res.status(404).json(STORY_NOT_FOUND);
        return;
      }
      const fields = markerFields(req.body);
      if (fields === null) {
        res.status(400).json(BAD_MARKER_TIME);
        return;
      }
      let readUpTo: string | undefined;
      let openedAt: string | undefined;
      if (fields.readUpTo !== undefined) {
        const instant = parseMarkerInstant(fields.readUpTo, 'readUpTo');
        if (instant === null) {
          res.status(400).json(BAD_MARKER_TIME);
          return;
        }
        readUpTo = instant;
      }
      if (fields.openedAt !== undefined) {
        const instant = parseMarkerInstant(fields.openedAt, 'openedAt');
        if (instant === null) {
          res.status(400).json(BAD_MARKER_TIME);
          return;
        }
        openedAt = instant;
      }
      if (readUpTo !== undefined) {
        const newest = await readNewestEntryTime(config.pool, story.id);
        if (newest === null || readUpTo > newest) {
          res.status(400).json(READ_AFTER_NEWEST);
          return;
        }
      }
      if (openedAt !== undefined) {
        const aheadLimit = Date.now() + OPENED_AHEAD_MS;
        if (Date.parse(openedAt) > aheadLimit) {
          res.status(400).json(OPENED_TOO_AHEAD);
          return;
        }
      }
      const tracker = { kind: 'story' as const, storyId: story.id };
      let record: ReadMarkerRecord | undefined;
      if (readUpTo !== undefined && openedAt !== undefined) {
        record = await markReadAndOpened(config.pool, userId, tracker, readUpTo, openedAt);
      } else if (readUpTo !== undefined) {
        record = await markRead(config.pool, userId, tracker, readUpTo);
      } else if (openedAt !== undefined) {
        record = await markOpened(config.pool, userId, tracker, openedAt);
      }
      if (!record) {
        res.status(400).json(BAD_MARKER_TIME);
        return;
      }
      if (!res.headersSent) res.json(markerJson(record));
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Read marker failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  router.put('/cfp/read-marker', (req, res) => {
    void writeCfpReadMarker(req, res);
  });

  async function writeCfpReadMarker(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      const userId = viewerFrom(req, res, deps.operatorEmail).userId;
      if (userId === null) {
        res.status(403).json(NEEDS_ACCOUNT);
        return;
      }
      const raw = typeof req.body === 'object' && req.body !== null ? (req.body as { readUpTo?: unknown }).readUpTo : undefined;
      const readUpTo = typeof raw === 'string' ? parseMarkerInstant(raw, 'readUpTo') : null;
      if (readUpTo === null) {
        res.status(400).json(BAD_CFP_TIME);
        return;
      }
      const newest = await readNewestCfpRoundupTime(config.pool);
      if (newest === null || readUpTo > newest) {
        res.status(400).json(READ_AFTER_NEWEST_ROUNDUP);
        return;
      }
      const record = await markRead(config.pool, userId, { kind: 'cfp' }, readUpTo);
      if (!res.headersSent) res.json(markerJson(record));
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`CFP read marker failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  router.put('/weather/read-marker', (req, res) => {
    void writeWeatherReadMarker(req, res);
  });

  /** NEWS-347: the Weather card's read place, under the CFP rules. */
  async function writeWeatherReadMarker(req: Request, res: Response): Promise<void> {
    const config = deps.ingest;
    if (!config?.pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    try {
      await config.ready();
      const viewer = viewerFrom(req, res, deps.operatorEmail);
      // NEWS-446: the weather card is Morning's; without Morning there is no card to mark.
      if (!(await mayReadMorning(config.pool, viewer, req, res))) {
        res.status(404).json(NO_MORNING);
        return;
      }
      const userId = viewer.userId;
      if (userId === null) {
        res.status(403).json(NEEDS_ACCOUNT);
        return;
      }
      const raw = typeof req.body === 'object' && req.body !== null ? (req.body as { readUpTo?: unknown }).readUpTo : undefined;
      const readUpTo = typeof raw === 'string' ? parseMarkerInstant(raw, 'readUpTo') : null;
      if (readUpTo === null) {
        res.status(400).json(BAD_CFP_TIME);
        return;
      }
      const latest = await readLatestWeatherPostedAt(config.pool);
      if (latest === null || readUpTo > latest) {
        res.status(400).json(READ_AFTER_LATEST_WEATHER);
        return;
      }
      const record = await markRead(config.pool, userId, { kind: 'weather' }, readUpTo);
      if (!res.headersSent) res.json(markerJson(record));
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Weather read marker failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json(UNAVAILABLE);
    }
  }

  return router;
}
