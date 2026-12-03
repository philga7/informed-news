import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { createStory, createStoryEntry, ensureDashboardSchema, type StoryRecord } from '../store/postgres/dashboardStore.js';
import { createStoryDate, createStoryLink } from '../store/postgres/storyDetailStore.js';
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

async function get(
  base: string,
  path: string,
  cookie = '',
): Promise<{ status: number; body: unknown; text: string }> {
  const resp = await fetch(`${base}${path}`, { headers: cookie ? { cookie } : {} });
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

const getRail = (base: string, storyId: string, cookie = '') =>
  get(base, `/api/stories/${encodeURIComponent(storyId)}/rail`, cookie);
const getTimeline = (base: string, storyId: string, cookie = '') =>
  get(base, `/api/stories/${encodeURIComponent(storyId)}/timeline`, cookie);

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

function hub(pool: Pool, title: string, extras: { ownerUserId?: string | null } = {}): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title,
    status: 'developing',
    ownerUserId: extras.ownerUserId ?? null,
  });
}

test('signed out: rail read is 401', async (t) => {
  const base = await serve(t, {});
  const { status } = await getRail(base, 'any-id');
  assert.equal(status, 401);
});

test('no pool, or ready() rejects: rail is 503 and does not query', async (t) => {
  const missing = await serve(t, {});
  const missingCookie = await login(missing, { password: 'pw' });
  const missingGet = await getRail(missing, 'any-id', missingCookie);
  assert.equal(missingGet.status, 503);
  assert.deepEqual(missingGet.body, { ok: false, error: 'data unavailable' });

  const closed = await serve(t, { ingest: ingest(null) });
  const closedCookie = await login(closed, { password: 'pw' });
  const nullPool = await getRail(closed, 'any-id', closedCookie);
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
  const refused = await getRail(notReady, 'any-id', cookie);
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.body, { ok: false, error: 'data unavailable' });
  assert.equal(refused.text.includes('schema-broke-secret'), false);
  assert.equal(queried, false, 'ready() runs before the query');
});

test('a failed query is 503 with no detail', async (t) => {
  const failing = {
    query() {
      return Promise.reject(new Error('relation "stories" secret-detail'));
    },
  } as unknown as Pool;
  const base = await serve(t, { ingest: ingest(failing) });
  const cookie = await login(base, { password: 'pw' });
  const refused = await getRail(base, 'any-id', cookie);
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.body, { ok: false, error: 'data unavailable' });
  assert.equal(refused.text.includes('secret-detail'), false);
});

test("unknown id and another user's private story are 404", async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const reader = await user(pool, 'reader');
  const personal = await hub(pool, 'Private', { ownerUserId: owner.id });
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const missing = await getRail(base, randomUUID(), cookie);
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { ok: false, error: 'Story not found' });

  const denied = await getRail(base, personal.id, cookie);
  assert.equal(denied.status, 404);
  assert.deepEqual(denied.body, { ok: false, error: 'Story not found' });
});

test('owner and admin get the rail; it has no timeline fields', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const personal = await hub(pool, 'Owned', { ownerUserId: owner.id });
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email.toUpperCase(),
  });

  for (const who of [owner, admin]) {
    const cookie = await login(base, { email: who.email, password: 'secret' });
    const { status, body } = await getRail(base, personal.id, cookie);
    assert.equal(status, 200);
    const parsed = body as Record<string, unknown>;
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.seats, []);
    assert.deepEqual(parsed.dates, []);
    assert.deepEqual(parsed.sources, { groups: [], note: null });
    assert.deepEqual(parsed.related, []);
    assert.equal('entries' in parsed, false);
    assert.equal('readUpTo' in parsed, false);
  }
});

test('rail carries dates and related; timeline on the same story still has entries and no seats', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Both');
  const target = await hub(pool, 'Target');
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2999-01-01', label: 'Far away' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: story.id, toStoryId: target.id, note: 'why' });
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Latest',
    label: 'reported',
    sources: [],
  });
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });

  const railGet = await getRail(base, story.id, cookie);
  assert.equal(railGet.status, 200);
  const railBody = railGet.body as Record<string, unknown>;
  assert.deepEqual(railBody.dates, [{ startsOn: '2999-01-01', endsOn: null, label: 'Far away' }]);
  assert.deepEqual(railBody.related, [{ id: target.id, title: 'Target', note: 'why' }]);

  const timelineGet = await getTimeline(base, story.id, cookie);
  assert.equal(timelineGet.status, 200);
  const timelineBody = timelineGet.body as Record<string, unknown>;
  assert.equal(Array.isArray(timelineBody.entries), true);
  assert.equal('seats' in timelineBody, false);
});

test('GET rail does not insert read marker rows', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Read only');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const before = await markerRowCount(pool);

  const { status } = await getRail(base, story.id, cookie);
  assert.equal(status, 200);
  assert.equal(await markerRowCount(pool), before);
});
