import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from './accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import { generateAgentToken, hashAgentToken } from '../ingest/agentToken.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { addAgent, findAgentByName } from '../store/postgres/agentStore.js';
import { listCategories } from '../store/postgres/categoryStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { recordFeedReport } from '../store/postgres/feedReports.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, testPool } from '../testing/dashboardTestDb.js';

/** Admin agents and categories routes (NEWS-453). */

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

async function send(
  base: string,
  method: string,
  path: string,
  cookie: string,
  json?: unknown,
): Promise<{ status: number; body: any; text: string; cacheControl: string | null }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text, cacheControl: res.headers.get('cache-control') };
}

type World = { pool: Pool; base: string; adminCookie: string; readerCookie: string; admin: UserRecord };

async function world(t: TestContext, operatorEmail?: (admin: UserRecord) => string | undefined): Promise<World> {
  const pool = await scratch(t);
  const admin = await user(pool, 'admin');
  const reader = await user(pool, 'reader');
  const operator = operatorEmail ? operatorEmail(admin) : admin.email;
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, operator === undefined ? {} : { OPERATOR_EMAIL: operator }),
    operatorEmail: operator,
  });
  return {
    pool,
    base,
    admin,
    adminCookie: await login(base, { email: admin.email, password: 'secret' }),
    readerCookie: await login(base, { email: reader.email, password: 'secret' }),
  };
}

const NOT_FOUND = { ok: false, error: 'not found' };
const TOKEN = generateAgentToken();

async function newAgent(pool: Pool, name: string, token = generateAgentToken()): Promise<string> {
  await addAgent(pool, { name, tokenHash: hashAgentToken(token) });
  return token;
}

function everyAction(agent: string): Array<[string, string, unknown]> {
  return [
    ['GET', '/api/admin/agents', undefined],
    ['POST', `/api/admin/agents/${encodeURIComponent(agent)}/disable`, {}],
    ['POST', `/api/admin/agents/${encodeURIComponent(agent)}/enable`, {}],
    ['GET', '/api/admin/feeds', undefined],
    ['GET', '/api/admin/categories', undefined],
    ['POST', '/api/admin/categories', { id: 'new-one', name: 'New one' }],
  ];
}

test('a signed-in reader gets 404 from every admin agents and categories route, and nothing changes', async (t) => {
  const w = await world(t);
  await newAgent(w.pool, 'Grok Bot', TOKEN);
  const categories = await listCategories(w.pool);
  for (const [method, path, body] of everyAction('Grok Bot')) {
    const res = await send(w.base, method, path, w.readerCookie, body);
    assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
    assert.equal(res.cacheControl, 'private, no-store', `${method} ${path}`);
  }
  const unknown = await send(w.base, 'POST', '/api/admin/agents/Nobody/disable', w.readerCookie, {});
  assert.deepEqual([unknown.status, unknown.body], [404, NOT_FOUND]);
  assert.equal((await findAgentByName(w.pool, 'Grok Bot'))?.enabled, true);
  assert.deepEqual(await listCategories(w.pool), categories);
});

test('signed out is 401; with no OPERATOR_EMAIL, or no database, everyone gets 404', async (t) => {
  const w = await world(t);
  for (const [method, path, body] of everyAction('x')) {
    assert.equal((await send(w.base, method, path, '', body)).status, 401, `${method} ${path}`);
  }
  const none = await world(t, () => undefined);
  const passwordOnly = await login(none.base, { password: 'pw' });
  for (const cookie of [none.adminCookie, passwordOnly]) {
    for (const [method, path, body] of everyAction('x')) {
      const res = await send(none.base, method, path, cookie, body);
      assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
    }
  }
  const base = await serve(t, { operatorEmail: 'admin@example.com' });
  const cookie = await login(base, { password: 'pw' });
  for (const [method, path, body] of everyAction('x')) {
    const res = await send(base, method, path, cookie, body);
    assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
  }
});

test('the MVP password reads the lists but changes nothing (403)', async (t) => {
  const w = await world(t);
  await newAgent(w.pool, 'Grok Bot');
  const passwordOnly = await login(w.base, { password: 'pw' });
  assert.equal((await send(w.base, 'GET', '/api/admin/agents', passwordOnly)).status, 200);
  assert.equal((await send(w.base, 'GET', '/api/admin/categories', passwordOnly)).status, 200);
  const categories = await listCategories(w.pool);
  for (const [method, path, body] of everyAction('Grok Bot').filter(([m]) => m === 'POST')) {
    const res = await send(w.base, method, path, passwordOnly, body);
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.deepEqual(res.body, { ok: false, error: 'sign in with your email to change agents and categories' });
    assert.equal(res.cacheControl, 'private, no-store', `${method} ${path}`);
  }
  // An action that is not disable or enable is a plain 404, not a 403.
  const bogus = await fetch(`${w.base}/api/admin/agents/Grok%20Bot/bogus`, {
    method: 'POST',
    headers: { cookie: passwordOnly },
  });
  assert.equal(bogus.status, 404);
  assert.equal((await findAgentByName(w.pool, 'Grok Bot'))?.enabled, true);
  assert.deepEqual(await listCategories(w.pool), categories);
});

test('GET /api/admin/agents lists every agent with last wrote, and never a token or hash', async (t) => {
  const w = await world(t);
  const token = await newAgent(w.pool, 'Grok Bot', TOKEN);
  await newAgent(w.pool, 'Quiet Bot');
  const grok = await findAgentByName(w.pool, 'Grok Bot');
  await w.pool.query(
    `INSERT INTO breaking_items (id, occurred_at, headline, label, written_by_agent_id) VALUES ('b1', '2026-12-07T00:00:00Z', 'Ping', 'reported', $1)`,
    [grok?.id],
  );
  await w.pool.query('UPDATE agents SET enabled = false WHERE name = $1', ['Quiet Bot']);
  const res = await send(w.base, 'GET', '/api/admin/agents', w.adminCookie);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.cacheControl, 'private, no-store');
  assert.doesNotMatch(res.text, /token|hash|inag_/i);
  assert.ok(!res.text.includes(token) && !res.text.includes(hashAgentToken(token)));
  const rows = res.body.agents.filter((a: any) => a.name !== 'test-agent' && ['Grok Bot', 'Quiet Bot'].includes(a.name));
  assert.deepEqual(
    rows.map((a: any) => ({ ...a, id: typeof a.id, createdAt: typeof a.createdAt })),
    [
      { id: 'string', name: 'Grok Bot', enabled: true, createdAt: 'string', lastWroteAt: '2026-12-07T00:00:00.000Z' },
      { id: 'string', name: 'Quiet Bot', enabled: false, createdAt: 'string', lastWroteAt: null },
    ],
  );
});

test('disable and enable: a disabled token is refused at ingest until enabled, with the same token and no secret in either answer', async (t) => {
  const w = await world(t);
  await newAgent(w.pool, 'Grok Bot', TOKEN);
  const ingestPost = () =>
    fetch(`${w.base}/api/ingest/breaking`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: '{}',
    }).then((r) => r.status);
  assert.notEqual(await ingestPost(), 401, 'enabled: past the token check');

  const off = await send(w.base, 'POST', '/api/admin/agents/grok%20bot/disable', w.adminCookie, {});
  assert.equal(off.status, 200, off.text);
  assert.equal(off.cacheControl, 'private, no-store');
  assert.deepEqual(Object.keys(off.body).sort(), ['agent', 'ok']);
  assert.deepEqual(Object.keys(off.body.agent).sort(), ['createdAt', 'enabled', 'id', 'lastWroteAt', 'name']);
  assert.equal(off.body.agent.enabled, false);
  assert.equal(await ingestPost(), 401, 'disabled: refused');
  const again = await send(w.base, 'POST', '/api/admin/agents/Grok%20Bot/disable', w.adminCookie, {});
  assert.deepEqual([again.status, again.body.agent.enabled], [200, false], 'disabling twice is fine');

  const on = await send(w.base, 'POST', '/api/admin/agents/Grok%20Bot/enable', w.adminCookie, {});
  assert.equal(on.status, 200, on.text);
  assert.equal(on.body.agent.enabled, true);
  assert.doesNotMatch(on.text, /token|hash|inag_|password/i);
  assert.notEqual(await ingestPost(), 401, 'enabled again: the same token works');
  assert.equal((await send(w.base, 'POST', '/api/admin/agents/Grok%20Bot/enable', w.adminCookie, {})).status, 200);

  const missing = await send(w.base, 'POST', '/api/admin/agents/Nobody/enable', w.adminCookie, {});
  assert.deepEqual([missing.status, missing.body], [404, { ok: false, error: 'no agent with that name' }]);
  assert.equal((await send(w.base, 'POST', '/api/admin/agents/Nobody/disable', w.adminCookie, {})).status, 404);
});

test('GET and POST /api/admin/categories follow the categories CLI rules', async (t) => {
  const w = await world(t);
  await w.pool.query(`INSERT INTO categories (id, name, sort) VALUES ('world', 'World', 0), ('courts', 'Courts', 1)`);
  const list = await send(w.base, 'GET', '/api/admin/categories', w.adminCookie);
  assert.equal(list.status, 200);
  assert.equal(list.cacheControl, 'private, no-store');
  assert.deepEqual(list.body, {
    ok: true,
    categories: [
      { id: 'world', name: 'World', sort: 0 },
      { id: 'courts', name: 'Courts', sort: 1 },
    ],
  });

  const added = await send(w.base, 'POST', '/api/admin/categories', w.adminCookie, { id: 'energy', name: '  Energy   grid ' });
  assert.equal(added.status, 201, added.text);
  assert.equal(added.cacheControl, 'private, no-store');
  assert.deepEqual(added.body, { ok: true, category: { id: 'energy', name: 'Energy grid', sort: 2 } });
  const sorted = await send(w.base, 'POST', '/api/admin/categories', w.adminCookie, { id: 'first', name: 'First', sort: 0 });
  assert.deepEqual([sorted.status, sorted.body.category.sort], [201, 0]);

  const before = await listCategories(w.pool);
  const idTaken = await send(w.base, 'POST', '/api/admin/categories', w.adminCookie, { id: 'courts', name: 'Other' });
  assert.deepEqual([idTaken.status, idTaken.body], [409, { ok: false, error: 'a category with id courts already exists' }]);
  const nameTaken = await send(w.base, 'POST', '/api/admin/categories', w.adminCookie, { id: 'x1', name: 'WORLD' });
  assert.deepEqual([nameTaken.status, nameTaken.body], [409, { ok: false, error: 'a category named WORLD already exists' }]);
  for (const bad of [
    {},
    { id: 'Bad Id', name: 'N' },
    { id: 'ok', name: '   ' },
    { id: 'ok', name: 5 },
    { id: 7, name: 'N' },
    { id: 'ok', name: 'N', sort: -1 },
    { id: 'ok', name: 'N', sort: 1.5 },
    { id: 'ok', name: 'N', sort: '3' },
    { id: 'ok', name: 'N', sort: 1e20 },
  ]) {
    const res = await send(w.base, 'POST', '/api/admin/categories', w.adminCookie, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.body.ok, false);
  }
  assert.deepEqual(await listCategories(w.pool), before);
});

test('POST /api/admin/categories takes an id of 200 characters, once trimmed, and refuses 201 (NEWS-511)', async (t) => {
  const w = await world(t);
  const before = await listCategories(w.pool);
  // A malformed long id gets the same answer, so no error echoes it back.
  for (const id of ['a'.repeat(201), 'A'.repeat(20_000)]) {
    const res = await send(w.base, 'POST', '/api/admin/categories', w.adminCookie, { id, name: 'Too long' });
    assert.deepEqual([res.status, res.body], [400, { ok: false, error: 'id is longer than 200 characters' }]);
  }
  assert.deepEqual(await listCategories(w.pool), before);
  const id = 'a'.repeat(200);
  const added = await send(w.base, 'POST', '/api/admin/categories', w.adminCookie, { id: ` ${id} `, name: 'Just fits' });
  assert.deepEqual([added.status, added.body.category.id], [201, id]);
});

test('when the account check cannot reach the database, the routes answer 404 even to the admin cookie', async (t) => {
  const w = await world(t);
  await newAgent(w.pool, 'Grok Bot');
  const accounts = createAccounts(w.pool, { OPERATOR_EMAIL: w.admin.email });
  const down = await serve(t, {
    ingest: ingest(w.pool),
    accounts: { ...accounts, activeUser: async () => { throw new Error('database down'); } },
    operatorEmail: w.admin.email,
  });
  for (const [method, path, body] of everyAction('Grok Bot')) {
    const res = await send(down, method, path, w.adminCookie, body);
    assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
  }
  assert.equal((await findAgentByName(w.pool, 'Grok Bot'))?.enabled, true);
});

test('the feed list shows every feed, problems first, with its source records (NEWS-551)', async (t) => {
  const w = await world(t);
  const now = new Date();
  const reading = { rows: 60, atLeast: 52, coversTo: '2026-12-25' };
  await recordFeedReport(w.pool, 'eia', { outcome: 'worked', reading }, now);
  await recordFeedReport(w.pool, 'bls', { outcome: 'failed', reason: 'BLS did not answer', reading: null }, now);
  await recordFeedReport(w.pool, 'cfp', { outcome: 'worked', reading }, new Date(now.getTime() - 86_400_000));
  const res = await send(w.base, 'GET', '/api/admin/feeds', w.adminCookie);
  assert.equal(res.status, 200);
  assert.equal(res.cacheControl, 'private, no-store');
  assert.deepEqual(
    res.body.feeds.map((feed: { id: string; state: string }) => [feed.id, feed.state]),
    [['bls', 'failing'], ['cfp', 'stopped'], ['weather', 'waiting'], ['market', 'waiting'], ['world', 'waiting'], ['places', 'waiting'], ['eia', 'ok']],
  );
  const eia = res.body.feeds.at(-1);
  assert.deepEqual([eia.name, eia.rows, eia.atLeast, eia.coversTo, eia.lastGoodAt], ['EIA figure', 60, 52, '2026-12-25', now.toISOString()]);
  assert.equal(eia.sources[0].termsUrl, 'https://www.eia.gov/about/copyrights_reuse.php');
});
