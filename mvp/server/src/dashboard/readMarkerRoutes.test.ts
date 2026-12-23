import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import {
  createStory,
  createStoryEntry,
  ensureDashboardSchema,
  type StoryRecord,
} from '../store/postgres/dashboardStore.js';
import { setFollowState } from '../store/postgres/followStore.js';
import { markOpened, markRead, readMarker } from '../store/postgres/readMarkerStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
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

async function putReadMarker(
  base: string,
  storyId: string,
  cookie = '',
  body?: unknown,
): Promise<{ status: number; body: unknown; text: string; headers: Record<string, string> }> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const resp = await fetch(`${base}/api/stories/${encodeURIComponent(storyId)}/read-marker`, {
    method: 'PUT',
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
  const { date: _date, ...answered } = Object.fromEntries(resp.headers);
  return { status: resp.status, body: parsed, text, headers: answered };
}

async function getTimeline(
  base: string,
  storyId: string,
  cookie: string,
): Promise<{ status: number; body: unknown }> {
  const resp = await fetch(`${base}/api/stories/${encodeURIComponent(storyId)}/timeline`, {
    headers: { cookie },
  });
  const text = await resp.text();
  return { status: resp.status, body: JSON.parse(text) as unknown };
}

async function markerRowCount(pool: Pool): Promise<number> {
  const result = await pool.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM read_markers');
  return Number(result.rows[0]?.n ?? 0);
}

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
  extras: { ownerUserId?: string | null } = {},
): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title,
    status: 'developing',
    ownerUserId: extras.ownerUserId ?? null,
  });
}

function entry(pool: Pool, storyId: string, occurredAt: string, headline = 'Headline') {
  return createStoryEntry(pool, TEST_WRITER, {
    storyId,
    occurredAt,
    precision: 'time',
    headline,
    label: 'reported',
    sources: [],
  });
}

const BAD_TIME = { ok: false, error: 'readUpTo or openedAt must be a time' } as const;
const AFTER_NEWEST = { ok: false, error: 'readUpTo is after the newest entry' } as const;
const OPENED_AHEAD = { ok: false, error: 'openedAt is too far ahead' } as const;

test('signed out: read-marker is 401', async (t) => {
  const base = await serve(t, {});
  const put = await putReadMarker(base, 'any-id', '', { readUpTo: '2026-01-01T00:00:00.000Z' });
  assert.equal(put.status, 401);
});

test('no pool, or ready() rejects: read-marker is 503 and does not query', async (t) => {
  const missing = await serve(t, {});
  const missingCookie = await login(missing, { password: 'pw' });
  const missingPut = await putReadMarker(missing, 'any-id', missingCookie, {
    readUpTo: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(missingPut.status, 503);
  assert.deepEqual(missingPut.body, { ok: false, error: 'data unavailable' });

  const closed = await serve(t, { ingest: ingest(null) });
  const closedCookie = await login(closed, { password: 'pw' });
  const nullPool = await putReadMarker(closed, 'any-id', closedCookie, {
    readUpTo: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(nullPool.status, 503);
  assert.deepEqual(nullPool.body, { ok: false, error: 'data unavailable' });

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
  const refused = await putReadMarker(notReady, 'any-id', cookie, { readUpTo: '2026-01-01T00:00:00.000Z' });
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.body, { ok: false, error: 'data unavailable' });
  assert.equal(JSON.stringify(refused.body).includes('schema-broke-secret'), false);
  assert.equal(queried, false, 'ready() runs before the query');
});

test('signed in, no user id: read-marker is 403 and writes nothing', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Shared');
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const before = await markerRowCount(pool);

  const missing = await putReadMarker(base, randomUUID(), cookie, { readUpTo: '2026-01-01T00:00:00.000Z' });
  assert.equal(missing.status, 403);
  assert.deepEqual(missing.body, { ok: false, error: 'needs an account' });

  const put = await putReadMarker(base, story.id, cookie, { readUpTo: '2026-01-01T00:00:00.000Z' });
  assert.equal(put.status, 403);
  assert.deepEqual(put.body, { ok: false, error: 'needs an account' });
  assert.equal(await markerRowCount(pool), before);
});

test('missing story, private for this account, owner and admin can mark; hidden story can be marked', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const admin = await user(pool, 'admin');
  const reader = await user(pool, 'reader');
  const personal = await hub(pool, 'Private', { ownerUserId: owner.id });
  const shared = await hub(pool, 'Shared');
  const hiddenStory = await hub(pool, 'Hidden');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hiddenStory.id }, 'hide');
  const when = '2026-11-20T12:00:00.000Z';
  await entry(pool, personal.id, when);
  await entry(pool, hiddenStory.id, when);
  await entry(pool, shared.id, when);
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email.toUpperCase(),
  });
  const otherCookie = await login(base, { email: other.email, password: 'secret' });
  const ownerCookie = await login(base, { email: owner.email, password: 'secret' });
  const adminCookie = await login(base, { email: admin.email, password: 'secret' });
  const readerCookie = await login(base, { email: reader.email, password: 'secret' });

  const missing = await putReadMarker(base, randomUUID(), otherCookie, { readUpTo: when });
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { ok: false, error: 'Story not found' });

  const denied = await putReadMarker(base, personal.id, otherCookie, { readUpTo: when });
  assert.equal(denied.status, 404);
  assert.deepEqual(denied.body, { ok: false, error: 'Story not found' });
  assert.equal(await readMarker(pool, other.id, { kind: 'story', storyId: personal.id }), null);

  const ownerPut = await putReadMarker(base, personal.id, ownerCookie, { readUpTo: when });
  assert.equal(ownerPut.status, 200);
  const ownerBody = ownerPut.body as Record<string, unknown>;
  assert.equal(ownerBody.ok, true);
  assert.equal(ownerBody.readUpTo, when);
  assert.equal(ownerBody.lastOpenedAt, null);
  assert.equal('userId' in ownerBody, false);
  assert.equal('tracker' in ownerBody, false);

  const adminPut = await putReadMarker(base, personal.id, adminCookie, { openedAt: '2026-11-21T10:00:00.000Z' });
  assert.equal(adminPut.status, 200);

  const hidden = await putReadMarker(base, hiddenStory.id, readerCookie, { readUpTo: when });
  assert.equal(hidden.status, 200);
  assert.equal((hidden.body as Record<string, unknown>).readUpTo, when);

  const sharedPut = await putReadMarker(base, shared.id, otherCookie, { readUpTo: when });
  assert.equal(sharedPut.status, 200);
});

test('bad body: missing fields, empty object, number, zoneless — 400 and no row', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Shared');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const noBody = await putReadMarker(base, story.id, cookie);
  assert.equal(noBody.status, 400);
  assert.deepEqual(noBody.body, BAD_TIME);
  assert.equal(await markerRowCount(pool), 0);

  const empty = await putReadMarker(base, story.id, cookie, {});
  assert.equal(empty.status, 400);
  assert.deepEqual(empty.body, BAD_TIME);

  const number = await putReadMarker(base, story.id, cookie, { readUpTo: 1 });
  assert.equal(number.status, 400);
  assert.deepEqual(number.body, BAD_TIME);

  const zoneless = await putReadMarker(base, story.id, cookie, { readUpTo: '2026-11-20T12:00:00' });
  assert.equal(zoneless.status, 400);
  assert.deepEqual(zoneless.body, BAD_TIME);
  assert.equal(await markerRowCount(pool), 0);
});

test('readUpTo valid and openedAt malformed: 400 and no row', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Shared');
  await entry(pool, story.id, '2026-11-20T12:00:00.000Z');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const mixed = await putReadMarker(base, story.id, cookie, {
    readUpTo: '2026-11-20T12:00:00.000Z',
    openedAt: 'not-a-time',
  });
  assert.equal(mixed.status, 400);
  assert.deepEqual(mixed.body, BAD_TIME);
  assert.equal(await readMarker(pool, reader.id, { kind: 'story', storyId: story.id }), null);
});

test('readUpTo after newest entry, or story with no entries: 400 and marker unchanged', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const withEntries = await hub(pool, 'With entries');
  const newest = '2026-11-20T12:00:00.000Z';
  await entry(pool, withEntries.id, '2026-11-19T10:00:00.000Z', 'Older');
  await entry(pool, withEntries.id, newest, 'Latest');
  const bare = await hub(pool, 'No entries');
  const seed = '2026-11-18T08:00:00.000Z';
  await markRead(pool, reader.id, { kind: 'story', storyId: withEntries.id }, seed);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const after = await putReadMarker(base, withEntries.id, cookie, { readUpTo: '2026-11-21T00:00:00.000Z' });
  assert.equal(after.status, 400);
  assert.deepEqual(after.body, AFTER_NEWEST);
  assert.equal(
    (await readMarker(pool, reader.id, { kind: 'story', storyId: withEntries.id }))?.readUpTo,
    seed,
  );

  const emptyStory = await putReadMarker(base, bare.id, cookie, { readUpTo: '2026-01-01T00:00:00.000Z' });
  assert.equal(emptyStory.status, 400);
  assert.deepEqual(emptyStory.body, AFTER_NEWEST);
  assert.equal(await readMarker(pool, reader.id, { kind: 'story', storyId: bare.id }), null);
});

test('readUpTo equal to newest: 200 and GET timeline shows readUpTo', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Mark');
  const newest = '2026-11-20T12:00:00.000Z';
  await entry(pool, story.id, newest);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const put = await putReadMarker(base, story.id, cookie, { readUpTo: newest });
  assert.equal(put.status, 200);
  const body = put.body as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ['lastOpenedAt', 'ok', 'readUpTo']);
  assert.equal(body.ok, true);
  assert.equal(body.readUpTo, newest);
  assert.equal(body.lastOpenedAt, null);

  const timeline = await getTimeline(base, story.id, cookie);
  assert.equal(timeline.status, 200);
  assert.equal((timeline.body as Record<string, unknown>).readUpTo, newest);
});

test('earlier readUpTo returns 200 and stored later time stays', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Forward only');
  const newest = '2026-11-20T12:00:00.000Z';
  const earlier = '2026-11-19T10:00:00.000Z';
  await entry(pool, story.id, newest);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const first = await putReadMarker(base, story.id, cookie, { readUpTo: newest });
  assert.equal(first.status, 200);
  const second = await putReadMarker(base, story.id, cookie, { readUpTo: earlier });
  assert.equal(second.status, 200);
  assert.equal((second.body as Record<string, unknown>).readUpTo, newest);
});

/** An entry dated ahead. The store refuses a time this far ahead, so it is moved there in the database. */
async function entryAhead(pool: Pool, storyId: string, occurredAt: string): Promise<void> {
  const made = await entry(pool, storyId, '2026-11-01T12:00:00.000Z', 'Dated ahead');
  await pool.query('UPDATE story_entries SET occurred_at = $2 WHERE id = $1', [made.id, occurredAt]);
}

test('an entry dated ahead changes no answer, for a reader, the owner or the admin (NEWS-498)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const past = '2026-11-20T12:00:00.000Z';
  const hour = 60 * 60 * 1000;
  const start = Date.now();
  const at = (hours: number) => new Date(start + hours * hour).toISOString();
  const pair = async (ownerUserId: string | null, entries: string[]) => {
    const plain = await hub(pool, 'Plain', { ownerUserId });
    const ahead = await hub(pool, 'Ahead', { ownerUserId });
    for (const story of [plain, ahead]) {
      for (const occurredAt of entries) await entry(pool, story.id, occurredAt);
    }
    await entryAhead(pool, ahead.id, at(48));
    return { plain, ahead };
  };
  const shared = await pair(null, [past]);
  const sharedBare = await pair(null, []);
  const personal = await pair(owner.id, [past]);
  const personalBare = await pair(owner.id, []);
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });

  const cases = [
    { who: reader, pairs: [shared, sharedBare] },
    { who: owner, pairs: [shared, sharedBare, personal, personalBare] },
    { who: admin, pairs: [shared, sharedBare, personal, personalBare] },
  ];
  // Between now and the entry, at it, and after it; with an openedAt; then the newest shown entry.
  const refused = [
    { readUpTo: at(24) },
    { readUpTo: at(48) },
    { readUpTo: at(72) },
    { readUpTo: at(24), openedAt: past },
    { readUpTo: at(24), openedAt: at(24) },
  ];
  for (const { who, pairs } of cases) {
    const cookie = await login(base, { email: who.email, password: 'secret' });
    for (const { plain, ahead } of pairs) {
      for (const body of refused) {
        const answer = await putReadMarker(base, ahead.id, cookie, body);
        assert.equal(answer.status, 400, JSON.stringify(body));
        assert.deepEqual(answer.body, AFTER_NEWEST);
        assert.deepEqual(answer, await putReadMarker(base, plain.id, cookie, body));
      }
      assert.equal(await readMarker(pool, who.id, { kind: 'story', storyId: ahead.id }), null);
      for (const body of [{ readUpTo: past }, { openedAt: past }, { openedAt: at(24) }]) {
        const answer = await putReadMarker(base, ahead.id, cookie, body);
        assert.deepEqual(answer, await putReadMarker(base, plain.id, cookie, body), JSON.stringify(body));
      }
    }
  }
});

test('an entry can be marked read from the moment the timeline shows it (NEWS-498)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Its time comes');
  const past = '2026-11-20T12:00:00.000Z';
  const comes = Date.now() + 60 * 60 * 1000;
  const ahead = new Date(comes).toISOString();
  await entry(pool, story.id, past);
  await entryAhead(pool, story.id, ahead);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const shown = async () => ((await getTimeline(base, story.id, cookie)).body as { entries: unknown[] }).entries.length;

  t.mock.timers.enable({ apis: ['Date'], now: comes - 1 });
  assert.equal(await shown(), 1);
  assert.equal((await putReadMarker(base, story.id, cookie, { readUpTo: past })).status, 200);
  assert.equal((await putReadMarker(base, story.id, cookie, { readUpTo: ahead })).status, 400);

  t.mock.timers.setTime(comes);
  assert.equal(await shown(), 2);
  const put = await putReadMarker(base, story.id, cookie, { readUpTo: ahead });
  assert.equal(put.status, 200, put.text);
  assert.equal((put.body as Record<string, unknown>).readUpTo, ahead);
});

test('openedAt six minutes ahead with readUpTo: 400 and neither field written', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Clock');
  const newest = '2026-11-20T12:00:00.000Z';
  await entry(pool, story.id, newest);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const sixAhead = new Date(Date.now() + 6 * 60 * 1000).toISOString();

  const bad = await putReadMarker(base, story.id, cookie, {
    readUpTo: newest,
    openedAt: sixAhead,
  });
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.body, OPENED_AHEAD);
  assert.equal(await readMarker(pool, reader.id, { kind: 'story', storyId: story.id }), null);
});

test('openedAt four minutes ahead: 200', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Soon');
  const fourAhead = new Date(Date.now() + 4 * 60 * 1000).toISOString();
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const put = await putReadMarker(base, story.id, cookie, { openedAt: fourAhead });
  assert.equal(put.status, 200);
  const body = put.body as Record<string, unknown>;
  assert.equal(body.ok, true);
  assert.equal(body.readUpTo, null);
  assert.equal(body.lastOpenedAt, fourAhead);
});

test('earlier openedAt returns stored later lastOpenedAt', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Opened');
  const later = '2026-11-21T14:00:00.000Z';
  const earlier = '2026-11-20T10:00:00.000Z';
  await markOpened(pool, reader.id, { kind: 'story', storyId: story.id }, later);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const put = await putReadMarker(base, story.id, cookie, { openedAt: earlier });
  assert.equal(put.status, 200);
  assert.equal((put.body as Record<string, unknown>).lastOpenedAt, later);
});

test('both readUpTo and openedAt: markRead then markOpened in one response', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Both');
  const newest = '2026-11-20T12:00:00.000Z';
  const opened = '2026-11-20T11:00:00.000Z';
  await entry(pool, story.id, newest);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const put = await putReadMarker(base, story.id, cookie, { readUpTo: newest, openedAt: opened });
  assert.equal(put.status, 200);
  const body = put.body as Record<string, unknown>;
  assert.equal(body.readUpTo, newest);
  assert.equal(body.lastOpenedAt, opened);
  assert.deepEqual(await readMarker(pool, reader.id, { kind: 'story', storyId: story.id }), {
    userId: reader.id,
    tracker: { kind: 'story', storyId: story.id },
    readUpTo: newest,
    lastOpenedAt: opened,
  });
});

test('both times: a failing second write rolls back the first', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Rollback');
  const newest = '2026-11-20T12:00:00.000Z';
  await entry(pool, story.id, newest);
  // Only the second write (last_opened_at) can fail: reject any non-null value.
  await pool.query('ALTER TABLE read_markers ADD CONSTRAINT no_opened CHECK (last_opened_at IS NULL)');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const put = await putReadMarker(base, story.id, cookie, {
    readUpTo: newest,
    openedAt: '2026-11-20T11:00:00.000Z',
  });
  assert.equal(put.status, 503);
  assert.equal(await readMarker(pool, reader.id, { kind: 'story', storyId: story.id }), null);
});

test('unknown JSON fields are ignored', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Ignore extra');
  const when = '2026-11-20T12:00:00.000Z';
  await entry(pool, story.id, when);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const put = await putReadMarker(base, story.id, cookie, { readUpTo: when, extra: true });
  assert.equal(put.status, 200);
  assert.equal((put.body as Record<string, unknown>).readUpTo, when);
});

test('a read marker on a removed story answers a reader as a missing story; the operator is unchanged', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const shared = await hub(pool, 'Removed shared');
  const personal = await hub(pool, 'Removed private', { ownerUserId: owner.id });
  await entry(pool, shared.id, '2026-11-06T10:00:00Z');
  await entry(pool, personal.id, '2026-11-06T10:00:00Z');
  await softRemove(pool, TEST_WRITER, 'story', shared.id, 'withdrawn');
  await softRemove(pool, TEST_WRITER, 'story', personal.id, 'withdrawn');
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });

  const cases = [
    { who: reader, storyId: shared.id },
    { who: owner, storyId: personal.id },
  ];
  const bodies = [{ readUpTo: '2026-11-06T10:00:00Z' }, { openedAt: '2026-11-06T11:00:00Z' }, {}];
  for (const { who, storyId } of cases) {
    const cookie = await login(base, { email: who.email, password: 'secret' });
    for (const body of bodies) {
      const answer = await putReadMarker(base, storyId, cookie, body);
      const missing = await putReadMarker(base, 'missing-story', cookie, body);
      assert.equal(answer.status, 404, JSON.stringify(body));
      assert.equal(answer.text, missing.text);
    }
  }
  assert.equal(await markerRowCount(pool), 0);

  const adminCookie = await login(base, { email: admin.email, password: 'secret' });
  for (const story of [shared, personal]) {
    const answer = await putReadMarker(base, story.id, adminCookie, { readUpTo: '2026-11-06T10:00:00Z' });
    assert.equal(answer.status, 200, answer.text);
  }
});
