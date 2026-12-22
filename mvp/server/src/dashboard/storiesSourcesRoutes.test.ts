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
import { readDashboard, readStoryList } from '../store/postgres/dashboardRead.js';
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

  // The dashboard read gives the same category counts.
  const dash = await readDashboard(pool, { userId: reader.id, admin: false }, { morning: true });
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

async function source(
  pool: Pool,
  storyId: string,
  outlet: string,
  extras: { title?: string; url?: string; groupLabel?: string; note?: string } = {},
) {
  return createStorySource(pool, TEST_WRITER, { storyId, outlet, ...extras });
}

const DAY = 24 * 60 * 60 * 1000;
function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY).toISOString();
}

test('GET /api/sources: 401 signed out, 400 for an unknown range (NEWS-342)', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  assert.equal((await getJson(base, '/api/sources')).status, 401);
  const cookie = await login(base, { password: 'pw' });
  assert.equal((await getJson(base, '/api/sources?range=week', cookie)).status, 400);
});

test('GET /api/sources: counts, order, group, both ranges and the opened row (NEWS-342)', async (t) => {
  const pool = await scratch(t);
  const one = await story(pool, 'Election story');
  const two = await story(pool, 'War story');
  const toiOne = await source(pool, one.id, 'Times of Israel', {
    title: 'Speaker vote set',
    url: 'https://toi.example/speaker',
    groupLabel: 'Israeli outlets',
    note: 'Paywalled',
  });
  const toiTwo = await source(pool, two.id, 'Times of Israel', {
    title: 'Strike readiness',
    url: 'https://toi.example/strike',
    groupLabel: 'International',
  });
  // Times of Israel: three citations in two stories within 30 days, plus an old one.
  await entry(pool, one.id, daysAgo(40), [{ sourceId: toiOne.id }]);
  await entry(pool, one.id, daysAgo(3), [{ sourceId: toiOne.id }]);
  await entry(pool, one.id, daysAgo(2), [{ sourceId: toiOne.id }]);
  await entry(pool, two.id, daysAgo(1), [{ sourceId: toiTwo.id }, { url: 'https://reuters.example/a', label: 'Reuters' }]);
  // Reuters: one citation in 30 days, three more long ago.
  await entry(pool, two.id, daysAgo(50), [{ url: 'https://reuters.example/b', label: 'Reuters' }]);
  await entry(pool, two.id, daysAgo(60), [{ url: 'https://reuters.example/c', label: 'Reuters' }]);
  await entry(pool, two.id, daysAgo(70), [{ url: 'https://reuters.example/d', label: ' Reuters ' }]);

  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });

  const month = (await getJson(base, '/api/sources', cookie)).body;
  assert.equal(month.ok, true);
  assert.equal(month.range, '30d');
  assert.deepEqual(
    month.outlets.map((o: any) => [o.name, o.group, o.citations, o.stories]),
    [
      ['Times of Israel', 'International', 3, 2],
      ['Reuters', null, 1, 1],
    ],
  );
  const toi = month.outlets[0];
  assert.equal(Date.parse(toi.lastCitedAt) > Date.now() - 1.5 * DAY, true);
  // The opened row: one line per article in each story, newest first, with its note.
  assert.deepEqual(
    toi.articles.map((a: any) => [a.title, a.url, a.storyId, a.storyTitle, a.note]),
    [
      ['Strike readiness', 'https://toi.example/strike', two.id, 'War story', null],
      ['Speaker vote set', 'https://toi.example/speaker', one.id, 'Election story', 'Paywalled'],
    ],
  );

  const all = (await getJson(base, '/api/sources?range=all', cookie)).body;
  assert.equal(all.range, 'all');
  assert.deepEqual(
    all.outlets.map((o: any) => [o.name, o.citations, o.stories]),
    [
      ['Reuters', 4, 1],
      ['Times of Israel', 4, 2],
    ],
  );
  assert.equal(all.outlets[0].articles.length, 4);
});

test('GET /api/sources: leaves out removed items, hidden stories and other users\' private stories (NEWS-342)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const shared = await story(pool, 'Shared');
  await entry(pool, shared.id, daysAgo(1), [{ url: 'https://a.example/1', label: 'Outlet A' }]);
  const gone = await entry(pool, shared.id, daysAgo(2), [{ url: 'https://a.example/2', label: 'Outlet A' }]);
  await softRemove(pool, TEST_WRITER, 'entry', gone.id, 'wrong entry');
  const removedStory = await story(pool, 'Removed');
  await entry(pool, removedStory.id, daysAgo(1), [{ url: 'https://b.example/1', label: 'Outlet B' }]);
  await softRemove(pool, TEST_WRITER, 'story', removedStory.id, 'wrong story');
  const personal = await story(pool, 'Owner only', { ownerUserId: owner.id });
  await entry(pool, personal.id, daysAgo(1), [{ url: 'https://c.example/1', label: 'Outlet C' }]);
  const hiddenStory = await story(pool, 'Hidden by reader');
  await entry(pool, hiddenStory.id, daysAgo(1), [{ url: 'https://d.example/1', label: 'Outlet D' }]);
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hiddenStory.id }, 'hide');

  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });
  const names = async (email: string) =>
    (await getJson(base, '/api/sources', await login(base, { email, password: 'secret' }))).body.outlets
      .map((o: any) => `${o.name} ${o.citations}`)
      .sort();
  assert.deepEqual(await names(reader.email), ['Outlet A 1']);
  assert.deepEqual(await names(owner.email), ['Outlet A 1', 'Outlet C 1', 'Outlet D 1']);
  // The admin sees private stories, but removed items stay out for everyone.
  assert.deepEqual(await names(admin.email), ['Outlet A 1', 'Outlet C 1', 'Outlet D 1']);
});

test('GET /api/sources: a non-http link becomes no link, and a future-dated entry is not counted (NEWS-342)', async (t) => {
  const pool = await scratch(t);
  const one = await story(pool, 'Story');
  await entry(pool, one.id, daysAgo(1), [{ url: 'javascript:alert(1)', label: 'Odd outlet' }]);
  await entry(pool, one.id, new Date(Date.now() + 10 * 60 * 1000).toISOString(), [{ url: 'https://x.example/1', label: 'Future outlet' }]);
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  for (const range of ['30d', 'all']) {
    const body = (await getJson(base, `/api/sources?range=${range}`, cookie)).body;
    assert.deepEqual(body.outlets.map((o: any) => o.name), ['Odd outlet'], range);
    assert.equal(body.outlets[0].articles[0].url, null);
  }
});

test('GET /api/stories: followed stories come first, quiet ones included, each group newest first (NEWS-405)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const fresh = await story(pool, 'Fresh');
  await entry(pool, fresh.id, '2026-12-03T09:00:00.000Z');
  const mid = await story(pool, 'Mid');
  await entry(pool, mid.id, '2026-12-02T09:00:00.000Z');
  const old = await story(pool, 'Old');
  await entry(pool, old.id, '2026-12-01T09:00:00.000Z');
  // Old is read to its end, so it is quiet; following it still puts it first.
  await markRead(pool, reader.id, { kind: 'story', storyId: old.id }, '2026-12-01T09:00:00.000Z');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: old.id }, 'follow');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: mid.id }, 'follow');

  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const { body } = await getJson(base, '/api/stories', cookie);
  assert.deepEqual(
    body.stories.map((row: { title: string }) => row.title),
    ['Mid', 'Old', 'Fresh'],
  );
  // On Home, a followed quiet story stays in Quiet, which keeps plain recency.
  const read = await readStoryList(pool, { userId: reader.id, admin: false });
  assert.deepEqual(read.developing.map((row) => row.title), ['Mid', 'Fresh']);
  assert.deepEqual(read.quiet.map((row) => row.title), ['Old']);
});

test('closed stories (NEWS-404): gone from Home, on Stories only with ?closed=1, counted, still found by search, and the timeline says when', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const open = await story(pool, 'Open talks');
  await entry(pool, open.id, '2026-12-03T09:00:00.000Z');
  const closed = await createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title: 'Closed talks',
    status: 'closed',
    nowSummary: 'Talks ended without a text.',
  });
  await entry(pool, closed.id, '2026-12-02T09:00:00.000Z');
  const hiddenClosed = await createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title: 'Hidden closed talks',
    status: 'closed',
    nowSummary: 'Over.',
  });
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hiddenClosed.id }, 'hide');
  // The tracker lists a story only when the reader follows it (NEWS-449).
  await setFollowState(pool, reader.id, { kind: 'story', storyId: open.id }, 'follow');
  const talks = await createCategory(pool, { name: 'Talks', sort: 1 });
  await addStoryCategory(pool, TEST_WRITER, { storyId: open.id, categoryId: talks.id });
  await addStoryCategory(pool, TEST_WRITER, { storyId: closed.id, categoryId: talks.id });

  // Home: no closed story in Developing, Quiet or the trackers, and the chips don't count it.
  const home = await readDashboard(pool, { userId: reader.id, admin: false }, { morning: true });
  assert.deepEqual([...home.developing, ...home.quiet].map((row) => row.title), ['Open talks']);
  assert.deepEqual(home.trackers.stories.map((row) => row.title), ['Open talks']);
  assert.deepEqual(home.categories, [{ id: talks.id, name: 'Talks', count: 1 }]);

  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}), readTopicSummaries: async () => [] });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const plain = (await getJson(base, '/api/stories', cookie)).body;
  assert.deepEqual(plain.stories.map((row: { title: string }) => row.title), ['Open talks']);
  assert.equal(plain.closedCount, 1, 'the hidden closed story is not counted');
  assert.deepEqual(plain.categories, [{ id: talks.id, name: 'Talks', count: 1 }]);

  const withClosed = (await getJson(base, '/api/stories?closed=1', cookie)).body;
  assert.deepEqual(withClosed.stories.map((row: { title: string }) => row.title), ['Open talks', 'Closed talks']);
  const closedRow = withClosed.stories[1] as { status: string; closedAt: string; nowSummary: string };
  assert.equal(closedRow.status, 'closed');
  assert.match(closedRow.closedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(closedRow.nowSummary, 'Talks ended without a text.');
  assert.equal('closedAt' in (withClosed.stories[0] as object), false, 'an open row has no closedAt');
  assert.equal(withClosed.closedCount, 1);
  assert.deepEqual(withClosed.categories, [{ id: talks.id, name: 'Talks', count: 2 }]);
  assert.deepEqual(withClosed.hidden.map((row: { title: string }) => row.title), ['Hidden closed talks']);

  const search = (await getJson(base, '/api/search?q=talks', cookie)).body;
  assert.ok(search.stories.some((row: { title: string }) => row.title === 'Closed talks'), 'a closed story stays findable');

  const timeline = (await getJson(base, `/api/stories/${encodeURIComponent(closed.id)}/timeline`, cookie)).body;
  assert.equal(timeline.status, 'closed');
  assert.equal(timeline.closedAt, closedRow.closedAt);
  const openTimeline = (await getJson(base, `/api/stories/${encodeURIComponent(open.id)}/timeline`, cookie)).body;
  assert.equal('closedAt' in openTimeline, false);
});
