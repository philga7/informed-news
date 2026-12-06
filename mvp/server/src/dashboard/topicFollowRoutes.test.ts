import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { listFollowStates, setFollowState } from '../store/postgres/followStore.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, testPool } from '../testing/dashboardTestDb.js';
import type { Topic, TopicsStore } from '../types/topic.js';

/** Topic follow and hide routes (NEWS-312). */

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

function topic(id: string, fields: Partial<Topic> = {}): Topic {
  return {
    id,
    name: id,
    kind: 'desired',
    level: 'core',
    description: '',
    keywords: [],
    searchQuery: '',
    sections: [],
    notes: '',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...fields,
  };
}

const TOPICS: TopicsStore = {
  topics: [topic('iran'), topic('fed', { level: 'watch' }), topic('spam', { kind: 'undesired', level: null })],
  updatedAt: null,
};

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

async function serve(t: TestContext, deps: CreateAppDeps): Promise<string> {
  const app = createApp({ readTopics: async () => TOPICS, ...deps });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, { email: `${name}-${randomUUID()}@example.com`, displayName: name, passwordHash });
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

async function call(
  base: string,
  method: 'GET' | 'PUT' | 'DELETE',
  path: string,
  cookie = '',
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const resp = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  return { status: resp.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
}

test('topic states: follow, hide, list and clear for one user only', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const other = await user(pool, 'other');
  await setFollowState(pool, other.id, { kind: 'topic', topicId: 'iran' }, 'hide');
  const base = await serve(t, { ingest: { pool, ready: async () => undefined }, accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  assert.deepEqual(await call(base, 'GET', '/api/topic-states', cookie), { status: 200, body: { ok: true, states: [] } });

  const followed = await call(base, 'PUT', '/api/topics/iran/follow-state', cookie, { state: 'follow' });
  assert.equal(followed.status, 200);
  const hidden = await call(base, 'PUT', '/api/topics/fed/follow-state', cookie, { state: 'hide' });
  assert.equal(hidden.status, 200);
  assert.equal((hidden.body as { state: string }).state, 'hide');

  const listed = await call(base, 'GET', '/api/topic-states', cookie);
  assert.deepEqual(listed.body, {
    ok: true,
    states: [
      { topicId: 'fed', state: 'hide' },
      { topicId: 'iran', state: 'follow' },
    ],
  });

  assert.equal((await call(base, 'DELETE', '/api/topics/fed/follow-state', cookie)).status, 204);
  const rows = await listFollowStates(pool, reader.id);
  assert.deepEqual(
    rows.map((r) => r.subject),
    [{ kind: 'topic', topicId: 'iran' }],
  );
  // The other user's hide is untouched.
  assert.equal((await listFollowStates(pool, other.id)).length, 1);
});

test('topic follow-state: unknown or undesired topic is 404; a bad state is 400', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const base = await serve(t, { ingest: { pool, ready: async () => undefined }, accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const missing = await call(base, 'PUT', '/api/topics/nope/follow-state', cookie, { state: 'follow' });
  assert.deepEqual(missing, { status: 404, body: { ok: false, error: 'Topic not found' } });
  const undesired = await call(base, 'PUT', '/api/topics/spam/follow-state', cookie, { state: 'hide' });
  assert.equal(undesired.status, 404);
  const bad = await call(base, 'PUT', '/api/topics/iran/follow-state', cookie, { state: 'mute' });
  assert.deepEqual(bad, { status: 400, body: { ok: false, error: 'state must be follow or hide' } });
  assert.deepEqual(await listFollowStates(pool, reader.id), []);
});

test('topic routes: signed out is 401; signed in with no account is 403', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: { pool, ready: async () => undefined } });
  assert.equal((await call(base, 'GET', '/api/topic-states')).status, 401);
  assert.equal((await call(base, 'PUT', '/api/topics/iran/follow-state', '', { state: 'follow' })).status, 401);

  const cookie = await login(base, { password: 'pw' });
  const list = await call(base, 'GET', '/api/topic-states', cookie);
  assert.deepEqual(list, { status: 403, body: { ok: false, error: 'needs an account' } });
  const put = await call(base, 'PUT', '/api/topics/iran/follow-state', cookie, { state: 'follow' });
  assert.equal(put.status, 403);
  const del = await call(base, 'DELETE', '/api/topics/iran/follow-state', cookie);
  assert.equal(del.status, 403);
});

test('topic routes: no database is 503', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const base = await serve(t, {
    ingest: { pool: null, ready: async () => undefined },
    accounts: createAccounts(pool, {}),
  });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  assert.equal((await call(base, 'GET', '/api/topic-states', cookie)).status, 503);
});
