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
import { markRead } from '../store/postgres/readMarkerStore.js';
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

async function getTimeline(
  base: string,
  storyId: string,
  cookie = '',
): Promise<{ status: number; body: unknown; text: string }> {
  const resp = await fetch(`${base}/api/stories/${encodeURIComponent(storyId)}/timeline`, {
    headers: cookie ? { cookie } : {},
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

test('signed out: timeline read is 401', async (t) => {
  const base = await serve(t, {});
  const { status } = await getTimeline(base, 'any-id');
  assert.equal(status, 401);
});

test('no pool, or ready() rejects: timeline is 503 and does not query', async (t) => {
  const missing = await serve(t, {});
  const missingCookie = await login(missing, { password: 'pw' });
  const missingGet = await getTimeline(missing, 'any-id', missingCookie);
  assert.equal(missingGet.status, 503);
  assert.deepEqual(missingGet.body, { ok: false, error: 'data unavailable' });

  const closed = await serve(t, { ingest: ingest(null) });
  const closedCookie = await login(closed, { password: 'pw' });
  const nullPool = await getTimeline(closed, 'any-id', closedCookie);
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
  const refused = await getTimeline(notReady, 'any-id', cookie);
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.body, { ok: false, error: 'data unavailable' });
  assert.equal(JSON.stringify(refused.body).includes('schema-broke-secret'), false);
  assert.equal(queried, false, 'ready() runs before the query');
});

test('signed in, no user id: shared timeline, private 404, no marker writes', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const shared = await hub(pool, 'Shared');
  const personal = await hub(pool, 'Private', { ownerUserId: owner.id });
  await setFollowState(pool, (await user(pool, 'ghost')).id, { kind: 'story', storyId: shared.id }, 'follow');
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const markersBefore = await markerRowCount(pool);

  const sharedGet = await getTimeline(base, shared.id, cookie);
  assert.equal(sharedGet.status, 200);
  const sharedBody = sharedGet.body as Record<string, unknown>;
  assert.equal(sharedBody.ok, true);
  assert.equal(sharedBody.hasAccount, false);
  assert.equal(sharedBody.followState, null);
  assert.equal(sharedBody.readUpTo, null);
  assert.equal(sharedBody.lastOpenedAt, null);
  assert.equal(await markerRowCount(pool), markersBefore);

  const privateGet = await getTimeline(base, personal.id, cookie);
  assert.equal(privateGet.status, 404);
  assert.deepEqual(privateGet.body, { ok: false, error: 'Story not found' });
  assert.equal(await markerRowCount(pool), markersBefore);
});

test('account sees shared story with entries; private and missing ids are 404', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const reader = await user(pool, 'reader');
  const shared = await hub(pool, 'With entries');
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: shared.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Latest',
    label: 'reported',
    sources: [],
  });
  const personal = await hub(pool, 'Other private', { ownerUserId: owner.id });
  await setFollowState(pool, reader.id, { kind: 'story', storyId: shared.id }, 'follow');
  const when = '2026-11-19T10:00:00.000Z';
  await markRead(pool, reader.id, { kind: 'story', storyId: shared.id }, when);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const ok = await getTimeline(base, shared.id, cookie);
  assert.equal(ok.status, 200);
  const body = ok.body as Record<string, unknown>;
  assert.equal(body.ok, true);
  assert.equal(body.id, shared.id);
  assert.equal(body.hasAccount, true);
  assert.equal(body.followState, 'follow');
  assert.equal(body.readUpTo, when);
  const entries = body.entries as { headline: string }[];
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.headline, 'Latest');

  const denied = await getTimeline(base, personal.id, cookie);
  assert.equal(denied.status, 404);
  assert.deepEqual(denied.body, { ok: false, error: 'Story not found' });

  const missing = await getTimeline(base, randomUUID(), cookie);
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { ok: false, error: 'Story not found' });
});

test('timeline returns unchangedNote and earlierSummary, null when unset; private stays 404', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const noted = await createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title: 'Noted',
    status: 'developing',
    unchangedNote: 'No new filings.',
    earlierSummary: 'count, certification fight',
  });
  const bare = await hub(pool, 'Unnoted');
  const personal = await createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title: 'Private noted',
    status: 'developing',
    ownerUserId: owner.id,
    unchangedNote: 'secret note',
    earlierSummary: 'secret summary',
  });
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });

  const withNotes = await getTimeline(base, noted.id, cookie);
  assert.equal(withNotes.status, 200);
  const notedBody = withNotes.body as Record<string, unknown>;
  assert.equal(notedBody.unchangedNote, 'No new filings.');
  assert.equal(notedBody.earlierSummary, 'count, certification fight');

  const without = await getTimeline(base, bare.id, cookie);
  assert.equal(without.status, 200);
  const bareBody = without.body as Record<string, unknown>;
  assert.equal(bareBody.unchangedNote, null);
  assert.equal(bareBody.earlierSummary, null);

  const denied = await getTimeline(base, personal.id, cookie);
  assert.equal(denied.status, 404);
  assert.deepEqual(denied.body, { ok: false, error: 'Story not found' });
  assert.equal(denied.text.includes('secret'), false);
});

test('admin account sees another user private story', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const personal = await hub(pool, 'Admin view', { ownerUserId: owner.id });
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email.toUpperCase(),
  });
  const adminCookie = await login(base, { email: admin.email, password: 'secret' });

  const { status, body } = await getTimeline(base, personal.id, adminCookie);
  assert.equal(status, 200);
  const parsed = body as Record<string, unknown>;
  assert.equal(parsed.ok, true);
  assert.equal(parsed.id, personal.id);
  assert.equal(parsed.private, true);
});

test('GET timeline does not insert read marker rows', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Read only');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const before = await markerRowCount(pool);

  const { status } = await getTimeline(base, story.id, cookie);
  assert.equal(status, 200);
  assert.equal(await markerRowCount(pool), before);
});