import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { createStory, createStoryEntry, ensureDashboardSchema, type StoryRecord } from '../store/postgres/dashboardStore.js';
import { setFollowState } from '../store/postgres/followStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import type { TopicSummary } from '../services/topicSummaries.js';
import { EMBED_DIMS } from '../embed/embedClient.js';
import { openVectorStore } from '../embed/vectorStore.js';
import { scratchVectorPool } from '../testing/vectorTestDb.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

/** Cmd-K search (NEWS-387): GET /api/search?q= over stories, topics and outlets. */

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
  extras: { ownerUserId?: string | null; nowSummary?: string | null; hubId?: string } = {},
): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: extras.hubId ? 'branch' : 'hub',
    hubId: extras.hubId ?? null,
    title,
    status: 'developing',
    ownerUserId: extras.ownerUserId ?? null,
    nowSummary: extras.nowSummary ?? null,
  });
}

function entry(pool: Pool, storyId: string, occurredAt: string, outlets: string[] = []) {
  return createStoryEntry(pool, TEST_WRITER, {
    storyId,
    occurredAt,
    precision: 'time',
    headline: 'Headline',
    label: 'reported',
    sources: outlets.map((label) => ({ url: `https://example.com/${encodeURIComponent(label)}`, label })),
  });
}

function topic(topicId: string, name: string, shown: number, keywords: string[] = []): TopicSummary {
  return { topicId, name, level: 'core', shown, filteredOut: 0, lastNewAt: null, keywords };
}

const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

test('GET /api/search: 401 signed out (NEWS-387)', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  assert.equal((await getJson(base, '/api/search?q=iran')).status, 401);
});

test('GET /api/search: 400 for a missing, blank or over-100-character q (NEWS-387)', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool), readTopicSummaries: async () => [] });
  const cookie = await login(base, { password: 'pw' });
  assert.equal((await getJson(base, '/api/search', cookie)).status, 400);
  assert.equal((await getJson(base, '/api/search?q=', cookie)).status, 400);
  assert.equal((await getJson(base, '/api/search?q=%20%20', cookie)).status, 400);
  assert.equal((await getJson(base, `/api/search?q=${'a'.repeat(101)}`, cookie)).status, 400);
  assert.equal((await getJson(base, `/api/search?q=${'a'.repeat(100)}`, cookie)).status, 200);
  assert.equal((await getJson(base, '/api/search?q=a&q=b', cookie)).status, 400);
});

test('GET /api/search: 503 with no database (NEWS-387)', async (t) => {
  const base = await serve(t, { readTopicSummaries: async () => [] });
  const cookie = await login(base, { password: 'pw' });
  const { status, body } = await getJson(base, '/api/search?q=iran', cookie);
  assert.equal(status, 503);
  assert.equal(body.ok, false);
});

test('GET /api/search: stories by title or NOW line, with the dashboard private, hidden and removed rules (NEWS-387)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const war = await story(pool, 'Iran-US-Israel war and hostilities', { nowSummary: 'Talks stall.' });
  await entry(pool, war.id, hoursAgo(13));
  const talks = await story(pool, 'Qatar talks', { nowSummary: 'Mediators meet on the IRAN ceasefire.' });
  await entry(pool, talks.id, hoursAgo(2));
  const branch = await story(pool, 'US strike decision on Iran', { hubId: war.id });
  await entry(pool, branch.id, hoursAgo(24));
  await story(pool, 'Unrelated election');
  const hidden = await story(pool, 'Iran hidden by the reader');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hidden.id }, 'hide');
  const removed = await story(pool, 'Iran removed');
  await softRemove(pool, TEST_WRITER, 'story', removed.id, 'wrong story', new Date());
  await story(pool, 'Iran private notes', { ownerUserId: owner.id });

  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
    readTopicSummaries: async () => [],
  });
  const titles = (body: any) => body.stories.map((row: { title: string }) => row.title);

  const asReader = await getJson(base, '/api/search?q=iran', await login(base, { email: reader.email, password: 'secret' }));
  assert.equal(asReader.status, 200);
  assert.equal(asReader.body.ok, true);
  assert.equal(asReader.body.q, 'iran');
  // Newest entry first; a NOW-line match counts.
  assert.deepEqual(titles(asReader.body), ['Qatar talks', 'Iran-US-Israel war and hostilities', 'US strike decision on Iran']);
  const row = asReader.body.stories[1];
  assert.deepEqual(Object.keys(row).sort(), [
    'hubTitle',
    'id',
    'latestEntryAt',
    'latestEntryPrecision',
    'newCount',
    'role',
    'status',
    'title',
  ]);
  assert.equal(row.id, war.id);
  assert.equal(row.status, 'developing');
  assert.equal(row.latestEntryPrecision, 'time');
  assert.equal(asReader.body.stories[2].hubTitle, 'Iran-US-Israel war and hostilities');

  const asOwner = await getJson(base, '/api/search?q=iran', await login(base, { email: owner.email, password: 'secret' }));
  assert.ok(titles(asOwner.body).includes('Iran private notes'));
  assert.ok(titles(asOwner.body).includes('Iran hidden by the reader'));
  assert.ok(!titles(asOwner.body).includes('Iran removed'));

  const asAdmin = await getJson(base, '/api/search?q=iran', await login(base, { email: admin.email, password: 'secret' }));
  assert.ok(titles(asAdmin.body).includes('Iran private notes'));
  assert.ok(!titles(asAdmin.body).includes('Iran removed'));

  const bare = await getJson(base, '/api/search?q=iran', await login(base, { password: 'pw' }));
  assert.ok(!titles(bare.body).includes('Iran private notes'));
});

test('GET /api/search: at most 5 per group (NEWS-387)', async (t) => {
  const pool = await scratch(t);
  for (let i = 0; i < 7; i += 1) {
    const s = await story(pool, `Gaza story ${i}`);
    await entry(pool, s.id, hoursAgo(i + 1), [`Gaza Outlet ${i}`]);
  }
  const base = await serve(t, {
    ingest: ingest(pool),
    readTopicSummaries: async () => Array.from({ length: 7 }, (_, i) => topic(`t${i}`, `Gaza topic ${i}`, i)),
  });
  const { body } = await getJson(base, '/api/search?q=gaza', await login(base, { password: 'pw' }));
  assert.equal(body.stories.length, 5);
  assert.equal(body.topics.length, 5);
  assert.equal(body.sources.length, 5);
  assert.equal(body.stories[0].title, 'Gaza story 0');
});

test('GET /api/search: topics by name or keyword, hidden left out, followed first (NEWS-387)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  await setFollowState(pool, reader.id, { kind: 'topic', topicId: 'hormuz' }, 'hide');
  await setFollowState(pool, reader.id, { kind: 'topic', topicId: 'israel' }, 'follow');
  let reads = 0;
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    readTopicSummaries: async () => {
      reads += 1;
      return [
        topic('iran', 'Iran war', 9, ['irgc', 'centcom']),
        topic('hormuz', 'Strait of Hormuz', 3, ['iran shipping']),
        topic('israel', 'Israel politics', 6, ['iran', 'knesset']),
        topic('us', 'US elections', 4, ['recount']),
      ];
    },
  });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const { status, body } = await getJson(base, '/api/search?q=Iran', cookie);
  assert.equal(status, 200);
  assert.deepEqual(body.topics, [
    { topicId: 'israel', name: 'Israel politics', shown: 6 },
    { topicId: 'iran', name: 'Iran war', shown: 9 },
  ]);
  assert.deepEqual((await getJson(base, '/api/search?q=CENTCOM', cookie)).body.topics, [
    { topicId: 'iran', name: 'Iran war', shown: 9 },
  ]);
  // Typing does not recompose the Brief on every read.
  assert.equal(reads, 1);
  // The password-only session has no topic states: nothing is hidden.
  const bare = await getJson(base, '/api/search?q=hormuz', await login(base, { password: 'pw' }));
  assert.deepEqual(bare.body.topics, [{ topicId: 'hormuz', name: 'Strait of Hormuz', shown: 3 }]);
});

test('GET /api/search: outlets from the 30-day Sources read, by citations (NEWS-387)', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const a = await story(pool, 'Story A');
  await entry(pool, a.id, hoursAgo(5), ['Times of Israel', 'IRNA']);
  const b = await story(pool, 'Story B');
  await entry(pool, b.id, hoursAgo(6), ['Times of Israel']);
  const old = await story(pool, 'Old story');
  await entry(pool, old.id, hoursAgo(24 * 40), ['Israel Hayom']);
  const mine = await story(pool, 'Private', { ownerUserId: owner.id });
  await entry(pool, mine.id, hoursAgo(1), ['Israel Private Outlet']);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}), readTopicSummaries: async () => [] });
  const { body } = await getJson(base, '/api/search?q=israel', await login(base, { password: 'pw' }));
  assert.deepEqual(body.sources, [{ name: 'Times of Israel', citations: 2 }]);
  const irna = await getJson(base, '/api/search?q=irna', await login(base, { password: 'pw' }));
  assert.deepEqual(irna.body.sources, [{ name: 'IRNA', citations: 1 }]);
});

test('GET /api/search: a failed topic read leaves topics empty and still answers (NEWS-387)', async (t) => {
  const pool = await scratch(t);
  const s = await story(pool, 'Iran story');
  await entry(pool, s.id, hoursAgo(1));
  const base = await serve(t, {
    ingest: ingest(pool),
    readTopicSummaries: async () => {
      throw new Error('brief unreadable');
    },
  });
  const { status, body } = await getJson(base, '/api/search?q=iran', await login(base, { password: 'pw' }));
  assert.equal(status, 200);
  assert.deepEqual(body.topics, []);
  assert.equal(body.stories.length, 1);
});

test('GET /api/search: stories stay newest first; following does not reorder search (NEWS-405)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const older = await story(pool, 'Older ceasefire');
  await entry(pool, older.id, hoursAgo(5));
  const newer = await story(pool, 'Newer ceasefire');
  await entry(pool, newer.id, hoursAgo(1));
  await setFollowState(pool, reader.id, { kind: 'story', storyId: older.id }, 'follow');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}), readTopicSummaries: async () => [] });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const { status, body } = await getJson(base, '/api/search?q=ceasefire', cookie);
  assert.equal(status, 200);
  assert.deepEqual(body.stories.map((row: { title: string }) => row.title), ['Newer ceasefire', 'Older ceasefire']);
});

test('GET /api/search: updates by word, then by meaning, under the private rule (NEWS-533)', async (t) => {
  const { pool, drop } = await scratchVectorPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const reader = await user(pool, 'reader');
  const owner = await user(pool, 'owner');
  const shared = await story(pool, 'Rates');
  const mine = await story(pool, 'Notes', { ownerUserId: owner.id });
  const open = await entry(pool, shared.id, hoursAgo(2));
  const secret = await entry(pool, mine.id, hoursAgo(1));
  const store = await openVectorStore(pool);
  assert.ok(store);
  const vector = [1, ...Array<number>(EMBED_DIMS - 1).fill(0)];
  await store.save(await store.waiting(10, []), [vector, vector]);
  const asked: string[] = [];
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    readTopicSummaries: async () => [],
    queryVector: async (query) => {
      asked.push(query);
      return vector;
    },
  });
  const search = async (who: UserRecord, q: string) =>
    (await getJson(base, `/api/search?q=${q}`, await login(base, { email: who.email, password: 'secret' }))).body;
  const asReader = await search(reader, 'headline');
  assert.deepEqual(asReader.updates.map((row: { id: string }) => row.id), [open.id]);
  assert.equal(asReader.updates[0].storyId, shared.id);
  assert.deepEqual((await search(owner, 'headline')).updates.map((row: { id: string }) => row.id), [secret.id, open.id]);
  // No item holds "zebra": this one is found by its vector.
  assert.deepEqual((await search(reader, 'zebra')).updates.map((row: { id: string }) => row.id), [open.id]);
  assert.deepEqual(asked, ['headline', 'headline', 'zebra']);
});

test('GET /api/search: a failed update read leaves updates empty and still answers (NEWS-533)', async (t) => {
  const pool = await scratch(t);
  await story(pool, 'Iran story');
  await pool.query('ALTER TABLE cfp_roundup_items RENAME COLUMN title TO name');
  const lines: string[] = [];
  t.mock.method(console, 'error', (line: string) => lines.push(line));
  const base = await serve(t, { ingest: ingest(pool), readTopicSummaries: async () => [] });
  const { status, body } = await getJson(base, '/api/search?q=iran', await login(base, { password: 'pw' }));
  assert.equal(status, 200);
  assert.deepEqual(body.updates, []);
  assert.equal(body.stories.length, 1);
  assert.deepEqual(lines, ['Search update read failed (error, 42703)']);
});
