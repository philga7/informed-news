import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_TOKEN, testPool } from '../testing/dashboardTestDb.js';

/** The public featured-story read and the admin's feature routes (NEWS-486). */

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

function ingest(pool: Pool): IngestConfig {
  return { pool, ready: async () => undefined };
}

async function login(base: string, body: { password: string; email?: string }): Promise<string> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  await resp.text();
  assert.equal(resp.status, 200);
  return resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; ');
}

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, { email: `${name}-${randomUUID()}@example.com`, displayName: name, passwordHash });
}

type Sent = { status: number; body: any; text: string; headers: Headers };

async function send(base: string, method: string, path: string, cookie = '', json?: unknown, extra: Record<string, string> = {}): Promise<Sent> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extra },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text, headers: res.headers };
}

/** A signed-out read of the public route, from one client IP (the test peer is a trusted proxy). */
function publicRead(base: string, ip = '203.0.113.7'): Promise<Sent> {
  return send(base, 'GET', '/api/public/featured', '', undefined, { 'x-forwarded-for': ip });
}

type World = {
  pool: Pool;
  base: string;
  adminCookie: string;
  readerCookie: string;
  admin: UserRecord;
  reader: UserRecord;
  clock: { at: number };
  agentPost: (item: object) => Promise<Sent>;
};

async function world(t: TestContext): Promise<World> {
  const pool = await scratch(t);
  const admin = await user(pool, 'admin');
  const reader = await user(pool, 'Riley');
  const clock = { at: Date.parse('2026-12-20T12:00:00Z') };
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, { OPERATOR_EMAIL: admin.email }),
    operatorEmail: admin.email,
    publicFeaturedClock: () => clock.at,
  });
  const agentPost = async (item: object): Promise<Sent> => {
    const res = await fetch(`${base}/api/ingest`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify(item),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text, headers: res.headers };
  };
  return {
    pool,
    base,
    admin,
    reader,
    clock,
    agentPost,
    adminCookie: await login(base, { email: admin.email, password: 'secret' }),
    readerCookie: await login(base, { email: reader.email, password: 'secret' }),
  };
}

const hub = (id: string, over: object = {}) => ({
  kind: 'story',
  id,
  role: 'hub',
  title: `Story ${id}`,
  status: 'developing',
  nowSummary: `NOW for ${id}.`,
  nowUpdatedAt: '2026-12-18T12:00:00Z',
  cadence: 'twice daily',
  sourcesNote: 'internal note, not public',
  threadUrl: 'https://example.com/thread',
  unchangedNote: 'not public',
  earlierSummary: 'not public',
  ...over,
});

const entry = (id: string, storyId: string, label: string, occurredAt: string, over: object = {}) => ({
  kind: 'entry',
  id,
  storyId,
  precision: 'time',
  occurredAt,
  headline: `Headline ${id}`,
  label,
  body: 'a body that is not public',
  changes: ['a change that is not public'],
  sources: [{ url: `https://outlet.example/${id}`, label: `Outlet ${id}` }],
  tags: [{ slug: 'secret-tag', name: 'Not public' }],
  ...over,
});

async function feature(w: World, id: string): Promise<Sent> {
  return send(w.base, 'POST', `/api/admin/stories/${encodeURIComponent(id)}/feature`, w.adminCookie, {});
}

async function posted(w: World, items: object[]): Promise<void> {
  for (const item of items) {
    const res = await w.agentPost(item);
    assert.ok(res.status === 200 || res.status === 201, res.text);
  }
}

test('with no story featured, a signed-out read is 204 with no body and no cookie', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1')]);
  const res = await publicRead(w.base);
  assert.equal(res.status, 204);
  assert.equal(res.text, '');
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('the featured story answers signed out with only the listed fields: green and amber entries, outlet and URL', async (t) => {
  const w = await world(t);
  await posted(w, [
    hub('s1'),
    entry('e1', 's1', 'official', '2026-12-10T09:00:00Z'),
    entry('e2', 's1', 'reported', '2026-12-17T09:00:00Z'),
    entry('e3', 's1', 'single_outlet', '2026-12-16T09:00:00Z'),
    entry('e4', 's1', 'on_record', '2026-12-15T09:00:00Z'),
    entry('e5', 's1', 'working', '2026-12-11T09:00:00Z', { precision: 'day', occurredAt: '2026-12-11' }),
  ]);
  const set = await feature(w, 's1');
  assert.equal(set.status, 200, set.text);
  assert.equal(set.body.story.featured, true);

  const res = await publicRead(w.base);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.headers.get('set-cookie'), null, 'no session is made for a public read');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(res.body, {
    id: 's1',
    title: 'Story s1',
    status: 'developing',
    cadence: 'twice daily',
    entryCount: 5,
    firstEntryAt: '2026-12-10T09:00:00.000Z',
    firstEntryPrecision: 'time',
    nowSummary: 'NOW for s1.',
    latestEntryAt: '2026-12-17T09:00:00.000Z',
    latestEntryPrecision: 'time',
    entries: [
      {
        headline: 'Headline e4',
        label: 'on_record',
        occurredAt: '2026-12-15T09:00:00.000Z',
        precision: 'time',
        sources: [{ outlet: 'Outlet e4', url: 'https://outlet.example/e4' }],
      },
      {
        headline: 'Headline e3',
        label: 'single_outlet',
        occurredAt: '2026-12-16T09:00:00.000Z',
        precision: 'time',
        sources: [{ outlet: 'Outlet e3', url: 'https://outlet.example/e3' }],
      },
    ],
  });
  assert.doesNotMatch(res.text, /not public|secret|thread|e1|e2|e5/);
});

test('the route needs no session, and a signed-in read gets the same answer', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1'), entry('e1', 's1', 'official', '2026-12-10T09:00:00Z')]);
  assert.equal((await feature(w, 's1')).status, 200);
  const out = await publicRead(w.base);
  const reader = await send(w.base, 'GET', '/api/public/featured', w.readerCookie, undefined, { 'x-forwarded-for': '203.0.113.8' });
  assert.equal(out.status, 200, out.text);
  assert.deepEqual(reader.body, out.body);
  // Nothing else under /api is open signed out.
  for (const path of ['/api/public', '/api/public/featured/x', '/api/public/stories', '/api/dashboard', '/api/stories/s1']) {
    assert.equal((await send(w.base, 'GET', path)).status, 401, path);
  }
  assert.equal((await send(w.base, 'POST', '/api/public/featured', '', {})).status, 401);
});

test('only one story is featured at a time: featuring another clears the first', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1'), hub('s2')]);
  assert.equal((await feature(w, 's1')).status, 200);
  assert.equal((await publicRead(w.base)).body.id, 's1');
  const second = await feature(w, 's2');
  assert.equal(second.status, 200, second.text);
  const list = await send(w.base, 'GET', '/api/admin/stories', w.adminCookie);
  const flags = Object.fromEntries(list.body.stories.map((s: any) => [s.id, s.featured]));
  assert.deepEqual(flags, { s1: false, s2: true });
  const rows = await w.pool.query(`SELECT id FROM stories WHERE featured_at IS NOT NULL`);
  assert.deepEqual(rows.rows, [{ id: 's2' }]);
  assert.equal((await publicRead(w.base)).body.id, 's2', 'the cache was cleared by the change');

  assert.equal((await feature(w, 's2')).status, 200, 'featuring it again is fine');
  const off = await send(w.base, 'POST', '/api/admin/stories/s1/unfeature', w.adminCookie, {});
  assert.equal(off.status, 200, off.text);
  assert.equal((await publicRead(w.base)).body.id, 's2', 'unfeaturing another story leaves the featured one');
  const clear = await send(w.base, 'POST', '/api/admin/stories/s2/unfeature', w.adminCookie, {});
  assert.deepEqual([clear.status, clear.body.story.featured], [200, false]);
  assert.equal((await publicRead(w.base)).status, 204);
});

test('a private, removed or closed-and-removed story is never returned; a closed one is', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1'), hub('s2'), hub('s3')]);
  await w.pool.query(`UPDATE stories SET owner_user_id = $1 WHERE id = 's2'`, [w.reader.id]);

  const priv = await feature(w, 's2');
  assert.deepEqual([priv.status, priv.body], [409, { ok: false, error: 'a private story cannot be featured' }]);
  assert.equal((await feature(w, 'nope')).status, 404);
  assert.equal((await publicRead(w.base)).status, 204);

  // Featured, then made private by the admin: 204.
  assert.equal((await feature(w, 's1')).status, 200);
  assert.equal((await publicRead(w.base)).status, 200);
  const made = await send(w.base, 'POST', '/api/admin/stories/s1/visibility', w.adminCookie, {
    visibility: 'private',
    ownerUserId: w.reader.id,
  });
  assert.equal(made.status, 200, made.text);
  assert.equal((await publicRead(w.base)).status, 204);

  // Featured, then made private by an agent's re-post: 204 (the ingest write clears the cache).
  assert.equal((await feature(w, 's3')).status, 200);
  assert.equal((await publicRead(w.base)).status, 200);
  await posted(w, [hub('s3', { ownerUserId: w.reader.id })]);
  assert.equal((await publicRead(w.base)).status, 204);
  await posted(w, [hub('s3')]);
  // Shared again, it does not come back on its own (NEWS-493): the admin features it again.
  assert.equal((await publicRead(w.base)).status, 204);
  assert.equal((await feature(w, 's3')).status, 200);

  // Closed is still shown.
  assert.equal((await send(w.base, 'POST', '/api/admin/stories/s3/close', w.adminCookie, {})).status, 200);
  const closed = await publicRead(w.base);
  assert.deepEqual([closed.status, closed.body.status], [200, 'closed']);

  // Closed and removed (by the agent that made it): 204.
  const removed = await fetch(`${w.base}/api/ingest/story/s3/remove`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reason: 'duplicate' }),
  });
  assert.equal(removed.status, 200, await removed.text());
  assert.equal((await publicRead(w.base)).status, 204);
  const again = await feature(w, 's3');
  assert.deepEqual([again.status, again.body], [409, { ok: false, error: 'the story was removed' }]);

  // A removed story the admin had featured stays out even after the cache runs out.
  w.clock.at += 10 * 60 * 1000;
  assert.equal((await publicRead(w.base)).status, 204);
  // Even with the flag set by hand on a private or removed story.
  await w.pool.query(`UPDATE stories SET featured_at = NULL`);
  await w.pool.query(`UPDATE stories SET featured_at = now() WHERE id = 's2'`);
  w.clock.at += 10 * 60 * 1000;
  assert.equal((await publicRead(w.base)).status, 204);
});

test('the admin feature routes reject everyone but the admin, and a password-only session changes nothing', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1')]);
  for (const action of ['feature', 'unfeature']) {
    const path = `/api/admin/stories/s1/${action}`;
    const reader = await send(w.base, 'POST', path, w.readerCookie, {});
    assert.deepEqual([reader.status, reader.body], [404, { ok: false, error: 'not found' }], action);
    assert.equal((await send(w.base, 'POST', path, '', {})).status, 401, action);
    const passwordOnly = await login(w.base, { password: 'pw' });
    assert.equal((await send(w.base, 'POST', path, passwordOnly, {})).status, 403, action);
    const extra = await send(w.base, 'POST', path, w.adminCookie, { id: 's2' });
    assert.equal(extra.status, 400, `${action} with an unknown field`);
  }
  const rows = await w.pool.query(`SELECT id FROM stories WHERE featured_at IS NOT NULL`);
  assert.deepEqual(rows.rows, []);
});

test('entry choice: falls back to the two newest when one kind is missing, and skips corrected and removed entries', async (t) => {
  const w = await world(t);
  await posted(w, [
    hub('s1'),
    entry('g1', 's1', 'official_ruling', '2026-12-01T09:00:00Z'),
    entry('g2', 's1', 'official', '2026-12-05T09:00:00Z'),
    entry('r1', 's1', 'reported', '2026-12-06T09:00:00Z'),
    entry('g3', 's1', 'on_record', '2026-12-07T09:00:00Z'),
  ]);
  assert.equal((await feature(w, 's1')).status, 200);
  const noAmber = await publicRead(w.base);
  assert.deepEqual(
    noAmber.body.entries.map((e: any) => e.headline),
    ['Headline g3', 'Headline r1'],
    'no amber entry: the two newest, newest first',
  );

  // Amber entries arrive: the newest is corrected, the next is removed, the third stands.
  await posted(w, [
    entry('a1', 's1', 'claim_no_evidence_shown', '2026-12-02T09:00:00Z'),
    entry('a2', 's1', 'claim_no_new_evidence', '2026-12-03T09:00:00Z'),
    entry('a3', 's1', 'working', '2026-12-08T09:00:00Z'),
    entry('a3c', 's1', 'reported', '2026-12-09T09:00:00Z', { corrects: 'a3' }),
  ]);
  const removed = await fetch(`${w.base}/api/ingest/entry/a2/remove`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reason: 'wrong' }),
  });
  assert.equal(removed.status, 200, await removed.text());
  // The green g3 is corrected too.
  await posted(w, [entry('g3c', 's1', 'single_outlet', '2026-12-04T09:00:00Z', { corrects: 'g3' })]);

  const chosen = await publicRead(w.base);
  assert.equal(chosen.status, 200, chosen.text);
  assert.deepEqual(
    chosen.body.entries.map((e: any) => [e.headline, e.label]),
    [
      ['Headline g2', 'official'],
      ['Headline g3c', 'single_outlet'],
    ],
  );
  // Removed entries are not counted; corrected ones still are, as on the story page.
  assert.equal(chosen.body.entryCount, 8);
  assert.equal(chosen.body.firstEntryAt, '2026-12-01T09:00:00.000Z');

  // Only corrected or removed entries of one kind left: fall back to the two newest that stand.
  await w.pool.query(`UPDATE story_entries SET removed_at = now(), removed_reason = 'x', removed_by_agent_id = 'test-agent' WHERE id IN ('g1', 'g2')`);
  await feature(w, 's1');
  const fallback = await publicRead(w.base);
  assert.deepEqual(
    fallback.body.entries.map((e: any) => e.headline),
    ['Headline a3c', 'Headline r1'],
  );
});

test('latestEntryAt is the newest standing entry, whatever its label (NEWS-495)', async (t) => {
  const w = await world(t);
  await posted(w, [
    hub('s1'),
    entry('g1', 's1', 'official', '2026-12-10T09:00:00Z'),
    entry('a1', 's1', 'working', '2026-12-11T09:00:00Z'),
    entry('r1', 's1', 'reported', '2026-12-14T09:00:00Z'),
  ]);
  assert.equal((await feature(w, 's1')).status, 200);
  const first = await publicRead(w.base);
  assert.equal(first.status, 200, first.text);
  assert.equal(first.body.latestEntryAt, '2026-12-14T09:00:00.000Z', 'the reported entry is the newest');
  assert.equal(first.body.latestEntryPrecision, 'time');
  assert.deepEqual(
    first.body.entries.map((e: any) => e.headline),
    ['Headline g1', 'Headline a1'],
    'the card still shows the newest green and amber',
  );

  // A newer removed entry, a newer one dated ahead of now, and a newer one that a later entry
  // corrects do not count. The correction itself stands (a day entry, so its precision is day).
  await posted(w, [
    entry('x1', 's1', 'reported', '2026-12-15T09:00:00Z'),
    entry('f1', 's1', 'reported', '2026-12-12T09:00:00Z'),
    entry('c1', 's1', 'reported', '2026-12-16T09:00:00Z'),
    entry('c1c', 's1', 'working', '2026-12-13', { precision: 'day', corrects: 'c1' }),
  ]);
  const removed = await fetch(`${w.base}/api/ingest/entry/x1/remove`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reason: 'wrong' }),
  });
  assert.equal(removed.status, 200, await removed.text());
  // Ingest refuses a future time, so move f1 far ahead in the database (the read filters on the real clock).
  await w.pool.query(`UPDATE story_entries SET occurred_at = '2099-12-25T09:00:00Z' WHERE id = 'f1'`);
  await feature(w, 's1'); // clears the cached answer
  const second = await publicRead(w.base);
  assert.equal(second.body.latestEntryAt, '2026-12-14T09:00:00.000Z');

  // With r1 removed too, the newest standing entry is the day-only correction.
  await w.pool.query(`UPDATE story_entries SET removed_at = now(), removed_reason = 'x', removed_by_agent_id = 'test-agent' WHERE id = 'r1'`);
  await feature(w, 's1');
  const third = await publicRead(w.base);
  assert.equal(third.body.latestEntryAt, '2026-12-13T00:00:00.000Z');
  assert.equal(third.body.latestEntryPrecision, 'day');
});

test('a story with no entries answers with an empty list and no first entry', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1', { cadence: undefined, nowSummary: undefined, nowUpdatedAt: undefined })]);
  assert.equal((await feature(w, 's1')).status, 200);
  const res = await publicRead(w.base);
  assert.deepEqual(res.body, {
    id: 's1',
    title: 'Story s1',
    status: 'developing',
    cadence: null,
    entryCount: 0,
    firstEntryAt: null,
    firstEntryPrecision: null,
    nowSummary: null,
    latestEntryAt: null,
    latestEntryPrecision: null,
    entries: [],
  });
});

test('each IP gets 60 reads a minute; past that it is 429 with Retry-After, and other IPs are not held', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1')]);
  assert.equal((await feature(w, 's1')).status, 200);
  for (let i = 0; i < 60; i += 1) {
    const res = await publicRead(w.base, '198.51.100.1');
    assert.equal(res.status, 200, `read ${i + 1}`);
  }
  const held = await publicRead(w.base, '198.51.100.1');
  assert.equal(held.status, 429);
  assert.deepEqual(held.body, { error: 'too many requests' });
  assert.equal(held.headers.get('retry-after'), '60');
  assert.equal((await publicRead(w.base, '198.51.100.2')).status, 200, 'another IP is not held');
  // An IPv6 client is held by its /64.
  for (let i = 0; i < 60; i += 1) await publicRead(w.base, `2001:db8:1:2::${(i + 1).toString(16)}`);
  assert.equal((await publicRead(w.base, '2001:db8:1:2:ffff::1')).status, 429);
  w.clock.at += 30_000;
  const later = await publicRead(w.base, '198.51.100.1');
  assert.deepEqual([later.status, later.headers.get('retry-after')], [429, '30']);
  w.clock.at += 30_000;
  assert.equal((await publicRead(w.base, '198.51.100.1')).status, 200, 'a new minute');
});

test('the answer is cached for 5 minutes, and a featured change clears it', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1'), hub('s2')]);
  assert.equal((await feature(w, 's1')).status, 200);
  assert.equal((await publicRead(w.base)).body.title, 'Story s1');

  // A change made outside the server (SQL) is not seen until the cache runs out.
  await w.pool.query(`UPDATE stories SET title = 'Renamed' WHERE id = 's1'`);
  w.clock.at += 4 * 60 * 1000;
  assert.equal((await publicRead(w.base)).body.title, 'Story s1', 'cached');
  w.clock.at += 61 * 1000;
  assert.equal((await publicRead(w.base)).body.title, 'Renamed', 'the cache ran out after 5 minutes');

  // A 204 is cached too, and featuring clears it.
  assert.equal((await send(w.base, 'POST', '/api/admin/stories/s1/unfeature', w.adminCookie, {})).status, 200);
  assert.equal((await publicRead(w.base)).status, 204);
  await w.pool.query(`UPDATE stories SET featured_at = now() WHERE id = 's2'`);
  assert.equal((await publicRead(w.base)).status, 204, 'the cached 204');
  assert.equal((await feature(w, 's2')).status, 200);
  assert.equal((await publicRead(w.base)).body.id, 's2', 'cleared by the feature change');

  // An agent's write clears it too.
  await w.pool.query(`UPDATE stories SET title = 'Renamed again' WHERE id = 's2'`);
  assert.equal((await publicRead(w.base)).body.title, 'Story s2');
  await posted(w, [entry('e1', 's2', 'official', '2026-12-10T09:00:00Z')]);
  const fresh = await publicRead(w.base);
  assert.deepEqual([fresh.body.title, fresh.body.entryCount], ['Renamed again', 1]);
});

test('with no database the route answers 503 and gives nothing away', async (t) => {
  const base = await serve(t, {});
  const res = await publicRead(base);
  assert.deepEqual([res.status, res.body], [503, { error: 'data unavailable' }]);
});

test('an admin remove takes the featured story off at once, though the answer was cached', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1')]);
  assert.equal((await feature(w, 's1')).status, 200);
  assert.equal((await publicRead(w.base)).status, 200);
  const removed = await send(w.base, 'POST', '/api/admin/stories/s1/remove', w.adminCookie, { reason: 'wrong' });
  assert.equal(removed.status, 200, removed.text);
  assert.equal((await publicRead(w.base)).status, 204);
});

test('reads that arrive while the cache is filling share one database read', async (t) => {
  const pool = await scratch(t);
  await pool.query(
    `INSERT INTO stories (id, role, hub_id, title, status, featured_at) VALUES ('s1', 'hub', NULL, 'One', 'active', now())`,
  );
  let storyReads = 0;
  const counting = new Proxy(pool, {
    get(target, key, receiver) {
      if (key === 'query') {
        return (text: unknown, ...rest: unknown[]) => {
          if (typeof text === 'string' && text.includes('s.featured_at IS NOT NULL')) storyReads += 1;
          return (target.query as (...args: unknown[]) => unknown).call(target, text, ...rest);
        };
      }
      return Reflect.get(target, key, receiver);
    },
  });
  const base = await serve(t, { ingest: { pool: counting, ready: async () => undefined } });
  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => publicRead(base, `203.0.113.${i + 1}`)));
  assert.deepEqual(new Set(answers.map((a) => a.status)), new Set([200]));
  assert.equal(storyReads, 1);
});

// NEWS-493: a story that goes private or is removed loses its featured mark in the same write,
// so making it shared again, or restoring it in SQL, does not bring it back to the landing page.

async function featuredIds(w: World): Promise<string[]> {
  const rows = await w.pool.query<{ id: string }>(`SELECT id FROM stories WHERE featured_at IS NOT NULL ORDER BY id`);
  return rows.rows.map((row) => row.id);
}

async function agentRemove(w: World, id: string): Promise<void> {
  const res = await fetch(`${w.base}/api/ingest/story/${encodeURIComponent(id)}/remove`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reason: 'duplicate' }),
  });
  assert.equal(res.status, 200, await res.text());
}

test('NEWS-493: the admin making a featured story private clears its mark; making it shared again does not bring it back', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1')]);
  assert.equal((await feature(w, 's1')).status, 200);
  assert.equal((await publicRead(w.base)).status, 200);
  const made = await send(w.base, 'POST', '/api/admin/stories/s1/visibility', w.adminCookie, {
    visibility: 'private',
    ownerUserId: w.reader.id,
  });
  assert.deepEqual([made.status, made.body.story.featured], [200, false], made.text);
  assert.deepEqual(await featuredIds(w), []);
  const shared = await send(w.base, 'POST', '/api/admin/stories/s1/visibility', w.adminCookie, { visibility: 'shared' });
  assert.deepEqual([shared.status, shared.body.story.featured], [200, false], shared.text);
  assert.equal((await publicRead(w.base)).status, 204);
});

test('NEWS-493: the admin remove clears the featured mark; restoring the story in SQL does not bring it back', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1')]);
  assert.equal((await feature(w, 's1')).status, 200);
  const removed = await send(w.base, 'POST', '/api/admin/stories/s1/remove', w.adminCookie, { reason: 'wrong' });
  assert.equal(removed.status, 200, removed.text);
  assert.deepEqual(await featuredIds(w), []);
  await w.pool.query(
    `UPDATE stories SET removed_at = NULL, removed_reason = NULL, removed_by_user_id = NULL, removed_by_agent_id = NULL WHERE id = 's1'`,
  );
  w.clock.at += 10 * 60 * 1000;
  assert.equal((await publicRead(w.base)).status, 204);
});

test("NEWS-493: an agent's remove clears the featured mark; restoring the story in SQL does not bring it back", async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1')]);
  assert.equal((await feature(w, 's1')).status, 200);
  assert.equal((await publicRead(w.base)).status, 200);
  await agentRemove(w, 's1');
  assert.deepEqual(await featuredIds(w), []);
  assert.equal((await publicRead(w.base)).status, 204, 'the cache was cleared by the remove');
  await w.pool.query(
    `UPDATE stories SET removed_at = NULL, removed_reason = NULL, removed_by_user_id = NULL, removed_by_agent_id = NULL WHERE id = 's1'`,
  );
  w.clock.at += 10 * 60 * 1000;
  assert.equal((await publicRead(w.base)).status, 204);
});

test("NEWS-493: an agent's re-post that makes a featured story private clears its mark; sharing it again does not bring it back", async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1')]);
  assert.equal((await feature(w, 's1')).status, 200);
  assert.equal((await publicRead(w.base)).status, 200);
  await posted(w, [hub('s1', { ownerUserId: w.reader.id })]);
  assert.deepEqual(await featuredIds(w), []);
  assert.equal((await publicRead(w.base)).status, 204);
  await posted(w, [hub('s1')]);
  assert.deepEqual(await featuredIds(w), []);
  assert.equal((await publicRead(w.base)).status, 204);
});

test('NEWS-493: a shared, featured story keeps its mark through unrelated edits', async (t) => {
  const w = await world(t);
  await posted(w, [hub('s1'), hub('s2')]);
  assert.equal((await feature(w, 's1')).status, 200);
  // An agent's re-post that changes the title, an entry, and an unchanged re-post.
  await posted(w, [hub('s1', { title: 'Retitled' }), entry('e1', 's1', 'official', '2026-12-10T09:00:00Z'), hub('s1', { title: 'Retitled' })]);
  // The admin sets it shared (it already is), closes it, and changes and removes another story.
  const shared = await send(w.base, 'POST', '/api/admin/stories/s1/visibility', w.adminCookie, { visibility: 'shared' });
  assert.equal(shared.status, 200, shared.text);
  assert.equal((await send(w.base, 'POST', '/api/admin/stories/s1/close', w.adminCookie, {})).status, 200);
  const other = await send(w.base, 'POST', '/api/admin/stories/s2/visibility', w.adminCookie, {
    visibility: 'private',
    ownerUserId: w.reader.id,
  });
  assert.equal(other.status, 200, other.text);
  assert.equal((await send(w.base, 'POST', '/api/admin/stories/s2/remove', w.adminCookie, { reason: 'x' })).status, 200);
  // An agent's remove of an entry on the featured story.
  const entryRemoved = await fetch(`${w.base}/api/ingest/entry/e1/remove`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reason: 'wrong' }),
  });
  assert.equal(entryRemoved.status, 200, await entryRemoved.text());
  assert.deepEqual(await featuredIds(w), ['s1']);
  const read = await publicRead(w.base);
  assert.deepEqual([read.status, read.body.id, read.body.title], [200, 's1', 'Retitled']);
});

test("NEWS-493: a reader's own story (always private) loses a mark set by hand when the reader edits or removes it", async (t) => {
  const w = await world(t);
  const created = await send(w.base, 'POST', '/api/my-stories', w.readerCookie, { title: 'Mine', status: 'developing' });
  assert.equal(created.status, 201, created.text);
  const id = created.body.id as string;
  // The feature route refuses a private story, so the mark can only come from SQL.
  await w.pool.query(`UPDATE stories SET featured_at = now() WHERE id = $1`, [id]);
  const edited = await send(w.base, 'PUT', `/api/my-stories/${id}`, w.readerCookie, { title: 'Mine, edited', status: 'developing' });
  assert.equal(edited.status, 200, edited.text);
  assert.deepEqual(await featuredIds(w), []);

  await w.pool.query(`UPDATE stories SET featured_at = now() WHERE id = $1`, [id]);
  const removed = await send(w.base, 'POST', `/api/my-stories/${id}/remove`, w.readerCookie, { reason: 'mine to drop' });
  assert.equal(removed.status, 200, removed.text);
  assert.deepEqual(await featuredIds(w), []);
});
