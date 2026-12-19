import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { readDashboard, readStoryList, storiesNewestFirst } from '../store/postgres/dashboardRead.js';
import {
  createCfpRoundupItem,
  createMorningItem,
  createStory,
  createStoryEntry,
  ensureDashboardSchema,
  type StoryRecord,
} from '../store/postgres/dashboardStore.js';
import { listFollowStates, setFollowState } from '../store/postgres/followStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import { markOpened, markRead } from '../store/postgres/readMarkerStore.js';
import { addStoryCategory, createCategory } from '../store/postgres/storyDetailStore.js';
import type { JsonObject } from '../store/postgres/storeSupport.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

const saved = {
  SESSION_SECRET: process.env.SESSION_SECRET,
  MVP_PASSWORD: process.env.MVP_PASSWORD,
  MVP_PASSWORD_HASH: process.env.MVP_PASSWORD_HASH,
};

let passwordHash: string;

before(async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  // Require the database, as the other store tests do. Do not skip the file.
  const pool = testPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  await pool.end();
  passwordHash = await hashPassword('secret');
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

async function serve(t: TestContext, deps: CreateAppDeps): Promise<string> {
  const app = createApp(deps);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return `http://127.0.0.1:${(address as AddressInfo).port}`;
}

function ingest(pool: Pool | null, ready: () => Promise<void> = async () => undefined): IngestConfig {
  return { pool, ready };
}

async function login(base: string, body: { password: string; email?: string }): Promise<string> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await resp.text();
  assert.equal(resp.status, 200, text);
  return resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; ');
}

async function followState(
  base: string,
  method: 'PUT' | 'DELETE',
  storyId: string,
  cookie = '',
  body?: unknown,
): Promise<{ status: number; body: unknown; text: string }> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const resp = await fetch(`${base}/api/stories/${encodeURIComponent(storyId)}/follow-state`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  let parsed: unknown = text;
  if (text !== '') {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = text;
    }
  }
  return { status: resp.status, body: parsed, text };
}

async function followRowCount(pool: Pool): Promise<number> {
  const result = await pool.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM user_follows');
  return Number(result.rows[0]?.n ?? 0);
}

async function getDashboard(base: string, cookie = ''): Promise<{ status: number; body: unknown }> {
  const resp = await fetch(`${base}/api/dashboard`, { headers: cookie ? { cookie } : {} });
  const text = await resp.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    body = text;
  }
  // The header's update times have their own tests (NEWS-340); the shape tests leave them out.
  if (typeof body === 'object' && body !== null && 'updates' in body) {
    const { updates: _updates, ...rest } = body as Record<string, unknown>;
    body = rest;
  }
  return { status: resp.status, body };
}

const EMPTY = {
  ok: true,
  developing: [],
  quiet: [],
  hidden: [],
  categories: [],
  trackers: { stories: [], weather: null },
  breaking: [],
  cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
  morning: { bluf: null, weather: null, market: null, osint: null },
};

/** What an account without Morning gets (NEWS-446): no `morning` at all. */
const { morning: _noMorning, ...NO_MORNING } = EMPTY;

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, {
    email: `${name}-${randomUUID()}@example.com`,
    displayName: name,
    passwordHash,
  });
}

function hub(
  pool: Pool,
  title: string,
  extras: { ownerUserId?: string | null; status?: StoryRecord['status']; nowSummary?: string | null } = {},
): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title,
    status: extras.status ?? 'developing',
    ownerUserId: extras.ownerUserId ?? null,
    nowSummary: extras.nowSummary ?? null,
  });
}

function entry(
  pool: Pool,
  storyId: string,
  occurredAt: string,
  precision: 'time' | 'day' = 'time',
  id?: string,
) {
  return createStoryEntry(pool, TEST_WRITER, {
    id,
    storyId,
    occurredAt,
    precision,
    headline: 'Headline',
    label: 'reported',
    sources: [],
  });
}

/** The row a story with no entries and no marker produces. */
function bare(story: StoryRecord, over: Record<string, unknown> = {}) {
  return {
    id: story.id,
    title: story.title,
    role: story.role,
    status: story.status,
    nowSummary: story.nowSummary,
    latestEntryAt: null,
    latestEntryPrecision: null,
    newCount: 0,
    readUpTo: null,
    categories: [],
    followState: null,
    hubTitle: null,
    hubId: null,
    private: story.ownerUserId !== null,
    mine: false,
    ...over,
  };
}

test('signed out: dashboard read is 401', async (t) => {
  const base = await serve(t, {});
  const { status } = await getDashboard(base);
  assert.equal(status, 401);
});

test('no pool: dashboard read is 503 data unavailable', async (t) => {
  const missing = await serve(t, {});
  const missingCookie = await login(missing, { password: 'pw' });
  const withoutIngest = await getDashboard(missing, missingCookie);
  assert.equal(withoutIngest.status, 503);
  assert.deepEqual(withoutIngest.body, { ok: false, error: 'data unavailable' });

  const closed = await serve(t, { ingest: ingest(null) });
  const closedCookie = await login(closed, { password: 'pw' });
  const nullPool = await getDashboard(closed, closedCookie);
  assert.equal(nullPool.status, 503);
  assert.deepEqual(nullPool.body, { ok: false, error: 'data unavailable' });
});

test('ready() rejects, or the query throws: 503 data unavailable and no SQL', async (t) => {
  let queried = false;
  const blocking = {
    query() {
      queried = true;
      return Promise.reject(new Error('SELECT should not run'));
    },
  } as unknown as Pool;
  const notReady = await serve(t, {
    ingest: ingest(blocking, () => Promise.reject(new Error('schema-broke-secret'))),
  });
  const cookie = await login(notReady, { password: 'pw' });
  const refused = await getDashboard(notReady, cookie);
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.body, { ok: false, error: 'data unavailable' });
  assert.equal(JSON.stringify(refused.body).includes('schema-broke-secret'), false);
  assert.equal(queried, false, 'ready() runs before the query');

  const exploding = {
    query() {
      return Promise.reject(new Error('syntax error near query-secret-sql'));
    },
  } as unknown as Pool;
  const broken = await serve(t, { ingest: ingest(exploding) });
  const brokenCookie = await login(broken, { password: 'pw' });
  const failed = await getDashboard(broken, brokenCookie);
  assert.equal(failed.status, 503);
  assert.deepEqual(failed.body, { ok: false, error: 'data unavailable' });
  assert.equal(JSON.stringify(failed.body).includes('query-secret-sql'), false);
});

test('empty database, signed in: 200 and the empty shape', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const { status, body } = await getDashboard(base, cookie);
  assert.equal(status, 200);
  assert.deepEqual(body, EMPTY);
});

test('shared stories, the owner, the admin, and a session with no user id', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const admin = await user(pool, 'admin');
  const shared = await hub(pool, 'Shared story', { status: 'active', nowSummary: 'Still counting' });
  const mine = await hub(pool, 'Owner private', { ownerUserId: owner.id, status: 'waiting' });
  const theirs = await hub(pool, 'Other private', { ownerUserId: other.id, status: 'stalled' });
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email.toUpperCase(),
  });

  const ownerCookie = await login(base, { email: owner.email, password: 'secret' });
  const asOwner = await getDashboard(base, ownerCookie);
  assert.equal(asOwner.status, 200);
  assert.deepEqual(asOwner.body, {
    ...NO_MORNING,
    developing: [bare(mine, { mine: true }), bare(shared)],
  });

  const adminCookie = await login(base, { email: admin.email, password: 'secret' });
  const asAdmin = await getDashboard(base, adminCookie);
  assert.equal(asAdmin.status, 200);
  assert.deepEqual(asAdmin.body, {
    ...EMPTY,
    developing: [bare(theirs), bare(mine), bare(shared)],
  });

  const anonCookie = await login(base, { password: 'pw' });
  const asAnon = await getDashboard(base, anonCookie);
  assert.equal(asAnon.status, 200);
  assert.deepEqual(asAnon.body, { ...NO_MORNING, developing: [bare(shared)] });
});

test('hide removes a story, follow keeps it, and hiding a hub leaves its branch', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const someone = await user(pool, 'someone');
  const followed = await hub(pool, 'Alpha');
  const middle = await hub(pool, 'Middle');
  const zulu = await hub(pool, 'Zulu');
  const parent = await hub(pool, 'Hub');
  const child = await createStory(pool, TEST_WRITER, {
    role: 'branch',
    hubId: parent.id,
    title: 'Branch',
    status: 'developing',
  });
  await setFollowState(pool, reader.id, { kind: 'story', storyId: followed.id }, 'follow');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: middle.id }, 'hide');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: zulu.id }, 'hide');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: parent.id }, 'hide');
  await setFollowState(pool, someone.id, { kind: 'story', storyId: followed.id }, 'hide');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const { status, body } = await getDashboard(base, cookie);
  assert.equal(status, 200);
  assert.deepEqual(body, {
    ...NO_MORNING,
    developing: [
      bare(followed, { followState: 'follow' }),
      bare(child, { hubTitle: 'Hub', hubId: parent.id }),
    ],
    hidden: [
      { id: parent.id, title: 'Hub' },
      { id: middle.id, title: 'Middle' },
      { id: zulu.id, title: 'Zulu' },
    ],
  });
});

test('newCount, readUpTo, and quiet follow the viewer marker', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const someone = await user(pool, 'someone');
  const unread = await hub(pool, 'Unread');
  await entry(pool, unread.id, '2026-11-02T10:00:00Z');
  await entry(pool, unread.id, '2026-11-04T10:00:00Z');
  await markRead(pool, someone.id, { kind: 'story', storyId: unread.id }, '2026-11-04T10:00:00Z');
  const empty = await hub(pool, 'Empty');
  await markRead(pool, someone.id, { kind: 'story', storyId: empty.id }, '2026-11-04T10:00:00Z');
  const quiet = await hub(pool, 'Quiet');
  await entry(pool, quiet.id, '2026-11-03T10:00:00Z');
  await entry(pool, quiet.id, '2026-11-06T10:00:00Z');
  await markRead(pool, reader.id, { kind: 'story', storyId: quiet.id }, '2026-11-06T10:00:00Z');
  const fresh = await hub(pool, 'Fresh');
  await entry(pool, fresh.id, '2026-11-01T10:00:00Z');
  await entry(pool, fresh.id, '2026-11-10T10:00:00Z');
  await markRead(pool, reader.id, { kind: 'story', storyId: fresh.id }, '2026-11-01T10:00:00Z');
  // Only followed stories carry a count (NEWS-449).
  for (const story of [fresh, unread, quiet]) {
    await setFollowState(pool, reader.id, { kind: 'story', storyId: story.id }, 'follow');
  }

  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const { status, body } = await getDashboard(base, cookie);
  assert.equal(status, 200);
  assert.deepEqual(body, {
    ...NO_MORNING,
    developing: [
      bare(fresh, {
        latestEntryAt: '2026-11-10T10:00:00.000Z',
        latestEntryPrecision: 'time',
        newCount: 1,
        readUpTo: '2026-11-01T10:00:00.000Z',
        followState: 'follow',
      }),
      bare(unread, {
        latestEntryAt: '2026-11-04T10:00:00.000Z',
        latestEntryPrecision: 'time',
        newCount: 2,
        followState: 'follow',
      }),
      bare(empty),
    ],
    quiet: [
      bare(quiet, {
        latestEntryAt: '2026-11-06T10:00:00.000Z',
        latestEntryPrecision: 'time',
        readUpTo: '2026-11-06T10:00:00.000Z',
        followState: 'follow',
      }),
    ],
    trackers: {
      stories: [
        { id: fresh.id, title: 'Fresh', newCount: 1 },
        { id: unread.id, title: 'Unread', newCount: 2 },
      ],
      weather: null,
    },
  });
});

test('an opened marker with no read time is not read', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const opened = await hub(pool, 'Opened');
  await entry(pool, opened.id, '2026-11-02T10:00:00Z');
  await entry(pool, opened.id, '2026-11-04T10:00:00Z');
  await markOpened(pool, reader.id, { kind: 'story', storyId: opened.id }, '2026-11-05T10:00:00Z');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: opened.id }, 'follow');
  const weatherData: JsonObject = {
    unit: 'F',
    issuedAt: '2026-11-20T11:32:00Z',
    days: ['2026-11-20'],
    locations: [{ name: 'Jefferson', days: [{ high: 64, low: 54 }] }],
  };
  await createMorningItem(pool, TEST_WRITER, {
    id: 'weather-opened',
    kind: 'weather',
    body: 'Opened weather',
    link: null,
    postedAt: '2026-11-20T11:32:00Z',
    data: weatherData,
  });
  await markOpened(pool, reader.id, { kind: 'weather' }, '2026-11-20T12:00:00Z');

  // The reader is the operator, the one account with Morning on (NEWS-446).
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}), operatorEmail: reader.email });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const { status, body } = await getDashboard(base, cookie);
  assert.equal(status, 200);
  assert.deepEqual(body, {
    ...EMPTY,
    developing: [
      bare(opened, {
        latestEntryAt: '2026-11-04T10:00:00.000Z',
        latestEntryPrecision: 'time',
        newCount: 2,
        readUpTo: null,
        followState: 'follow',
      }),
    ],
    trackers: {
      stories: [{ id: opened.id, title: 'Opened', newCount: 2 }],
      weather: { newCount: 1 },
    },
    morning: {
      bluf: null,
      weather: {
        id: 'weather-opened',
        postedAt: '2026-11-20T11:32:00.000Z',
        body: 'Opened weather',
        link: null,
        data: weatherData,
      },
      market: null,
      osint: null,
    },
  });
});

test('a branch row has hubTitle and the latest entry precision', async (t) => {
  const pool = await scratch(t);
  const parent = await hub(pool, 'Election');
  const child = await createStory(pool, TEST_WRITER, {
    role: 'branch',
    hubId: parent.id,
    title: 'Recount',
    status: 'active',
  });
  // Same instant: the greater id decides which precision the row reports.
  await entry(pool, child.id, '2026-11-12', 'day', 'a-day');
  await entry(pool, child.id, '2026-11-12T00:00:00Z', 'time', 'm-time');
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const { status, body } = await getDashboard(base, cookie);
  assert.equal(status, 200);
  assert.deepEqual(body, {
    ...EMPTY,
    developing: [
      bare(child, {
        latestEntryAt: '2026-11-12T00:00:00.000Z',
        latestEntryPrecision: 'time',
        newCount: 0,
        hubTitle: 'Election',
        hubId: parent.id,
      }),
      bare(parent),
    ],
    // Unfollowed: no count, so no tracker (NEWS-449).
    trackers: { stories: [], weather: null },
  });
});

test('category counts include zero and count a story in each of its categories', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const courts = await createCategory(pool, { name: 'Courts', sort: 0 });
  const elections = await createCategory(pool, { name: 'Elections', sort: 0 });
  const empty = await createCategory(pool, { name: 'Empty', sort: 5 });
  const both = await hub(pool, 'Both');
  const electionOnly = await hub(pool, 'Election only');
  const hidden = await hub(pool, 'Hidden courts');
  await addStoryCategory(pool, TEST_WRITER, { storyId: both.id, categoryId: elections.id });
  await addStoryCategory(pool, TEST_WRITER, { storyId: both.id, categoryId: courts.id });
  await addStoryCategory(pool, TEST_WRITER, { storyId: electionOnly.id, categoryId: elections.id });
  await addStoryCategory(pool, TEST_WRITER, { storyId: hidden.id, categoryId: courts.id });
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hidden.id }, 'hide');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const { status, body } = await getDashboard(base, cookie);
  assert.equal(status, 200);
  assert.deepEqual(body, {
    ...NO_MORNING,
    developing: [
      bare(both, {
        categories: [
          { id: courts.id, name: 'Courts' },
          { id: elections.id, name: 'Elections' },
        ],
      }),
      bare(electionOnly, { categories: [{ id: elections.id, name: 'Elections' }] }),
    ],
    hidden: [{ id: hidden.id, title: 'Hidden courts' }],
    categories: [
      { id: courts.id, name: 'Courts', count: 1 },
      { id: elections.id, name: 'Elections', count: 2 },
      { id: empty.id, name: 'Empty', count: 0 },
    ],
  });
});

test('morning returns the latest item of each card, and the weather tracker follows the marker', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const weatherData: JsonObject = {
    unit: 'F',
    issuedAt: '2026-11-20T11:32:00Z',
    days: ['2026-11-20'],
    locations: [{ name: 'Jefferson', days: [{ high: 64, low: 54 }] }],
  };
  const marketData: JsonObject = {
    quotes: [
      { label: 'S&P', value: 7520, changePct: -0.5 },
      { label: 'Nasdaq', value: 23110, changePct: -0.25 },
      { label: 'VIX', value: 18 },
      { label: 'Oil', value: 71, changePct: 1 },
    ],
    notes: ['Needs attention: SPG, RSI 79.6, trim candidate.'],
  };
  await createMorningItem(pool, TEST_WRITER, {
    id: 'bluf-z',
    kind: 'bluf',
    body: 'Yesterday',
    link: null,
    postedAt: '2026-11-19T08:00:00Z',
  });
  await createMorningItem(pool, TEST_WRITER, {
    id: 'bluf-a',
    kind: 'bluf',
    body: 'Today',
    link: 'https://example.com/bluf',
    postedAt: '2026-11-20T08:00:00Z',
  });
  await createMorningItem(pool, TEST_WRITER, {
    id: 'weather-a',
    kind: 'weather',
    body: 'Earlier id',
    link: null,
    postedAt: '2026-11-20T11:32:00Z',
    data: weatherData,
  });
  await createMorningItem(pool, TEST_WRITER, {
    id: 'weather-m',
    kind: 'weather',
    body: 'Later id',
    link: null,
    postedAt: '2026-11-20T11:32:00Z',
    data: weatherData,
  });
  await createMorningItem(pool, TEST_WRITER, {
    id: 'market-1',
    kind: 'market',
    body: 'Markets mixed',
    link: null,
    postedAt: '2026-11-20T09:00:00Z',
    data: marketData,
  });
  // The reader is the operator, the one account with Morning on (NEWS-446).
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}), operatorEmail: reader.email });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const first = await getDashboard(base, cookie);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, {
    ...EMPTY,
    trackers: { stories: [], weather: { newCount: 1 } },
    morning: {
      bluf: {
        id: 'bluf-a',
        postedAt: '2026-11-20T08:00:00.000Z',
        body: 'Today',
        link: 'https://example.com/bluf',
        data: null,
      },
      weather: {
        id: 'weather-m',
        postedAt: '2026-11-20T11:32:00.000Z',
        body: 'Later id',
        link: null,
        data: weatherData,
      },
      market: {
        id: 'market-1',
        postedAt: '2026-11-20T09:00:00.000Z',
        body: 'Markets mixed',
        link: null,
        data: marketData,
      },
      osint: null,
    },
  });

  await markRead(pool, reader.id, { kind: 'weather' }, '2026-11-20T11:32:00Z');
  const second = await getDashboard(base, cookie);
  assert.equal(second.status, 200);
  const again = second.body as { trackers: { weather: unknown }; morning: { weather: { id: string } | null } };
  assert.deepEqual(again.trackers.weather, null);
  assert.equal(again.morning.weather?.id, 'weather-m');
});

test('stories are ordered by latest entry, nulls last, then title, then id', async (t) => {
  const pool = await scratch(t);
  const apple = await hub(pool, 'Apple');
  const mango = await hub(pool, 'Mango');
  const tiedA = await hub(pool, 'Tied');
  const tiedB = await hub(pool, 'Tied');
  const middle = await hub(pool, 'Middle');
  const zebra = await hub(pool, 'Zebra');
  await entry(pool, apple.id, '2026-11-21T12:00:00Z');
  await entry(pool, mango.id, '2026-11-21T12:00:00Z');
  await entry(pool, tiedA.id, '2026-11-20T12:00:00Z');
  await entry(pool, tiedB.id, '2026-11-20T12:00:00Z');
  await entry(pool, middle.id, '2026-11-19T12:00:00Z');
  const [firstTied, secondTied] = [tiedA, tiedB].sort((a, b) => (a.id < b.id ? -1 : 1));
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const { status, body } = await getDashboard(base, cookie);
  assert.equal(status, 200);
  const developing = [
    bare(apple, { latestEntryAt: '2026-11-21T12:00:00.000Z', latestEntryPrecision: 'time' }),
    bare(mango, { latestEntryAt: '2026-11-21T12:00:00.000Z', latestEntryPrecision: 'time' }),
    bare(firstTied, { latestEntryAt: '2026-11-20T12:00:00.000Z', latestEntryPrecision: 'time' }),
    bare(secondTied, { latestEntryAt: '2026-11-20T12:00:00.000Z', latestEntryPrecision: 'time' }),
    bare(middle, { latestEntryAt: '2026-11-19T12:00:00.000Z', latestEntryPrecision: 'time' }),
    bare(zebra),
  ];
  assert.deepEqual(body, {
    ...EMPTY,
    developing,
    trackers: { stories: [], weather: null },
  });
});

test('no pool, or ready() rejects: follow-state is 503, not 403', async (t) => {
  const missing = await serve(t, {});
  const missingCookie = await login(missing, { password: 'pw' });
  const missingPut = await followState(missing, 'PUT', 'any-id', missingCookie, { state: 'follow' });
  assert.equal(missingPut.status, 503);
  assert.deepEqual(missingPut.body, { ok: false, error: 'data unavailable' });
  const missingDelete = await followState(missing, 'DELETE', 'any-id', missingCookie);
  assert.equal(missingDelete.status, 503);
  assert.deepEqual(missingDelete.body, { ok: false, error: 'data unavailable' });

  const closed = await serve(t, { ingest: ingest(null) });
  const closedCookie = await login(closed, { password: 'pw' });
  const nullPool = await followState(closed, 'PUT', 'any-id', closedCookie, { state: 'follow' });
  assert.equal(nullPool.status, 503);
  assert.deepEqual(nullPool.body, { ok: false, error: 'data unavailable' });
  const nullDelete = await followState(closed, 'DELETE', 'any-id', closedCookie);
  assert.equal(nullDelete.status, 503);
  assert.deepEqual(nullDelete.body, { ok: false, error: 'data unavailable' });

  let queried = false;
  const blocking = {
    query() {
      queried = true;
      return Promise.reject(new Error('SELECT should not run'));
    },
  } as unknown as Pool;
  const notReady = await serve(t, {
    ingest: ingest(blocking, () => Promise.reject(new Error('schema-broke-secret'))),
  });
  const cookie = await login(notReady, { password: 'pw' });
  const refused = await followState(notReady, 'PUT', 'any-id', cookie, { state: 'hide' });
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.body, { ok: false, error: 'data unavailable' });
  assert.equal(JSON.stringify(refused.body).includes('schema-broke-secret'), false);
  assert.equal(queried, false, 'ready() runs before the query');
  const refusedDelete = await followState(notReady, 'DELETE', 'any-id', cookie);
  assert.equal(refusedDelete.status, 503);
  assert.deepEqual(refusedDelete.body, { ok: false, error: 'data unavailable' });
});

test('signed in, no user id: follow-state is 403 and writes nothing', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Shared');
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });

  // An unknown id would be 404 if the story check ran before the account check.
  const missing = await followState(base, 'PUT', 'missing-story', cookie, { state: 'follow' });
  assert.equal(missing.status, 403);
  assert.deepEqual(missing.body, { ok: false, error: 'needs an account' });

  const put = await followState(base, 'PUT', story.id, cookie, { state: 'follow' });
  assert.equal(put.status, 403);
  assert.deepEqual(put.body, { ok: false, error: 'needs an account' });
  const removed = await followState(base, 'DELETE', story.id, cookie);
  assert.equal(removed.status, 403);
  assert.deepEqual(removed.body, { ok: false, error: 'needs an account' });
  assert.equal(await followRowCount(pool), 0);
  assert.deepEqual(await listFollowStates(pool, reader.id), []);
});

test('signed out: follow-state is 401', async (t) => {
  const base = await serve(t, {});
  const put = await followState(base, 'PUT', 'any-id', '', { state: 'follow' });
  assert.equal(put.status, 401);
  const removed = await followState(base, 'DELETE', 'any-id');
  assert.equal(removed.status, 401);
});

test('PUT follow, then hide: one row, state hide, and the story leaves developing', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Shared');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const followed = await followState(base, 'PUT', story.id, cookie, { state: 'follow' });
  assert.equal(followed.status, 200);
  const followedRows = await listFollowStates(pool, reader.id);
  assert.equal(followedRows.length, 1);
  assert.deepEqual(followed.body, { ok: true, state: 'follow', updatedAt: followedRows[0]?.updatedAt });

  const hidden = await followState(base, 'PUT', story.id, cookie, { state: 'hide' });
  assert.equal(hidden.status, 200);
  const hiddenRows = await listFollowStates(pool, reader.id);
  assert.deepEqual(hiddenRows, [
    {
      userId: reader.id,
      subject: { kind: 'story', storyId: story.id },
      state: 'hide',
      updatedAt: hiddenRows[0]?.updatedAt,
    },
  ]);
  assert.deepEqual(hidden.body, { ok: true, state: 'hide', updatedAt: hiddenRows[0]?.updatedAt });
  assert.match(hiddenRows[0]?.updatedAt ?? '', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

  const dash = await getDashboard(base, cookie);
  assert.equal(dash.status, 200);
  assert.deepEqual(dash.body, {
    ...NO_MORNING,
    hidden: [{ id: story.id, title: 'Shared' }],
  });
});

test('DELETE clears a hidden story with an empty 204, and a second DELETE is also 204', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Shared');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const hidden = await followState(base, 'PUT', story.id, cookie, { state: 'hide' });
  assert.equal(hidden.status, 200);
  const before = await getDashboard(base, cookie);
  assert.deepEqual(before.body, { ...NO_MORNING, hidden: [{ id: story.id, title: 'Shared' }] });

  const cleared = await followState(base, 'DELETE', story.id, cookie);
  assert.equal(cleared.status, 204);
  assert.equal(cleared.text, '');
  const after = await getDashboard(base, cookie);
  assert.equal(after.status, 200);
  assert.deepEqual(after.body, { ...NO_MORNING, developing: [bare(story)] });
  assert.deepEqual(await listFollowStates(pool, reader.id), []);

  const again = await followState(base, 'DELETE', story.id, cookie);
  assert.equal(again.status, 204);
  assert.equal(again.text, '');
  const still = await getDashboard(base, cookie);
  assert.deepEqual(still.body, { ...NO_MORNING, developing: [bare(story)] });
});

test("another user's private story and an unknown id are 404; the admin can hide and clear", async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const admin = await user(pool, 'admin');
  const story = await hub(pool, 'Private', { ownerUserId: owner.id });
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email.toUpperCase(),
  });
  const otherCookie = await login(base, { email: other.email, password: 'secret' });
  const ownerCookie = await login(base, { email: owner.email, password: 'secret' });
  const adminCookie = await login(base, { email: admin.email, password: 'secret' });

  const denied = await followState(base, 'PUT', story.id, otherCookie, { state: 'hide' });
  assert.equal(denied.status, 404);
  assert.deepEqual(denied.body, { ok: false, error: 'Story not found' });
  const deniedDelete = await followState(base, 'DELETE', story.id, otherCookie);
  assert.equal(deniedDelete.status, 404);
  assert.deepEqual(deniedDelete.body, { ok: false, error: 'Story not found' });

  const missingPut = await followState(base, 'PUT', 'missing-story', otherCookie, { state: 'follow' });
  assert.equal(missingPut.status, 404);
  assert.deepEqual(missingPut.body, { ok: false, error: 'Story not found' });
  const missingDelete = await followState(base, 'DELETE', 'missing-story', otherCookie);
  assert.equal(missingDelete.status, 404);
  assert.deepEqual(missingDelete.body, { ok: false, error: 'Story not found' });
  assert.deepEqual(await listFollowStates(pool, other.id), []);

  const owned = await followState(base, 'PUT', story.id, ownerCookie, { state: 'hide' });
  assert.equal(owned.status, 200);
  const ownerHidden = await getDashboard(base, ownerCookie);
  assert.deepEqual(ownerHidden.body, { ...NO_MORNING, hidden: [{ id: story.id, title: 'Private' }] });
  const ownerClear = await followState(base, 'DELETE', story.id, ownerCookie);
  assert.equal(ownerClear.status, 204);
  assert.equal(ownerClear.text, '');
  const ownerAfter = await getDashboard(base, ownerCookie);
  assert.deepEqual(ownerAfter.body, { ...NO_MORNING, developing: [bare(story, { mine: true })] });

  const adminHide = await followState(base, 'PUT', story.id, adminCookie, { state: 'hide' });
  assert.equal(adminHide.status, 200);
  const adminRows = await listFollowStates(pool, admin.id);
  assert.equal(adminRows.length, 1);
  assert.equal(adminRows[0]?.state, 'hide');
  assert.deepEqual(adminHide.body, { ok: true, state: 'hide', updatedAt: adminRows[0]?.updatedAt });
  const asAdmin = await getDashboard(base, adminCookie);
  assert.deepEqual(asAdmin.body, { ...EMPTY, hidden: [{ id: story.id, title: 'Private' }] });

  const adminClear = await followState(base, 'DELETE', story.id, adminCookie);
  assert.equal(adminClear.status, 204);
  assert.equal(adminClear.text, '');
  const adminAfter = await getDashboard(base, adminCookie);
  assert.deepEqual(adminAfter.body, { ...EMPTY, developing: [bare(story)] });
  assert.deepEqual(await listFollowStates(pool, admin.id), []);
});

const REMOVED_AT = new Date('2026-12-03T15:00:00.000Z');

test('a reader does not see a removed story in developing, quiet, or hidden', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const owner = await user(pool, 'owner');
  const developing = await hub(pool, 'Developing removed', { nowSummary: 'Still counting' });
  const quiet = await hub(pool, 'Quiet removed', { nowSummary: 'Nothing new' });
  const hidden = await hub(pool, 'Hidden removed');
  const personal = await hub(pool, 'Private removed', { ownerUserId: owner.id, nowSummary: 'Owner only' });
  const live = await hub(pool, 'Live story', { nowSummary: 'Still here' });
  await entry(pool, quiet.id, '2026-11-06T10:00:00Z');
  await markRead(pool, reader.id, { kind: 'story', storyId: quiet.id }, '2026-11-06T10:00:00Z');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hidden.id }, 'hide');
  await softRemove(pool, TEST_WRITER, 'story', developing.id, 'withdrawn', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'story', quiet.id, 'duplicate', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'story', hidden.id, 'not a story', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'story', personal.id, 'owner retract', REMOVED_AT);

  const seen = await readDashboard(pool, { userId: reader.id, admin: false }, { morning: true });
  assert.deepEqual(seen.developing, [bare(live)]);
  assert.deepEqual(seen.quiet, []);
  assert.deepEqual(seen.hidden, []);
  const text = JSON.stringify(seen);
  for (const story of [developing, quiet, hidden, personal]) {
    assert.equal(text.includes(story.id), false, story.title);
    assert.equal(text.includes(story.title), false, story.title);
  }

  const asOwner = await readDashboard(pool, { userId: owner.id, admin: false }, { morning: true });
  assert.deepEqual(asOwner.developing, [bare(live)]);
  assert.equal(JSON.stringify(asOwner).includes(personal.id), false);

  const anon = await readDashboard(pool, { userId: null, admin: false }, { morning: true });
  assert.deepEqual(anon.developing, [bare(live)]);
  assert.deepEqual(anon.quiet, []);
  assert.deepEqual(anon.hidden, []);
  assert.equal(JSON.stringify(anon).includes(developing.id), false);
});

test('removing a hub leaves its branch on the reader list, named but not linked (NEWS-337)', async (t) => {
  const pool = await scratch(t);
  const parent = await hub(pool, 'Hub title');
  const child = await createStory(pool, TEST_WRITER, {
    role: 'branch',
    hubId: parent.id,
    title: 'Branch title',
    status: 'developing',
  });
  await softRemove(pool, TEST_WRITER, 'story', parent.id, 'wrong story', REMOVED_AT);

  const seen = await readDashboard(pool, { userId: null, admin: false }, { morning: true });
  assert.deepEqual(seen.developing, [
    bare(child, { hubTitle: 'Hub title', hubId: parent.id, hubLink: false }),
  ]);
  assert.deepEqual(seen.quiet, []);
  assert.deepEqual(seen.hidden, []);
  assert.equal(JSON.stringify(seen).includes('wrong story'), false);

  const asAdmin = await readDashboard(pool, { userId: null, admin: true }, { morning: true });
  assert.deepEqual(asAdmin.developing, [
    bare(child, { hubTitle: 'Hub title', hubId: parent.id }),
    bare(parent, { removed: { text: 'Removed on 2026-12-03: wrong story' } }),
  ]);
});

test('an admin keeps a removed story in its list with the original title and removed text', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const admin = await user(pool, 'admin');
  const developing = await hub(pool, 'Developing removed', { nowSummary: 'Still counting' });
  const quiet = await hub(pool, 'Quiet removed', { nowSummary: 'Nothing new' });
  const hidden = await hub(pool, 'Hidden removed');
  const live = await hub(pool, 'Live story', { nowSummary: 'Still here' });
  await entry(pool, quiet.id, '2026-11-06T10:00:00Z');
  await markRead(pool, admin.id, { kind: 'story', storyId: quiet.id }, '2026-11-06T10:00:00Z');
  await setFollowState(pool, admin.id, { kind: 'story', storyId: hidden.id }, 'hide');
  await softRemove(pool, TEST_WRITER, 'story', developing.id, 'withdrawn', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'story', quiet.id, 'duplicate', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'story', hidden.id, 'not a story', REMOVED_AT);

  const seen = await readDashboard(pool, { userId: admin.id, admin: true }, { morning: true });
  assert.deepEqual(seen.developing, [
    bare(developing, { removed: { text: 'Removed on 2026-12-03: withdrawn' } }),
    bare(live),
  ]);
  assert.deepEqual(seen.quiet, [
    bare(quiet, {
      latestEntryAt: '2026-11-06T10:00:00.000Z',
      latestEntryPrecision: 'time',
      readUpTo: '2026-11-06T10:00:00.000Z',
      removed: { text: 'Removed on 2026-12-03: duplicate' },
    }),
  ]);
  assert.deepEqual(seen.hidden, [
    { id: hidden.id, title: 'Hidden removed', removed: { text: 'Removed on 2026-12-03: not a story' } },
  ]);
  assert.equal(Object.hasOwn(seen.developing[1] ?? {}, 'removed'), false);

  const asReader = await readDashboard(pool, { userId: reader.id, admin: false }, { morning: true });
  assert.deepEqual(asReader.developing, [bare(live)]);
});

test('latestEntryAt and newCount skip a removed entry for every viewer', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const kept = await hub(pool, 'Kept');
  await entry(pool, kept.id, '2026-11-02T10:00:00Z');
  const keptNewer = await entry(pool, kept.id, '2026-11-10T10:00:00Z');
  await markRead(pool, reader.id, { kind: 'story', storyId: kept.id }, '2026-11-01T10:00:00Z');
  await softRemove(pool, TEST_WRITER, 'entry', keptNewer.id, 'superseded', REMOVED_AT);

  const quieted = await hub(pool, 'Quieted');
  await entry(pool, quieted.id, '2026-11-02T10:00:00Z');
  const quietNewer = await entry(pool, quieted.id, '2026-11-10T10:00:00Z');
  await markRead(pool, reader.id, { kind: 'story', storyId: quieted.id }, '2026-11-02T10:00:00Z');
  await softRemove(pool, TEST_WRITER, 'entry', quietNewer.id, 'superseded', REMOVED_AT);
  // Counts show only for followed stories (NEWS-449).
  for (const story of [kept, quieted]) {
    await setFollowState(pool, reader.id, { kind: 'story', storyId: story.id }, 'follow');
  }

  const emptied = await hub(pool, 'Emptied');
  const only = await entry(pool, emptied.id, '2026-11-08T10:00:00Z');
  await softRemove(pool, TEST_WRITER, 'entry', only.id, 'withdrawn', REMOVED_AT);

  for (const admin of [false, true]) {
    const seen = await readDashboard(pool, { userId: reader.id, admin }, { morning: true });
    const keptRow = seen.developing.find((row) => row.id === kept.id);
    assert.ok(keptRow, `admin=${admin}`);
    assert.equal(keptRow.latestEntryAt, '2026-11-02T10:00:00.000Z');
    assert.equal(keptRow.latestEntryPrecision, 'time');
    assert.equal(keptRow.newCount, 1);
    assert.equal(keptRow.readUpTo, '2026-11-01T10:00:00.000Z');
    assert.equal(Object.hasOwn(keptRow, 'removed'), false);

    const quietRow = seen.quiet.find((row) => row.id === quieted.id);
    assert.ok(quietRow, `admin=${admin}`);
    assert.equal(quietRow.latestEntryAt, '2026-11-02T10:00:00.000Z');
    assert.equal(quietRow.newCount, 0);
    assert.equal(Object.hasOwn(quietRow, 'removed'), false);

    const emptiedRow = seen.developing.find((row) => row.id === emptied.id);
    assert.ok(emptiedRow, `admin=${admin}`);
    assert.equal(emptiedRow.latestEntryAt, null);
    assert.equal(emptiedRow.latestEntryPrecision, null);
    assert.equal(emptiedRow.newCount, 0);
    assert.equal(Object.hasOwn(emptiedRow, 'removed'), false);
  }

  const anon = await readDashboard(pool, { userId: null, admin: false }, { morning: true });
  const anonKept = anon.developing.find((row) => row.id === kept.id);
  assert.ok(anonKept);
  assert.equal(anonKept.latestEntryAt, '2026-11-02T10:00:00.000Z');
  assert.equal(anonKept.newCount, 0);
  assert.equal(anonKept.readUpTo, null);
});

test('a missing state or mute is 400 and writes nothing', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Shared');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const missing = await followState(base, 'PUT', story.id, cookie, {});
  assert.equal(missing.status, 400);
  assert.deepEqual(missing.body, { ok: false, error: 'state must be follow or hide' });
  assert.deepEqual(await listFollowStates(pool, reader.id), []);

  const mute = await followState(base, 'PUT', story.id, cookie, { state: 'mute' });
  assert.equal(mute.status, 400);
  assert.deepEqual(mute.body, { ok: false, error: 'state must be follow or hide' });
  assert.equal(await followRowCount(pool), 0);
  assert.deepEqual(await listFollowStates(pool, reader.id), []);

  const dash = await getDashboard(base, cookie);
  assert.equal(dash.status, 200);
  assert.deepEqual(dash.body, { ...NO_MORNING, developing: [bare(story)] });
});

test('morning skips a newer removed card and returns the older unremoved card of that kind', async (t) => {
  const pool = await scratch(t);
  await createMorningItem(pool, TEST_WRITER, {
    id: 'bluf-old',
    kind: 'bluf',
    body: 'Older picture',
    link: null,
    postedAt: '2026-11-19T08:00:00.000Z',
  });
  await createMorningItem(pool, TEST_WRITER, {
    id: 'bluf-new',
    kind: 'bluf',
    body: 'Newer picture',
    link: null,
    postedAt: '2026-11-20T08:00:00.000Z',
  });
  await createMorningItem(pool, TEST_WRITER, {
    id: 'weather-only',
    kind: 'weather',
    body: 'Rain',
    link: null,
    postedAt: '2026-11-20T11:32:00.000Z',
  });
  await softRemove(pool, TEST_WRITER, 'morning', 'bluf-new', 'wrong card', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'morning', 'weather-only', 'bad forecast', REMOVED_AT);

  for (const admin of [false, true]) {
    const dash = await readDashboard(pool, { userId: null, admin }, { morning: true });
    assert.deepEqual(dash.morning?.bluf, {
      id: 'bluf-old',
      postedAt: '2026-11-19T08:00:00.000Z',
      body: 'Older picture',
      link: null,
      data: null,
    });
    assert.equal(dash.morning?.weather, null);
    assert.equal(dash.morning?.market, null);
    assert.equal(dash.morning?.osint, null);
    const text = JSON.stringify(dash.morning);
    assert.equal(text.includes('Newer picture'), false);
    assert.equal(text.includes('bluf-new'), false);
    assert.equal(text.includes('Rain'), false);
  }
});

test('follow and hide on a removed story answer a reader as a missing story; the operator is unchanged', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const shared = await hub(pool, 'Removed shared');
  const personal = await hub(pool, 'Removed private', { ownerUserId: owner.id });
  await setFollowState(pool, reader.id, { kind: 'story', storyId: shared.id }, 'follow');
  const before = await listFollowStates(pool, reader.id);
  await softRemove(pool, TEST_WRITER, 'story', shared.id, 'withdrawn', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'story', personal.id, 'withdrawn', REMOVED_AT);
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });

  const cases = [
    { who: reader, storyId: shared.id },
    { who: owner, storyId: shared.id },
    { who: owner, storyId: personal.id },
  ];
  for (const { who, storyId } of cases) {
    const cookie = await login(base, { email: who.email, password: 'secret' });
    for (const [method, body] of [['PUT', { state: 'hide' }], ['PUT', { state: 'follow' }], ['PUT', { state: 'nope' }], ['DELETE', undefined]] as const) {
      const answer = await followState(base, method, storyId, cookie, body);
      const missing = await followState(base, method, 'missing-story', cookie, body);
      assert.equal(answer.status, 404, `${method} ${JSON.stringify(body)}`);
      assert.deepEqual(answer.body, missing.body);
    }
  }
  assert.deepEqual(await listFollowStates(pool, reader.id), before);
  assert.deepEqual(await listFollowStates(pool, owner.id), []);

  const adminCookie = await login(base, { email: admin.email, password: 'secret' });
  for (const story of [shared, personal]) {
    assert.equal((await followState(base, 'PUT', story.id, adminCookie, { state: 'hide' })).status, 200);
    assert.equal((await followState(base, 'DELETE', story.id, adminCookie)).status, 204);
  }
});

test('updates: newest visible entry, newest live CFP item and the weather alerts time (NEWS-340)', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const live = await hub(pool, 'Live hub');
  await entry(pool, live.id, '2026-12-01T20:00:00.000Z');
  const mine = await hub(pool, 'Mine', { ownerUserId: owner.id });
  await entry(pool, mine.id, '2026-12-02T09:00:00.000Z');
  const gone = await hub(pool, 'Gone hub');
  await entry(pool, gone.id, '2026-12-03T09:00:00.000Z');
  await softRemove(pool, TEST_WRITER, 'story', gone.id, 'wrong story', REMOVED_AT);
  await createCfpRoundupItem(pool, TEST_WRITER, { id: 'cfp:1', roundupAt: '2026-12-01T21:02:00.000Z', title: 'One', url: null });
  await createCfpRoundupItem(pool, TEST_WRITER, { id: 'cfp:2', roundupAt: '2026-12-02T21:02:00.000Z', title: 'Two', url: null });
  await softRemove(pool, TEST_WRITER, 'cfp_item', 'cfp:2', 'duplicate', REMOVED_AT);
  await createMorningItem(pool, TEST_WRITER, {
    id: 'wx-1',
    kind: 'weather',
    body: 'Weather',
    link: null,
    postedAt: '2026-12-02T11:32:00Z',
    data: { unit: 'F', issuedAt: '2026-12-02T06:32:00-05:00', days: ['2026-12-02'], alertsAt: '2026-12-01T21:59:00-05:00', locations: [{ name: 'Jefferson', days: [{ high: 64, low: 54 }] }] },
  });

  const anon = await readDashboard(pool, { userId: other.id, admin: false }, { morning: true });
  assert.deepEqual(anon.updates, {
    storiesAt: '2026-12-01T20:00:00.000Z',
    cfpAt: '2026-12-01T21:02:00.000Z',
    alertsAt: '2026-12-02T02:59:00.000Z',
  });
  const asOwner = await readDashboard(pool, { userId: owner.id, admin: false }, { morning: true });
  assert.equal(asOwner.updates.storiesAt, '2026-12-02T09:00:00.000Z');
  const asAdmin = await readDashboard(pool, { userId: null, admin: true }, { morning: true });
  assert.equal(asAdmin.updates.storiesAt, '2026-12-03T09:00:00.000Z');
});

test('updates: every part is null with nothing stored (NEWS-340)', async (t) => {
  const pool = await scratch(t);
  const read = await readDashboard(pool, { userId: null, admin: false }, { morning: true });
  assert.deepEqual(read.updates, { storiesAt: null, cfpAt: null, alertsAt: null });
});

test('GET /api/dashboard/updates: 401 signed out, the same updates signed in (NEWS-340)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Live hub');
  await entry(pool, story.id, '2026-12-01T20:00:00.000Z');
  const base = await serve(t, { ingest: ingest(pool) });
  const out = await fetch(`${base}/api/dashboard/updates`);
  assert.equal(out.status, 401);
  const cookie = await login(base, { password: 'pw' });
  const res = await fetch(`${base}/api/dashboard/updates`, { headers: { cookie } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    ok: true,
    updates: { storiesAt: '2026-12-01T20:00:00.000Z', cfpAt: null, alertsAt: null },
  });
});

test('updates: an entry after now does not make Stories updated later than now (NEWS-346)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Live hub');
  const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const ahead = new Date(Date.now() + 6 * 60 * 1000).toISOString();
  await entry(pool, story.id, past);
  await entry(pool, story.id, ahead);
  const read = await readDashboard(pool, { userId: null, admin: false }, { morning: true });
  assert.equal(read.updates.storiesAt, past);
  assert.ok(read.updates.storiesAt !== null && Date.parse(read.updates.storiesAt) <= Date.now());
  // The admin's read follows the same rule.
  const asAdmin = await readDashboard(pool, { userId: null, admin: true }, { morning: true });
  assert.equal(asAdmin.updates.storiesAt, past);

  // Home and GET /api/dashboard/updates still agree.
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const res = await fetch(`${base}/api/dashboard/updates`, { headers: { cookie } });
  const body = (await res.json()) as { updates: { storiesAt: string | null } };
  assert.equal(body.updates.storiesAt, past);
  const dash = await fetch(`${base}/api/dashboard`, { headers: { cookie } });
  assert.equal(((await dash.json()) as { updates: { storiesAt: string | null } }).updates.storiesAt, past);
});

test('updates: only future entries leave Stories updated empty (NEWS-346)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Live hub');
  await entry(pool, story.id, new Date(Date.now() + 10 * 60 * 1000).toISOString());
  const read = await readDashboard(pool, { userId: null, admin: false }, { morning: true });
  assert.equal(read.updates.storiesAt, null);
});

test('rows: a future-dated newest entry does not set the row time or sort it first (NEWS-352)', async (t) => {
  const pool = await scratch(t);
  const now = new Date('2026-12-08T15:00:00.000Z');
  const ahead = await hub(pool, 'Ahead hub');
  const recent = await hub(pool, 'Recent hub');
  await entry(pool, ahead.id, '2026-12-08T12:00:00.000Z');
  await entry(pool, ahead.id, '2026-12-08T15:05:00.000Z');
  await entry(pool, recent.id, '2026-12-08T14:00:00.000Z');
  const read = await readDashboard(pool, { userId: null, admin: false }, { morning: true, now });
  assert.deepEqual(
    read.developing.map((row) => [row.title, row.latestEntryAt]),
    [
      ['Recent hub', '2026-12-08T14:00:00.000Z'],
      ['Ahead hub', '2026-12-08T12:00:00.000Z'],
    ],
  );
  // The Stories page shares the read, so it agrees.
  const list = storiesNewestFirst(await readStoryList(pool, { userId: null, admin: false }, now));
  assert.deepEqual(list.map((row) => [row.title, row.latestEntryAt]), [
    ['Recent hub', '2026-12-08T14:00:00.000Z'],
    ['Ahead hub', '2026-12-08T12:00:00.000Z'],
  ]);
  // Once its time comes, the entry counts like any other.
  const later = await readDashboard(pool, { userId: null, admin: false }, { morning: true, now: new Date('2026-12-08T15:06:00.000Z') });
  assert.equal(later.developing[0]?.title, 'Ahead hub');
  assert.equal(later.developing[0]?.latestEntryAt, '2026-12-08T15:05:00.000Z');
});

test('rows: a story whose only entries are in the future reads like one with none (NEWS-352)', async (t) => {
  const pool = await scratch(t);
  const now = new Date('2026-12-08T15:00:00.000Z');
  const only = await hub(pool, 'Only future');
  await entry(pool, only.id, '2026-12-08T16:00:00.000Z');
  const read = await readDashboard(pool, { userId: null, admin: false }, { morning: true, now });
  const row = read.developing.find((r) => r.id === only.id);
  assert.equal(row?.latestEntryAt, null);
  assert.equal(row?.latestEntryPrecision, null);
  // Its "+N new" counts only entries that have come: none yet.
  assert.equal(row?.newCount, 0);
});

// NEWS-347: the weather read place, written the way the CFP one is.
async function putWeatherMarker(
  base: string,
  cookie: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const resp = await fetch(`${base}/api/weather/read-marker`, { method: 'PUT', headers, body: JSON.stringify(body) });
  return { status: resp.status, body: (await resp.json()) as Record<string, unknown> };
}

function weatherCard(pool: Pool, id: string, postedAt: string) {
  return createMorningItem(pool, TEST_WRITER, { id, kind: 'weather', body: id, link: null, postedAt });
}

test('PUT /api/weather/read-marker clears the Weather +1, forward-only; a newer card brings it back (NEWS-347)', async (t) => {
  const pool = await scratch(t);
  const one = await user(pool, 'one');
  const two = await user(pool, 'two');
  await weatherCard(pool, 'w-1', '2026-11-20T11:32:00Z');
  // Only the operator has Morning (NEWS-446): each account is the operator on its own server.
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}), operatorEmail: one.email });
  const twoBase = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}), operatorEmail: two.email });
  const oneCookie = await login(base, { email: one.email, password: 'secret' });
  const twoCookie = await login(twoBase, { email: two.email, password: 'secret' });
  const weatherOf = async (cookie: string) =>
    ((await getDashboard(cookie === twoCookie ? twoBase : base, cookie)).body as { trackers: { weather: unknown } })
      .trackers.weather;

  assert.deepEqual(await weatherOf(oneCookie), { newCount: 1 });
  const put = await putWeatherMarker(base, oneCookie, { readUpTo: '2026-11-20T11:32:00.000Z' });
  assert.equal(put.status, 200);
  assert.deepEqual(put.body, { ok: true, readUpTo: '2026-11-20T11:32:00.000Z', lastOpenedAt: null });
  assert.equal(await weatherOf(oneCookie), null);
  assert.deepEqual(await weatherOf(twoCookie), { newCount: 1 });

  const back = await putWeatherMarker(base, oneCookie, { readUpTo: '2026-11-19T00:00:00.000Z' });
  assert.equal(back.status, 200);
  assert.equal(back.body.readUpTo, '2026-11-20T11:32:00.000Z');

  await weatherCard(pool, 'w-2', '2026-11-21T11:32:00Z');
  assert.deepEqual(await weatherOf(oneCookie), { newCount: 1 });
});

test('PUT /api/weather/read-marker: 403, 400s, and no change on refusal (NEWS-347)', async (t) => {
  const pool = await scratch(t);
  const one = await user(pool, 'one');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}), operatorEmail: one.email });
  const noAccount = await login(base, { password: 'pw' });
  const cookie = await login(base, { email: one.email, password: 'secret' });
  const after = { ok: false, error: 'readUpTo is after the latest weather card' };

  // With accounts on, a session with no account has no Morning, so no weather card (NEWS-446).
  const denied = await putWeatherMarker(base, noAccount, { readUpTo: '2026-11-20T11:32:00Z' });
  assert.equal(denied.status, 404);
  assert.deepEqual(denied.body, { ok: false, error: 'not found' });
  // Accounts off: the MVP password reads Morning but has no account to keep a read place for.
  const off = await serve(t, { ingest: ingest(pool) });
  const offDenied = await putWeatherMarker(off, await login(off, { password: 'pw' }), { readUpTo: '2026-11-20T11:32:00Z' });
  assert.equal(offDenied.status, 403);
  assert.deepEqual(offDenied.body, { ok: false, error: 'needs an account' });

  const none = await putWeatherMarker(base, cookie, { readUpTo: '2026-11-20T11:32:00Z' });
  assert.equal(none.status, 400);
  assert.deepEqual(none.body, after);

  await weatherCard(pool, 'w-1', '2026-11-20T11:32:00Z');
  for (const body of [{}, { readUpTo: 5 }, { readUpTo: 'not a time' }, { openedAt: '2026-11-20T11:32:00Z' }]) {
    const resp = await putWeatherMarker(base, cookie, body);
    assert.equal(resp.status, 400);
    assert.deepEqual(resp.body, { ok: false, error: 'readUpTo must be a time' });
  }
  const later = await putWeatherMarker(base, cookie, { readUpTo: '2026-11-20T11:33:00Z' });
  assert.equal(later.status, 400);
  assert.deepEqual(later.body, after);
  const rows = await pool.query(`SELECT 1 FROM read_markers WHERE user_id = $1 AND tracker_kind = 'weather'`, [one.id]);
  assert.equal(rows.rowCount, 0);
});

test('PUT /api/weather/read-marker: 503 with no database (NEWS-347)', async (t) => {
  const none = await serve(t, { ingest: ingest(null) });
  const cookie = await login(none, { password: 'pw' });
  const put = await putWeatherMarker(none, cookie, { readUpTo: '2026-11-20T11:32:00Z' });
  assert.equal(put.status, 503);
});

test('followed stories sort first in developing, each group newest first; trackers list only followed stories (NEWS-405, NEWS-449)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const newest = await hub(pool, 'Newest');
  const middle = await hub(pool, 'Middle');
  const oldest = await hub(pool, 'Oldest');
  const noEntries = await hub(pool, 'No entries');
  await entry(pool, newest.id, '2026-11-21T12:00:00Z');
  await entry(pool, middle.id, '2026-11-20T12:00:00Z');
  await entry(pool, oldest.id, '2026-11-19T12:00:00Z');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const titles = async () => {
    const { body } = (await getDashboard(base, cookie)) as {
      body: { developing: { title: string }[]; trackers: { stories: { title: string }[] } };
    };
    return {
      developing: body.developing.map((row: { title: string }) => row.title),
      trackers: body.trackers.stories.map((row: { title: string }) => row.title),
    };
  };

  assert.deepEqual(await titles(), {
    developing: ['Newest', 'Middle', 'Oldest', 'No entries'],
    trackers: [],
  });

  assert.equal((await followState(base, 'PUT', oldest.id, cookie, { state: 'follow' })).status, 200);
  assert.equal((await followState(base, 'PUT', noEntries.id, cookie, { state: 'follow' })).status, 200);
  assert.deepEqual(await titles(), {
    developing: ['Oldest', 'No entries', 'Newest', 'Middle'],
    trackers: ['Oldest'],
  });

  assert.equal((await followState(base, 'DELETE', oldest.id, cookie)).status, 204);
  assert.deepEqual((await titles()).developing, ['No entries', 'Newest', 'Middle', 'Oldest']);
});

type CountedDashboard = {
  developing: { id: string; newCount: number; readUpTo: string | null }[];
  quiet: { id: string; newCount: number }[];
  trackers: { stories: { id: string; newCount: number }[] };
};

async function counted(base: string, cookie: string): Promise<CountedDashboard> {
  return (await getDashboard(base, cookie)).body as CountedDashboard;
}

test('NEWS-449: an unfollowed story has no new-entry count, even with entries past the marker', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const plain = await hub(pool, 'Plain');
  await entry(pool, plain.id, '2026-11-02T10:00:00Z');
  await entry(pool, plain.id, '2026-11-03T10:00:00Z');
  const marked = await hub(pool, 'Marked');
  await entry(pool, marked.id, '2026-11-02T10:00:00Z');
  await entry(pool, marked.id, '2026-11-05T10:00:00Z');
  await markRead(pool, reader.id, { kind: 'story', storyId: marked.id }, '2026-11-02T10:00:00Z');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const body = await counted(base, cookie);
  assert.deepEqual(body.developing.map((row) => [row.id, row.newCount]).sort(), [
    [marked.id, 0],
    [plain.id, 0],
  ].sort());
  assert.deepEqual(body.trackers.stories, []);
});

test('NEWS-449: a new follow starts with its latest 3 entries new', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Busy');
  for (const day of ['01', '02', '03', '04', '05']) await entry(pool, story.id, `2026-11-${day}T10:00:00Z`);
  // A removed entry and a later entry (not yet shown) do not count toward the 3.
  const removed = await entry(pool, story.id, '2026-11-06T10:00:00Z');
  await softRemove(pool, TEST_WRITER, 'entry', removed.id, 'wrong');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  assert.equal((await followState(base, 'PUT', story.id, cookie, { state: 'follow' })).status, 200);
  const body = await counted(base, cookie);
  const row = body.developing.find((r) => r.id === story.id);
  assert.equal(row?.newCount, 3);
  assert.equal(row?.readUpTo, '2026-11-02T10:00:00.000Z');
  assert.deepEqual(body.trackers.stories, [{ id: story.id, title: 'Busy', newCount: 3 }]);
});

test('NEWS-449: a new follow of a story with fewer than 3 entries counts them all; none counts 0', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const two = await hub(pool, 'Two');
  await entry(pool, two.id, '2026-11-01T10:00:00Z');
  await entry(pool, two.id, '2026-11-02T10:00:00Z');
  const none = await hub(pool, 'None');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  await followState(base, 'PUT', two.id, cookie, { state: 'follow' });
  await followState(base, 'PUT', none.id, cookie, { state: 'follow' });
  const body = await counted(base, cookie);
  assert.equal(body.developing.find((r) => r.id === two.id)?.newCount, 2);
  const empty = [...body.developing, ...body.quiet].find((r) => r.id === none.id);
  assert.equal(empty?.newCount, 0);
  // Nothing is stored for an empty story; its first entry then counts as 1.
  assert.equal((await pool.query('SELECT 1 FROM read_markers WHERE tracker_id = $1', [none.id])).rowCount, 0);
  await entry(pool, none.id, new Date(Date.now() - 1000).toISOString());
  assert.equal((await counted(base, cookie)).developing.find((r) => r.id === none.id)?.newCount, 1);
});

test('NEWS-449: following leaves an existing read place untouched, and unfollowing keeps it', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Marked');
  for (const day of ['01', '02', '03', '04', '05']) await entry(pool, story.id, `2026-11-${day}T10:00:00Z`);
  await markRead(pool, reader.id, { kind: 'story', storyId: story.id }, '2026-11-04T10:00:00Z');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  await followState(base, 'PUT', story.id, cookie, { state: 'follow' });
  let row = (await counted(base, cookie)).developing.find((r) => r.id === story.id);
  assert.equal(row?.newCount, 1);
  assert.equal(row?.readUpTo, '2026-11-04T10:00:00.000Z');
  // A second follow call and an unfollow-then-follow change nothing either.
  await followState(base, 'PUT', story.id, cookie, { state: 'follow' });
  await followState(base, 'DELETE', story.id, cookie);
  await followState(base, 'PUT', story.id, cookie, { state: 'follow' });
  row = (await counted(base, cookie)).developing.find((r) => r.id === story.id);
  assert.equal(row?.readUpTo, '2026-11-04T10:00:00.000Z');
  assert.equal(row?.newCount, 1);
});

test('NEWS-449: an opened-only marker (no read time) gets the latest 3 on follow; hide sets nothing', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const opened = await hub(pool, 'Opened');
  const hidden = await hub(pool, 'Hidden');
  for (const s of [opened, hidden]) {
    for (const day of ['01', '02', '03', '04']) await entry(pool, s.id, `2026-11-${day}T10:00:00Z`);
  }
  await markOpened(pool, reader.id, { kind: 'story', storyId: opened.id }, '2026-11-09T10:00:00Z');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  await followState(base, 'PUT', opened.id, cookie, { state: 'follow' });
  await followState(base, 'PUT', hidden.id, cookie, { state: 'hide' });
  assert.equal((await counted(base, cookie)).developing.find((r) => r.id === opened.id)?.newCount, 3);
  const marks = await pool.query('SELECT 1 FROM read_markers WHERE tracker_id = $1', [hidden.id]);
  assert.equal(marks.rowCount, 0);
});

test('NEWS-449: the Stories page read keeps true counts for unfollowed stories (only the dashboard drops them)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Unfollowed');
  await entry(pool, story.id, '2026-11-02T10:00:00Z');
  await entry(pool, story.id, '2026-11-05T10:00:00Z');
  await markRead(pool, reader.id, { kind: 'story', storyId: story.id }, '2026-11-02T10:00:00Z');
  const list = await readStoryList(pool, { userId: reader.id, admin: false });
  assert.equal(list.developing.find((r) => r.id === story.id)?.newCount, 1);
  const dash = await readDashboard(pool, { userId: reader.id, admin: false }, { morning: true });
  assert.equal(dash.developing.find((r) => r.id === story.id)?.newCount, 0);
  assert.equal(dash.quiet.length, 0);
});

test('NEWS-449: a future-dated entry is left out of the latest 3, and hide-then-follow keeps the read place', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Ahead');
  for (const day of ['01', '02', '03', '04']) await entry(pool, story.id, `2026-11-${day}T10:00:00Z`);
  await entry(pool, story.id, new Date(Date.now() + 60_000).toISOString());
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  await followState(base, 'PUT', story.id, cookie, { state: 'follow' });
  let row = (await counted(base, cookie)).developing.find((r) => r.id === story.id);
  assert.equal(row?.newCount, 3);
  assert.equal(row?.readUpTo, '2026-11-01T10:00:00.000Z');
  await followState(base, 'PUT', story.id, cookie, { state: 'hide' });
  await followState(base, 'PUT', story.id, cookie, { state: 'follow' });
  row = (await counted(base, cookie)).developing.find((r) => r.id === story.id);
  assert.equal(row?.readUpTo, '2026-11-01T10:00:00.000Z');
});
