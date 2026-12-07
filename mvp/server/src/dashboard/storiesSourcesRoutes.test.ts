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
import { readDashboard } from '../store/postgres/dashboardRead.js';
import { setFollowState } from '../store/postgres/followStore.js';
import { markRead } from '../store/postgres/readMarkerStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import { addStoryCategory, createCategory, createStorySource } from '../store/postgres/storyDetailStore.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

/** The Stories page (NEWS-341) and Sources page (NEWS-342) reads. */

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

function ingest(pool: Pool): IngestConfig {
  return { pool, ready: async () => undefined };
}

async function login(base: string, body: { password: string; email?: string }): Promise<string> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(resp.status, 200, await resp.text());
  return resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; ');
}

async function getJson(base: string, path: string, cookie = ''): Promise<{ status: number; body: any }> {
  const res = await fetch(`${base}${path}`, { headers: cookie ? { cookie } : {} });
  return { status: res.status, body: await res.json() };
}

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, { email: `${name}-${randomUUID()}@example.com`, displayName: name, passwordHash });
}

function story(
  pool: Pool,
  title: string,
  extras: { ownerUserId?: string | null; status?: StoryRecord['status']; hubId?: string } = {},
): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: extras.hubId ? 'branch' : 'hub',
    hubId: extras.hubId ?? null,
    title,
    status: extras.status ?? 'developing',
    ownerUserId: extras.ownerUserId ?? null,
    nowSummary: null,
  });
}

function entry(
  pool: Pool,
  storyId: string,
  occurredAt: string,
  sources: Array<{ url?: string | null; label?: string | null; sourceId?: string | null }> = [],
) {
  return createStoryEntry(pool, TEST_WRITER, {
    storyId,
    occurredAt,
    precision: 'time',
    headline: 'Headline',
    label: 'reported',
    sources,
  });
}

test('GET /api/stories: 401 signed out', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  assert.equal((await getJson(base, '/api/stories')).status, 401);
});

test('GET /api/stories: every visible story in one list, newest entry first, quiet and branches included (NEWS-341)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const old = await story(pool, 'Old hub', { status: 'stalled' });
  await entry(pool, old.id, '2026-12-01T09:00:00.000Z');
  const fresh = await story(pool, 'Fresh hub', { status: 'active' });
  await entry(pool, fresh.id, '2026-12-03T09:00:00.000Z');
  const branch = await story(pool, 'A branch', { hubId: fresh.id });
  await entry(pool, branch.id, '2026-12-02T09:00:00.000Z');
  const empty = await story(pool, 'No entries yet', { status: 'waiting' });
  // The reader has read the old hub to its end: it is quiet on the dashboard, but still listed here.
  await markRead(pool, reader.id, { kind: 'story', storyId: old.id }, '2026-12-01T09:00:00.000Z');
  const elections = await createCategory(pool, { name: 'Elections', sort: 1 });
  const economy = await createCategory(pool, { name: 'Economy', sort: 2 });
  await addStoryCategory(pool, TEST_WRITER, { storyId: fresh.id, categoryId: elections.id });
  await addStoryCategory(pool, TEST_WRITER, { storyId: old.id, categoryId: elections.id });

  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const { status, body } = await getJson(base, '/api/stories', cookie);
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.deepEqual(
    body.stories.map((row: { title: string }) => row.title),
    ['Fresh hub', 'A branch', 'Old hub', 'No entries yet'],
  );
  const byTitle = new Map(body.stories.map((row: { title: string }) => [row.title, row]));
  const branchRow = byTitle.get('A branch') as { role: string; hubTitle: string; hubId: string; status: string };
  assert.equal(branchRow.role, 'branch');
  assert.equal(branchRow.hubTitle, 'Fresh hub');
  assert.equal(branchRow.hubId, fresh.id);
  assert.equal(branchRow.status, 'developing');
  const oldRow = byTitle.get('Old hub') as { newCount: number; readUpTo: string | null };
  assert.equal(oldRow.newCount, 0);
  assert.equal(oldRow.readUpTo, '2026-12-01T09:00:00.000Z');
  assert.equal((byTitle.get('No entries yet') as { status: string }).status, 'waiting');
  assert.deepEqual(body.categories, [
    { id: elections.id, name: 'Elections', count: 2 },
    { id: economy.id, name: 'Economy', count: 0 },
  ]);
  assert.deepEqual(body.hidden, []);
  assert.equal(empty.id.length > 0, true);

  // The dashboard's chips count the same stories.
  const dash = await readDashboard(pool, { userId: reader.id, admin: false });
  assert.deepEqual(dash.categories, body.categories);
});

test('GET /api/stories: hidden, removed and private stories follow the dashboard rules (NEWS-341)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const shared = await story(pool, 'Shared');
  await entry(pool, shared.id, '2026-12-03T09:00:00.000Z');
  const hiddenOne = await story(pool, 'Hidden by reader');
  await entry(pool, hiddenOne.id, '2026-12-02T09:00:00.000Z');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hiddenOne.id }, 'hide');
  const followed = await story(pool, 'Followed');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: followed.id }, 'follow');
  const removed = await story(pool, 'Removed');
  await softRemove(pool, TEST_WRITER, 'story', removed.id, 'wrong story', new Date('2026-12-04T09:00:00.000Z'));
  const personal = await story(pool, 'Owner only', { ownerUserId: owner.id });

  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });
  const titles = (body: any) => body.stories.map((row: { title: string }) => row.title).sort();

  const asReader = (await getJson(base, '/api/stories', await login(base, { email: reader.email, password: 'secret' }))).body;
  assert.deepEqual(titles(asReader), ['Followed', 'Shared']);
  assert.deepEqual(asReader.hidden, [{ id: hiddenOne.id, title: 'Hidden by reader' }]);
  const followedRow = asReader.stories.find((row: { title: string }) => row.title === 'Followed');
  assert.equal(followedRow.followState, 'follow');

  const asOwner = (await getJson(base, '/api/stories', await login(base, { email: owner.email, password: 'secret' }))).body;
  assert.deepEqual(titles(asOwner), ['Followed', 'Hidden by reader', 'Owner only', 'Shared']);
  assert.equal(asOwner.stories.find((row: { id: string }) => row.id === personal.id).private, true);

  const asAdmin = (await getJson(base, '/api/stories', await login(base, { email: admin.email, password: 'secret' }))).body;
  assert.deepEqual(titles(asAdmin), ['Followed', 'Hidden by reader', 'Owner only', 'Removed', 'Shared']);
  assert.ok(asAdmin.stories.find((row: { id: string }) => row.id === removed.id).removed);

  // A session with no account sees the shared stories only.
  const bare = (await getJson(base, '/api/stories', await login(base, { password: 'pw' }))).body;
  assert.deepEqual(titles(bare), ['Followed', 'Hidden by reader', 'Shared']);
});
