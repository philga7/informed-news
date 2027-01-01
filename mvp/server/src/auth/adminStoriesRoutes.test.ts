import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool, PoolClient } from 'pg';
import { createAccounts, hashPassword } from './accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import { generateAgentToken, hashAgentToken } from '../ingest/agentToken.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { addAgent } from '../store/postgres/agentStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { listScheduledChecks } from '../store/postgres/dueChecks.js';
import { putStory, readIngested } from '../store/postgres/ingestStore.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_ID, TEST_AGENT_TOKEN, testPool } from '../testing/dashboardTestDb.js';

/** Admin stories routes (NEWS-452). */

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

type Sent = { status: number; body: any; text: string; cacheControl: string | null };

async function send(base: string, method: string, path: string, cookie: string, json?: unknown): Promise<Sent> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text, cacheControl: res.headers.get('cache-control') };
}

type World = {
  pool: Pool;
  base: string;
  adminCookie: string;
  readerCookie: string;
  admin: UserRecord;
  reader: UserRecord;
  /** Posts one item to ingest as an agent (the test agent by default). */
  agentPost: (item: object, token?: string) => Promise<Sent>;
};

async function world(t: TestContext): Promise<World> {
  const pool = await scratch(t);
  const admin = await user(pool, 'admin');
  const reader = await user(pool, 'Riley');
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, { OPERATOR_EMAIL: admin.email }),
    operatorEmail: admin.email,
  });
  const agentPost = async (item: object, token = TEST_AGENT_TOKEN): Promise<Sent> => {
    const res = await fetch(`${base}/api/ingest`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(item),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text, cacheControl: null };
  };
  return {
    pool,
    base,
    admin,
    reader,
    agentPost,
    adminCookie: await login(base, { email: admin.email, password: 'secret' }),
    readerCookie: await login(base, { email: reader.email, password: 'secret' }),
  };
}

async function newAgent(pool: Pool, name: string): Promise<{ id: string; token: string }> {
  const token = generateAgentToken();
  const { agent } = await addAgent(pool, { name, tokenHash: hashAgentToken(token) });
  return { id: agent.id, token };
}

const NOT_FOUND = { ok: false, error: 'not found' };
const NEEDS_EMAIL = { ok: false, error: 'sign in with your email to change stories' };

const hub = (id: string, over: object = {}) => ({
  kind: 'story',
  id,
  role: 'hub',
  title: `Story ${id}`,
  status: 'developing',
  nowSummary: 'Talks resume.',
  nowUpdatedAt: '2026-12-18T12:00:00Z',
  ...over,
});

const entry = (id: string, storyId: string) => ({
  kind: 'entry',
  id,
  storyId,
  precision: 'day',
  occurredAt: '2026-12-18',
  headline: 'Update',
  label: 'reported',
});

/** A story a reader wrote in the site: private to them, created by them. */
async function readerStory(pool: Pool, reader: UserRecord, id: string): Promise<void> {
  await putStory(pool, { userId: reader.id }, {
    id,
    role: 'hub',
    hubId: null,
    title: "Riley's notes on Sudan",
    status: 'developing',
    ownerUserId: reader.id,
  });
}

async function row(pool: Pool, id: string): Promise<Record<string, any>> {
  const found = await pool.query(
    `SELECT owner_user_id, visibility_set_at, status, now_summary, next_check_at, created_by_agent_id,
            removed_at, removed_reason, removed_by_user_id, removed_by_agent_id, written_by_agent_id, written_by_user_id
     FROM stories WHERE id = $1`,
    [id],
  );
  assert.equal(found.rows.length, 1, `story ${id} exists`);
  return found.rows[0];
}

function everyAction(id: string): Array<[string, string, unknown]> {
  const at = `/api/admin/stories/${encodeURIComponent(id)}`;
  return [
    ['GET', '/api/admin/stories', undefined],
    ['GET', '/api/admin/checks', undefined],
    ['GET', '/api/admin/missing-links', undefined],
    ['POST', `${at}/close`, { summary: 'Done.' }],
    ['POST', `${at}/reassign`, { to: 'Test agent', dryRun: true }],
    ['POST', `${at}/check-now`, {}],
    ['POST', `${at}/skip`, {}],
    ['POST', `${at}/remove`, { reason: 'spam' }],
    ['POST', `${at}/visibility`, { visibility: 'shared' }],
    ['POST', `${at}/feature`, {}],
    ['POST', `${at}/unfeature`, {}],
  ];
}

test('a signed-in reader gets 404 from every admin stories route, with no-store, and nothing changes', async (t) => {
  const w = await world(t);
  assert.equal((await w.agentPost(hub('s1', { nextCheckAt: '2026-12-25T12:00:00Z' }))).status, 201);
  const before = await row(w.pool, 's1');
  for (const [method, path, body] of everyAction('s1')) {
    const res = await send(w.base, method, path, w.readerCookie, body);
    assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
    assert.equal(res.cacheControl, 'private, no-store', `${method} ${path}`);
  }
  assert.deepEqual(await row(w.pool, 's1'), before);
  for (const [method, path, body] of everyAction('s1')) {
    assert.equal((await send(w.base, method, path, '', body)).status, 401, `signed out ${method} ${path}`);
  }
});

test('with no database, or no OPERATOR_EMAIL, everyone gets 404', async (t) => {
  const base = await serve(t, { operatorEmail: 'admin@example.com' });
  const cookie = await login(base, { password: 'pw' });
  for (const [method, path, body] of everyAction('s1')) {
    const res = await send(base, method, path, cookie, body);
    assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
  }
  const pool = await scratch(t);
  const admin = await user(pool, 'admin');
  const none = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const adminCookie = await login(none, { email: admin.email, password: 'secret' });
  for (const [method, path, body] of everyAction('s1')) {
    const res = await send(none, method, path, adminCookie, body);
    assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
  }
});

test('the MVP password reads the list but changes nothing (403); an unknown action is 404', async (t) => {
  const w = await world(t);
  assert.equal((await w.agentPost(hub('s1', { nextCheckAt: '2026-12-25T12:00:00Z' }))).status, 201);
  const before = await row(w.pool, 's1');
  const passwordOnly = await login(w.base, { password: 'pw' });
  const list = await send(w.base, 'GET', '/api/admin/stories', passwordOnly);
  assert.equal(list.status, 200, list.text);
  assert.equal(list.cacheControl, 'private, no-store');
  for (const [method, path, body] of everyAction('s1').filter(([m]) => m === 'POST')) {
    const res = await send(w.base, method, path, passwordOnly, body);
    assert.deepEqual([res.status, res.body], [403, NEEDS_EMAIL], `${method} ${path}`);
    assert.equal(res.cacheControl, 'private, no-store', `${method} ${path}`);
  }
  assert.deepEqual(await row(w.pool, 's1'), before);
  for (const cookie of [passwordOnly, w.adminCookie]) {
    const bogus = await fetch(`${w.base}/api/admin/stories/s1/delete`, { method: 'POST', headers: { cookie } });
    await bogus.text();
    assert.equal(bogus.status, 404, 'there is no delete route');
  }
});

test('GET /api/admin/stories lists every story with who sees it, its agent, next check, counts and followers', async (t) => {
  const w = await world(t);
  const desk = await newAgent(w.pool, 'story-desk');
  assert.equal((await w.agentPost(hub('h1', { nextCheckAt: '2026-12-25T14:00:00Z' }), desk.token)).status, 201);
  assert.equal((await w.agentPost({ ...hub('h1b'), role: 'branch', hubId: 'h1' }, desk.token)).status, 201);
  for (const id of ['e1', 'e2']) assert.equal((await w.agentPost(entry(id, 'h1'), desk.token)).status, 201);
  assert.equal((await w.agentPost(hub('h2', { status: 'closed', nowSummary: 'Over.' }))).status, 201);
  assert.equal((await w.agentPost(hub('h3'))).status, 201);
  await readerStory(w.pool, w.reader, 'r1');
  await w.pool.query(
    `INSERT INTO user_follows (user_id, story_id, state, updated_at) VALUES ($1, 'h1', 'follow', now()), ($2, 'h1', 'hide', now())`,
    [w.reader.id, w.admin.id],
  );
  const removed = await send(w.base, 'POST', '/api/admin/stories/h3/remove', w.adminCookie, { reason: 'duplicate' });
  assert.equal(removed.status, 200, removed.text);

  const res = await send(w.base, 'GET', '/api/admin/stories', w.adminCookie);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.cacheControl, 'private, no-store');
  assert.doesNotMatch(res.text, /password|hash|token/i);
  assert.deepEqual(res.body.counts, { public: 3, draft: 0, private: 1, closed: 1, removed: 1 });
  const byId = new Map<string, any>(res.body.stories.map((s: any) => [s.id, s]));
  assert.deepEqual([...byId.keys()].sort(), ['h1', 'h1b', 'h2', 'h3', 'r1']);
  assert.deepEqual(byId.get('h1'), {
    id: 'h1',
    title: 'Story h1',
    role: 'hub',
    hubId: null,
    status: 'developing',
    visibility: 'shared',
    owner: null,
    visibilitySetAt: null,
    featured: false,
    draft: false,
    agent: { id: desk.id, name: 'story-desk' },
    readerWritten: false,
    branches: 1,
    entries: 2,
    followers: 1,
    lastCheckedAt: null,
    nextCheckAt: '2026-12-25T14:00:00.000Z',
    removed: null,
  });
  assert.equal(byId.get('h1b').hubId, 'h1');
  assert.equal(byId.get('h2').status, 'closed');
  assert.deepEqual(byId.get('r1').owner, { id: w.reader.id, displayName: 'Riley' });
  assert.equal(byId.get('r1').visibility, 'private');
  assert.equal(byId.get('r1').readerWritten, true);
  assert.equal(byId.get('r1').agent, null);
  const gone = byId.get('h3').removed;
  assert.equal(gone.reason, 'duplicate');
  assert.deepEqual(gone.by, { user: w.admin.id, displayName: 'admin' });
  assert.equal(typeof gone.at, 'string');
});

test('close: with a summary, or with its NOW line; no NOW line is 400; missing 404; removed 409', async (t) => {
  const w = await world(t);
  assert.equal((await w.agentPost(hub('c1', { nextCheckAt: '2026-12-25T12:00:00Z' }))).status, 201);
  assert.equal((await w.agentPost(hub('c2'))).status, 201);
  assert.equal((await w.agentPost(hub('c3', { nowSummary: undefined, nowUpdatedAt: undefined }))).status, 201);

  const given = await send(w.base, 'POST', '/api/admin/stories/c1/close', w.adminCookie, { summary: '  Ceasefire   holds. ' });
  assert.equal(given.status, 200, given.text);
  assert.equal(given.cacheControl, 'private, no-store');
  assert.deepEqual([given.body.ok, given.body.story.id, given.body.story.status, given.body.story.nextCheckAt], [true, 'c1', 'closed', null]);
  const c1 = await row(w.pool, 'c1');
  assert.deepEqual([c1.status, c1.now_summary, c1.next_check_at], ['closed', 'Ceasefire holds.', null]);
  assert.equal(c1.written_by_agent_id, TEST_AGENT_ID, 'who wrote the story is left as it was');

  const own = await send(w.base, 'POST', '/api/admin/stories/c2/close', w.adminCookie, {});
  assert.equal(own.status, 200, own.text);
  assert.deepEqual([(await row(w.pool, 'c2')).status, (await row(w.pool, 'c2')).now_summary], ['closed', 'Talks resume.']);

  const none = await send(w.base, 'POST', '/api/admin/stories/c3/close', w.adminCookie, {});
  assert.equal(none.status, 400, none.text);
  assert.equal((await row(w.pool, 'c3')).status, 'developing');
  for (const bad of [{ summary: '   ' }, { summary: 5 }, { summary: 'x', extra: 1 }, []]) {
    const res = await send(w.base, 'POST', '/api/admin/stories/c3/close', w.adminCookie, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  const missing = await send(w.base, 'POST', '/api/admin/stories/nope/close', w.adminCookie, { summary: 'x' });
  assert.deepEqual([missing.status, missing.body], [404, { ok: false, error: 'no story with that id' }]);
  await send(w.base, 'POST', '/api/admin/stories/c3/remove', w.adminCookie, { reason: 'spam' });
  const gone = await send(w.base, 'POST', '/api/admin/stories/c3/close', w.adminCookie, { summary: 'x' });
  assert.equal(gone.status, 409, gone.text);
});

test('check-now makes the story due at once; skip clears its next check; a closed story cannot be checked', async (t) => {
  const w = await world(t);
  assert.equal((await w.agentPost(hub('n1', { nextCheckAt: '2026-12-30T12:00:00Z' }))).status, 201);
  const started = Date.now();
  const now = await send(w.base, 'POST', '/api/admin/stories/n1/check-now', w.adminCookie, {});
  assert.equal(now.status, 200, now.text);
  const due = (await row(w.pool, 'n1')).next_check_at as Date;
  assert.ok(due.getTime() >= started - 1000 && due.getTime() <= Date.now() + 1000, 'due now');
  assert.equal(now.body.story.nextCheckAt, due.toISOString());

  const skip = await send(w.base, 'POST', '/api/admin/stories/n1/skip', w.adminCookie, {});
  assert.equal(skip.status, 200, skip.text);
  assert.equal((await row(w.pool, 'n1')).next_check_at, null);
  assert.equal(skip.body.story.nextCheckAt, null);
  assert.equal((await row(w.pool, 'n1')).written_by_agent_id, TEST_AGENT_ID);

  await send(w.base, 'POST', '/api/admin/stories/n1/close', w.adminCookie, {});
  const closed = await send(w.base, 'POST', '/api/admin/stories/n1/check-now', w.adminCookie, {});
  assert.equal(closed.status, 409, closed.text);
  assert.equal((await send(w.base, 'POST', '/api/admin/stories/n1/skip', w.adminCookie, {})).status, 200);
  for (const action of ['check-now', 'skip']) {
    const res = await send(w.base, 'POST', `/api/admin/stories/nope/${action}`, w.adminCookie, {});
    assert.equal(res.status, 404, action);
  }
});

test('reassign: a dry run answers what would move and changes nothing; the real one hands the story over', async (t) => {
  const w = await world(t);
  await newAgent(w.pool, 'story-desk');
  const off = await newAgent(w.pool, 'off-bot');
  await w.pool.query('UPDATE agents SET enabled = false WHERE id = $1', [off.id]);
  assert.equal((await w.agentPost(hub('a1', { nextCheckAt: '2026-12-25T12:00:00Z' }))).status, 201);
  assert.equal((await w.agentPost(entry('ae1', 'a1'))).status, 201);
  await readerStory(w.pool, w.reader, 'r1');
  const changes = async () => (await w.pool.query('SELECT count(*)::int AS n FROM story_owner_changes')).rows[0].n;

  const dry = await send(w.base, 'POST', '/api/admin/stories/a1/reassign', w.adminCookie, {
    to: 'Story-Desk',
    dryRun: true,
    reason: 'rebalance',
  });
  assert.equal(dry.status, 200, dry.text);
  assert.equal(dry.body.ok, true);
  assert.equal(dry.body.dryRun, true);
  assert.deepEqual([dry.body.from.name, dry.body.to.name], ['Test agent', 'story-desk']);
  assert.deepEqual(dry.body.moved, [
    { id: 'a1', nextCheckAt: '2026-12-25T12:00:00.000Z', entries: [{ writer: 'Test agent', count: 1 }] },
  ]);
  assert.deepEqual(dry.body.skipped, []);
  assert.equal((await row(w.pool, 'a1')).created_by_agent_id, TEST_AGENT_ID, 'the dry run changed nothing');
  assert.equal(await changes(), 0);

  const real = await send(w.base, 'POST', '/api/admin/stories/a1/reassign', w.adminCookie, { to: 'story-desk' });
  assert.equal(real.status, 200, real.text);
  assert.equal(real.body.dryRun, false);
  assert.notEqual((await row(w.pool, 'a1')).created_by_agent_id, TEST_AGENT_ID);
  assert.equal(await changes(), 1);
  assert.equal(real.body.story.agent.name, 'story-desk');
  const again = await send(w.base, 'POST', '/api/admin/stories/a1/reassign', w.adminCookie, { to: 'story-desk' });
  assert.deepEqual([again.status, again.body.result, again.body.owner.name], [200, 'already-owned', 'story-desk']);

  for (const [body, status] of [
    [{}, 400],
    [{ to: '  ' }, 400],
    [{ to: 'story-desk', dryRun: 'yes' }, 400],
    [{ to: 'story-desk', reason: ' ' }, 400],
    [{ to: 'story-desk', other: 1 }, 400],
    [{ to: 'nobody' }, 400],
    [{ to: 'off-bot' }, 409],
  ] as const) {
    const res = await send(w.base, 'POST', '/api/admin/stories/a1/reassign', w.adminCookie, body);
    assert.equal(res.status, status, JSON.stringify(body));
  }
  const readers = await send(w.base, 'POST', '/api/admin/stories/r1/reassign', w.adminCookie, { to: 'story-desk' });
  assert.equal(readers.status, 409, readers.text);
  assert.equal((await send(w.base, 'POST', '/api/admin/stories/nope/reassign', w.adminCookie, { to: 'story-desk' })).status, 404);
  assert.equal(await changes(), 1);
});

/** Waits until `count` backends wait on the holder, directly or behind another that does. */
async function waiters(pool: Pool, holderPid: number, count: number): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const waiting = await pool.query(
      `SELECT a.pid FROM pg_stat_activity a
       WHERE a.wait_event_type = 'Lock' AND EXISTS (
         SELECT 1 FROM unnest(pg_blocking_pids(a.pid)) AS b(pid)
         WHERE b.pid = $1 OR $1 = ANY(pg_blocking_pids(b.pid)))`,
      [holderPid],
    );
    if ((waiting.rowCount ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`fewer than ${count} writes waited on the held lock`);
}

test('reassign: a hub that gains a branch on every try is 409, and nothing moves (NEWS-536)', async (t) => {
  const w = await world(t);
  await newAgent(w.pool, 'story-desk');
  assert.equal((await w.agentPost(hub('h1'))).status, 201);
  // Holds the hub so the reassign waits for it; a branch can still be inserted under this lock.
  const connect = w.pool.connect.bind(w.pool) as () => Promise<PoolClient>;
  const hold = async () => {
    const client = await connect();
    await client.query('BEGIN');
    const pid = Number((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
    const locked = client.query(`SELECT 1 FROM stories WHERE id = 'h1' FOR NO KEY UPDATE`);
    return { client, pid, locked };
  };
  let holder = await hold();
  const held = [holder];
  // Postgres lets a new transaction take a row lock ahead of one already queued for it, so a quick
  // next try could pass the queued holder. Each try's rollback therefore waits until that holder has the hub.
  let queued: Promise<unknown> = holder.locked;
  t.mock.method(w.pool, 'connect', (async (...args: unknown[]) => {
    if (args.length > 0) return (connect as (...a: unknown[]) => unknown)(...args);
    const client = await connect();
    const query = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
    const release = client.release.bind(client);
    client.query = (async (...a: unknown[]) => {
      const result = await query(...a);
      if (a[0] === 'ROLLBACK') await queued;
      return result;
    }) as unknown as typeof client.query;
    client.release = (error) => {
      delete (client as Partial<PoolClient>).query;
      release(error);
    };
    return client;
  }) as unknown as typeof w.pool.connect);
  try {
    await holder.locked;
    const answer = send(w.base, 'POST', '/api/admin/stories/h1/reassign', w.adminCookie, { to: 'story-desk' });
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await waiters(w.pool, holder.pid, 1);
      await w.pool.query(
        `INSERT INTO stories (id, role, hub_id, title, status, created_by_agent_id, written_by_agent_id)
         VALUES ($1, 'branch', 'h1', 'Late branch', 'developing', $2, $2)`,
        [`late${attempt}`, TEST_AGENT_ID],
      );
      // Queued behind the reassign, so it has the hub again before the next try asks.
      const next = await hold();
      held.push(next);
      queued = next.locked;
      await waiters(w.pool, holder.pid, 2);
      await holder.client.query('COMMIT');
      await next.locked;
      holder = next;
    }
    const res = await answer;
    assert.equal(res.status, 409, res.text);
    assert.deepEqual(res.body, {
      ok: false,
      error: 'branches were being added to h1 while it was reassigned; nothing changed, try again',
    });
  } finally {
    for (const { client } of held) {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  }
  const owners = await w.pool.query('SELECT DISTINCT created_by_agent_id AS creator FROM stories');
  assert.deepEqual(owners.rows, [{ creator: TEST_AGENT_ID }]);
  assert.equal((await w.pool.query('SELECT count(*)::int AS n FROM story_owner_changes')).rows[0].n, 0);
});

test('reassign: a story with no creator is 409 and names the claim command that works (NEWS-501)', async (t) => {
  const w = await world(t);
  await w.pool.query(`INSERT INTO stories (id, role, title, status) VALUES ('orphan', 'hub', 'Orphan', 'developing')`);
  await newAgent(w.pool, 'story-desk');
  const res = await send(w.base, 'POST', '/api/admin/stories/orphan/reassign', w.adminCookie, { to: 'story-desk' });
  assert.equal(res.status, 409);
  assert.deepEqual(res.body, {
    ok: false,
    error: 'the story has no creator; claim it for an agent first (npm run agents --prefix mvp/server -- claim --name <name>)',
  });
});

test('remove: a reason is required; with one, any story reads back removed by the admin; again keeps the first', async (t) => {
  const w = await world(t);
  const other = await newAgent(w.pool, 'grok-bot');
  assert.equal((await w.agentPost(hub('x1'), other.token)).status, 201);
  await readerStory(w.pool, w.reader, 'r1');

  for (const bad of [{}, { reason: '' }, { reason: '   ' }, { reason: 7 }, { reason: 'x'.repeat(501) }, { reason: 'x', more: 1 }]) {
    const res = await send(w.base, 'POST', '/api/admin/stories/x1/remove', w.adminCookie, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.body.ok, false);
  }
  assert.equal((await row(w.pool, 'x1')).removed_at, null);

  const res = await send(w.base, 'POST', '/api/admin/stories/x1/remove', w.adminCookie, { reason: '  wrong story ' });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.outcome, 'removed');
  assert.deepEqual(res.body.story.removed.by, { user: w.admin.id, displayName: 'admin' });
  const x1 = await row(w.pool, 'x1');
  assert.deepEqual([x1.removed_reason, x1.removed_by_user_id, x1.removed_by_agent_id], ['wrong story', w.admin.id, null]);
  // The agent that created it reads it back removed, by the admin's account.
  const back = (await readIngested(w.pool, 'story', 'x1', { agentId: other.id })) as any;
  assert.equal(back.removedReason, 'wrong story');
  assert.deepEqual(back.removedBy, { user: w.admin.id });

  const again = await send(w.base, 'POST', '/api/admin/stories/x1/remove', w.adminCookie, { reason: 'other' });
  assert.deepEqual([again.status, again.body.outcome], [200, 'unchanged']);
  assert.equal((await row(w.pool, 'x1')).removed_reason, 'wrong story');

  const readers = await send(w.base, 'POST', '/api/admin/stories/r1/remove', w.adminCookie, { reason: 'abuse' });
  assert.equal(readers.status, 200, readers.text);
  assert.equal((await row(w.pool, 'r1')).removed_by_user_id, w.admin.id);
  const missing = await send(w.base, 'POST', '/api/admin/stories/nope/remove', w.adminCookie, { reason: 'x' });
  assert.equal(missing.status, 404);
});

test('visibility: private to an account the admin picks, shared again; bad bodies 400, unknown account 400', async (t) => {
  const w = await world(t);
  assert.equal((await w.agentPost(hub('v1'))).status, 201);
  const disabled = await user(w.pool, 'gone');
  await w.pool.query('UPDATE users SET disabled_at = now() WHERE id = $1', [disabled.id]);

  const priv = await send(w.base, 'POST', '/api/admin/stories/v1/visibility', w.adminCookie, {
    visibility: 'private',
    ownerUserId: w.reader.id,
  });
  assert.equal(priv.status, 200, priv.text);
  assert.equal(priv.cacheControl, 'private, no-store');
  assert.deepEqual(priv.body.story.owner, { id: w.reader.id, displayName: 'Riley' });
  assert.equal(priv.body.story.visibility, 'private');
  const v1 = await row(w.pool, 'v1');
  assert.equal(v1.owner_user_id, w.reader.id);
  assert.ok(v1.visibility_set_at instanceof Date);
  assert.equal(priv.body.story.visibilitySetAt, v1.visibility_set_at.toISOString());
  assert.equal(v1.written_by_agent_id, TEST_AGENT_ID, 'who wrote the story is left as it was');

  const toDisabled = await send(w.base, 'POST', '/api/admin/stories/v1/visibility', w.adminCookie, {
    visibility: 'private',
    ownerUserId: disabled.id,
  });
  assert.equal(toDisabled.status, 200, 'a disabled account is accepted, as at ingest');

  const shared = await send(w.base, 'POST', '/api/admin/stories/v1/visibility', w.adminCookie, { visibility: 'shared' });
  assert.equal(shared.status, 200, shared.text);
  assert.equal((await row(w.pool, 'v1')).owner_user_id, null);
  assert.deepEqual([shared.body.story.visibility, shared.body.story.owner], ['shared', null]);

  for (const bad of [
    {},
    { visibility: 'public' },
    { visibility: 'private' },
    { visibility: 'private', ownerUserId: '' },
    { visibility: 'private', ownerUserId: 5 },
    { visibility: 'shared', ownerUserId: w.reader.id },
    { visibility: 'shared', other: true },
  ]) {
    const res = await send(w.base, 'POST', '/api/admin/stories/v1/visibility', w.adminCookie, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  const unknown = await send(w.base, 'POST', '/api/admin/stories/v1/visibility', w.adminCookie, {
    visibility: 'private',
    ownerUserId: 'no-such-account',
  });
  assert.deepEqual([unknown.status, unknown.body], [400, { ok: false, error: 'no account with that id' }]);
  assert.equal((await row(w.pool, 'v1')).owner_user_id, null);
  const missing = await send(w.base, 'POST', '/api/admin/stories/nope/visibility', w.adminCookie, { visibility: 'shared' });
  assert.equal(missing.status, 404);
});

test("visibility: a reader's own story cannot be made shared (409); a bot-written private one can; the private-branch rules 422", async (t) => {
  const w = await world(t);
  const other = await user(w.pool, 'other');
  await readerStory(w.pool, w.reader, 'r1');
  const toShared = await send(w.base, 'POST', '/api/admin/stories/r1/visibility', w.adminCookie, { visibility: 'shared' });
  assert.equal(toShared.status, 409, toShared.text);
  const toOther = await send(w.base, 'POST', '/api/admin/stories/r1/visibility', w.adminCookie, {
    visibility: 'private',
    ownerUserId: other.id,
  });
  assert.equal(toOther.status, 409, toOther.text);
  const r1 = await row(w.pool, 'r1');
  assert.deepEqual([r1.owner_user_id, r1.visibility_set_at], [w.reader.id, null]);

  // A bot-written private story can be made shared.
  assert.equal((await w.agentPost(hub('b1', { ownerUserId: w.reader.id }))).status, 201);
  const bot = await send(w.base, 'POST', '/api/admin/stories/b1/visibility', w.adminCookie, { visibility: 'shared' });
  assert.equal(bot.status, 200, bot.text);
  assert.equal((await row(w.pool, 'b1')).owner_user_id, null);

  // No private branch, and a hub with branches cannot be private.
  assert.equal((await w.agentPost(hub('h1'))).status, 201);
  assert.equal((await w.agentPost({ ...hub('h1b'), role: 'branch', hubId: 'h1' })).status, 201);
  for (const id of ['h1', 'h1b']) {
    const res = await send(w.base, 'POST', `/api/admin/stories/${id}/visibility`, w.adminCookie, {
      visibility: 'private',
      ownerUserId: w.reader.id,
    });
    assert.equal(res.status, 422, `${id}: ${res.text}`);
    assert.deepEqual([(await row(w.pool, id)).owner_user_id, (await row(w.pool, id)).visibility_set_at], [null, null]);
  }
  // A removed story's visibility is not changed.
  await send(w.base, 'POST', '/api/admin/stories/b1/remove', w.adminCookie, { reason: 'x' });
  const gone = await send(w.base, 'POST', '/api/admin/stories/b1/visibility', w.adminCookie, {
    visibility: 'private',
    ownerUserId: w.reader.id,
  });
  assert.equal(gone.status, 409);
});

test("answer 1: after the admin sets visibility, an agent re-post keeps the admin's owner and says ownerKept", async (t) => {
  const w = await world(t);
  const other = await user(w.pool, 'other');
  const otherAgent = await newAgent(w.pool, 'grok-bot');
  assert.equal((await w.agentPost(hub('k1'))).status, 201);
  const made = await send(w.base, 'POST', '/api/admin/stories/k1/visibility', w.adminCookie, {
    visibility: 'private',
    ownerUserId: w.reader.id,
  });
  assert.equal(made.status, 200, made.text);

  // Changes the owner: the rest is accepted, the owner stays.
  const changed = await w.agentPost(hub('k1', { ownerUserId: other.id, status: 'stalled' }));
  assert.equal(changed.status, 200, changed.text);
  assert.deepEqual(changed.body, { kind: 'story', id: 'k1', outcome: 'updated', ownerKept: true });
  let k1 = await row(w.pool, 'k1');
  assert.deepEqual([k1.owner_user_id, k1.status], [w.reader.id, 'stalled']);
  // Clears the owner (the field left out): kept as well.
  const cleared = await w.agentPost(hub('k1', { status: 'stalled' }));
  assert.deepEqual([cleared.status, cleared.body.outcome, cleared.body.ownerKept], [200, 'unchanged', true]);
  assert.equal((await row(w.pool, 'k1')).owner_user_id, w.reader.id);
  // Another agent still cannot post a story the admin made private: it never reaches ownerKept.
  const hidden = await w.agentPost(hub('k1', { ownerUserId: w.reader.id, title: 'Other' }), otherAgent.token);
  assert.equal(hidden.status, 409, hidden.text);
  assert.equal(hidden.body.ownerKept, undefined);
  assert.deepEqual([(await row(w.pool, 'k1')).owner_user_id, (await row(w.pool, 'k1')).written_by_agent_id], [w.reader.id, TEST_AGENT_ID]);
  // Leaves the owner as it is: no ownerKept.
  const same = await w.agentPost(hub('k1', { ownerUserId: w.reader.id, status: 'developing' }));
  assert.deepEqual(same.body, { kind: 'story', id: 'k1', outcome: 'updated' });

  // The admin shares it: an agent's re-post that sets an owner is kept shared.
  assert.equal((await send(w.base, 'POST', '/api/admin/stories/k1/visibility', w.adminCookie, { visibility: 'shared' })).status, 200);
  const sets = await w.agentPost(hub('k1', { ownerUserId: other.id }));
  assert.deepEqual([sets.status, sets.body.ownerKept], [200, true]);
  assert.equal((await row(w.pool, 'k1')).owner_user_id, null);
  // Another agent's re-post that sets an owner is accepted for the rest, and the owner kept.
  const another = await w.agentPost(hub('k1', { ownerUserId: other.id, status: 'stalled' }), otherAgent.token);
  assert.deepEqual([another.status, another.body.ownerKept], [200, true]);
  k1 = await row(w.pool, 'k1');
  assert.deepEqual([k1.owner_user_id, k1.status], [null, 'stalled']);
  // In a batch, the item result carries it too.
  const batch = await w.agentPost({ items: [hub('k1', { ownerUserId: other.id, status: 'stalled' })] });
  assert.equal(batch.status, 200, batch.text);
  assert.equal(batch.body.results[0].ownerKept, true);
});

test('answer 1: without an admin visibility change, re-posts behave as today', async (t) => {
  const w = await world(t);
  const otherAgent = await newAgent(w.pool, 'grok-bot');
  assert.equal((await w.agentPost(hub('t1'))).status, 201);
  const priv = await w.agentPost(hub('t1', { ownerUserId: w.reader.id }));
  assert.deepEqual(priv.body, { kind: 'story', id: 't1', outcome: 'updated' });
  assert.equal((await row(w.pool, 't1')).owner_user_id, w.reader.id);
  const shared = await w.agentPost(hub('t1'));
  assert.deepEqual(shared.body, { kind: 'story', id: 't1', outcome: 'updated' });
  assert.equal((await row(w.pool, 't1')).owner_user_id, null);
  const refused = await w.agentPost(hub('t1', { ownerUserId: w.reader.id }), otherAgent.token);
  assert.equal(refused.status, 409, "another agent still cannot change who can see it");
});

test('GET /api/admin/checks lists the scheduled checks in every state, as `checks list` does (NEWS-401)', async (t) => {
  const w = await world(t);
  const desk = await newAgent(w.pool, 'story-desk');
  for (const id of ['c-missed', 'c-late', 'c-due', 'c-soon', 'c-none', 'c-closed', 'c-removed']) {
    assert.equal((await w.agentPost(hub(id, { title: `Title ${id}` }), id === 'c-late' ? desk.token : TEST_AGENT_TOKEN)).status, 201);
  }
  const minutes = (m: number) => `now() + interval '${m} minutes'`;
  const set = (id: string, at: string | null) =>
    w.pool.query(`UPDATE stories SET next_check_at = ${at ?? 'NULL'} WHERE id = $1`, [id]);
  await set('c-missed', minutes(-25 * 60));
  await set('c-late', minutes(-120));
  await set('c-due', minutes(-10));
  await set('c-soon', minutes(24 * 60));
  await set('c-none', null);
  await w.pool.query(`UPDATE stories SET last_checked_at = now() - interval '3 hours' WHERE id = 'c-late'`);
  await w.pool.query(`UPDATE stories SET status = 'closed' WHERE id = 'c-closed'`);
  await set('c-closed', null);
  await set('c-removed', minutes(-10));
  await w.pool.query(`UPDATE stories SET removed_at = now(), removed_reason = 'spam', removed_by_agent_id = '${TEST_AGENT_ID}' WHERE id = 'c-removed'`);

  const res = await send(w.base, 'GET', '/api/admin/checks', w.adminCookie);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.cacheControl, 'private, no-store');
  assert.equal(res.body.ok, true);
  assert.deepEqual(
    res.body.checks.map((c: any) => [c.id, c.state, c.agentName, c.title]),
    [
      ['c-missed', 'missed', 'Test agent', 'Title c-missed'],
      ['c-late', 'late', 'story-desk', 'Title c-late'],
      ['c-due', 'due', 'Test agent', 'Title c-due'],
      ['c-soon', 'upcoming', 'Test agent', 'Title c-soon'],
    ],
  );
  const late = res.body.checks[1];
  assert.equal(typeof late.nextCheckAt, 'string');
  assert.equal(typeof late.lastCheckedAt, 'string');
  assert.equal(res.body.checks[0].lastCheckedAt, null);
  assert.deepEqual(res.body.counts, { missed: 1, late: 1, due: 1, upcoming: 1 });
  // The same rows the CLI lists.
  const direct = await listScheduledChecks(w.pool, new Date());
  assert.deepEqual(res.body.checks.map((c: any) => c.id), direct.map((c) => c.id));
});

test('the MVP password may read the checks (a read), and an empty list is still ok', async (t) => {
  const w = await world(t);
  const passwordOnly = await login(w.base, { password: 'pw' });
  const res = await send(w.base, 'GET', '/api/admin/checks', passwordOnly);
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body, { ok: true, counts: { missed: 0, late: 0, due: 0, upcoming: 0 }, checks: [] });
});

test('the admin unlinks a matched item; others get 404, a password session 403, and an unknown item 404 (NEWS-534)', async (t) => {
  const { pool, base, adminCookie, readerCookie, admin } = await world(t);
  const path = `/api/admin/matches/cfp_item/${encodeURIComponent('cfp:1')}/remove`;
  assert.equal((await send(base, 'POST', path, adminCookie, {})).status, 404);
  await pool.query(
    `CREATE TABLE item_story_links (kind text, item_id text, entry_id text, distance float8, matched_at timestamptz,
       removed_at timestamptz, removed_by_user_id text, PRIMARY KEY (kind, item_id))`,
  );
  await pool.query("INSERT INTO item_story_links (kind, item_id, entry_id, distance) VALUES ('cfp_item', 'cfp:1', 'e', 0.1)");
  const reader = await send(base, 'POST', path, readerCookie, {});
  assert.deepEqual([reader.status, reader.body], [404, NOT_FOUND]);
  assert.equal((await send(base, 'POST', path, '', {})).status, 401);
  const passwordOnly = await send(base, 'POST', path, await login(base, { password: 'pw' }), {});
  assert.deepEqual([passwordOnly.status, passwordOnly.body], [403, NEEDS_EMAIL]);
  assert.equal((await send(base, 'POST', path, adminCookie, { extra: 1 })).status, 400);
  const done = await send(base, 'POST', path, adminCookie, {});
  assert.deepEqual([done.status, done.body, done.cacheControl], [200, { ok: true, outcome: 'removed' }, 'private, no-store']);
  assert.equal((await send(base, 'POST', path, adminCookie, {})).body.outcome, 'unchanged');
  const row = await pool.query('SELECT removed_by_user_id FROM item_story_links WHERE removed_at IS NOT NULL');
  assert.deepEqual(row.rows, [{ removed_by_user_id: admin.id }]);
});

const posted = (id: string, storyId: string, over: object = {}) => ({
  kind: 'entry',
  id,
  storyId,
  occurredAt: '2026-12-29T12:00:00Z',
  headline: `Headline ${id}`,
  label: 'reported',
  precision: 'time',
  sources: [],
  ...over,
});

test('GET /api/admin/missing-links names agents\' new entries with no link and no record, by story (NEWS-547)', async (t) => {
  const w = await world(t);
  const desk = await newAgent(w.pool, 'story-desk');
  const ok = async (item: object, token?: string) => {
    const res = await w.agentPost(item, token);
    assert.ok(res.status === 200 || res.status === 201, res.text);
  };
  for (const id of ['m-fed', 'm-closed', 'm-gone']) await ok(hub(id));
  await ok(hub('m-iran', { sources: [{ id: 'm-irna', outlet: 'IRNA' }] }));
  await ok(hub('m-private', { ownerUserId: w.reader.id }));
  await ok({ kind: 'artifact', id: 'm-record', type: 'ruling', title: 'Filing', issuer: 'Court', url: 'https://example.com/filing' });

  await ok(posted('bare', 'm-iran'));
  await ok(posted('name-only', 'm-iran', { sources: [{ sourceId: 'm-irna' }] }));
  await ok(posted('by-desk', 'm-fed'), desk.token);
  // None of these is reported.
  await ok(posted('linked', 'm-iran', { sources: [{ url: 'https://example.com/a', label: 'Axios' }] }));
  await ok(posted('recorded', 'm-iran', { artifactIds: ['m-record'] }));
  await ok(posted('corrected', 'm-iran'));
  await ok(posted('correction', 'm-iran', { corrects: 'corrected', sources: [{ url: 'https://example.com/c', label: 'AP' }] }));
  for (const id of ['removed', 'old', 'before-times', 'by-a-person']) await ok(posted(id, 'm-iran'));
  for (const id of ['m-closed', 'm-gone', 'm-private']) await ok(posted(`on-${id}`, id));
  const removal = `removed_at = now(), removed_reason = 'x', removed_by_agent_id = '${TEST_AGENT_ID}'`;
  await w.pool.query(`UPDATE story_entries SET ${removal} WHERE id = 'removed'`);
  await w.pool.query(`UPDATE story_entries SET received_at = now() - interval '14 days 1 minute' WHERE id = 'old'`);
  await w.pool.query(`UPDATE story_entries SET received_at = NULL WHERE id = 'before-times'`);
  await w.pool.query(`UPDATE story_entries SET written_by_agent_id = NULL, written_by_user_id = $1 WHERE id = 'by-a-person'`, [w.reader.id]);
  await w.pool.query(`UPDATE stories SET status = 'closed' WHERE id = 'm-closed'`);
  await w.pool.query(`UPDATE stories SET ${removal} WHERE id = 'm-gone'`);

  const read = async () => {
    const res = await send(w.base, 'GET', '/api/admin/missing-links', w.adminCookie);
    assert.equal(res.status, 200, res.text);
    return res.body.stories.map((s: any) => [s.storyId, s.storyTitle, s.agentName, s.entries.map((e: any) => e.id)]);
  };
  assert.deepEqual(await read(), [
    ['m-fed', 'Story m-fed', 'story-desk', ['by-desk']],
    ['m-iran', 'Story m-iran', 'Test agent', ['name-only', 'bare']],
  ]);

  // Sending the entry again with a link clears it.
  await ok(posted('by-desk', 'm-fed', { sources: [{ url: 'https://example.com/fed', label: 'Fed' }] }), desk.token);
  assert.deepEqual((await read()).map((s: any) => s[0]), ['m-iran']);
});
