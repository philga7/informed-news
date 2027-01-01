import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { readPanelSettings } from '../store/postgres/panelSettingsStore.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, testPool } from '../testing/dashboardTestDb.js';

/** Per-account Home panel settings routes (NEWS-447). */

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


const OPERATOR = 'operator@example.com';
// Stories and Quiet start off (NEWS-518): a reader opts in to them.
const DEFAULTS = { trackers: true, moving: true, stories: false, topics: true, quiet: false };

async function operator(pool: Pool): Promise<UserRecord> {
  return createUser(pool, { email: OPERATOR, displayName: 'Operator', passwordHash });
}

function serveWith(t: TestContext, pool: Pool): Promise<string> {
  return serve(t, {
    ingest: { pool, ready: async () => undefined },
    accounts: createAccounts(pool, {}),
    operatorEmail: OPERATOR,
  });
}

test('settings: a new reader gets the defaults, with Morning off and not listed', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const base = await serveWith(t, pool);
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const got = await call(base, 'GET', '/api/me/settings', cookie);
  assert.deepEqual(got, { status: 200, body: { ok: true, panels: DEFAULTS } });
  assert.equal('morning' in (got.body as { panels: object }).panels, false);
  // Reading writes nothing.
  assert.deepEqual((await pool.query('SELECT 1 FROM user_panel_settings')).rows, []);
});

test('settings: the operator starts with Morning on', async (t) => {
  const pool = await scratch(t);
  await operator(pool);
  const base = await serveWith(t, pool);
  const cookie = await login(base, { email: OPERATOR, password: 'secret' });
  const got = await call(base, 'GET', '/api/me/settings', cookie);
  assert.deepEqual(got.body, { ok: true, panels: { ...DEFAULTS, morning: true } });
});

test('settings: a save reads back, is per account, and writes only what changed', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const other = await user(pool, 'other');
  const base = await serveWith(t, pool);
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const otherCookie = await login(base, { email: other.email, password: 'secret' });

  const saved = await call(base, 'PUT', '/api/me/settings', cookie, { panels: { topics: false, quiet: true } });
  assert.deepEqual(saved, { status: 200, body: { ok: true, panels: { ...DEFAULTS, topics: false, quiet: true } } });
  // A choice saved for a panel that is gone (CFP) is passed over.
  await pool.query("INSERT INTO user_panel_settings (user_id, kind, visible, updated_at) VALUES ($1, 'cfp', false, now())", [reader.id]);
  assert.deepEqual((await call(base, 'GET', '/api/me/settings', cookie)).body, saved.body);
  await pool.query("DELETE FROM user_panel_settings WHERE kind = 'cfp'");
  assert.deepEqual((await call(base, 'GET', '/api/me/settings', otherCookie)).body, { ok: true, panels: DEFAULTS });
  assert.deepEqual(await readPanelSettings(pool, reader.id, false), { ...DEFAULTS, topics: false, quiet: true });

  // Back to the default removes the row, so a row exists only while it differs; the same value twice is fine.
  await call(base, 'PUT', '/api/me/settings', cookie, { panels: { topics: true } });
  const again = await call(base, 'PUT', '/api/me/settings', cookie, { panels: { topics: true } });
  assert.deepEqual((again.body as { panels: object }).panels, { ...DEFAULTS, quiet: true });
  const rows = await pool.query('SELECT kind FROM user_panel_settings WHERE user_id = $1 ORDER BY kind', [reader.id]);
  assert.deepEqual(rows.rows, [{ kind: 'quiet' }]);
});

test('settings: the operator can hide and show Morning', async (t) => {
  const pool = await scratch(t);
  await operator(pool);
  const base = await serveWith(t, pool);
  const cookie = await login(base, { email: OPERATOR, password: 'secret' });
  const off = await call(base, 'PUT', '/api/me/settings', cookie, { panels: { morning: false } });
  assert.equal((off.body as { panels: { morning: boolean } }).panels.morning, false);
  const on = await call(base, 'PUT', '/api/me/settings', cookie, { panels: { morning: true } });
  assert.equal((on.body as { panels: { morning: boolean } }).panels.morning, true);
});

test('settings: an unknown kind, a bad body, hiding an always-on kind, or Morning for a reader is 422 and saves nothing', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const base = await serveWith(t, pool);
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const bodies: unknown[] = [
    { panels: { nope: true } },
    { panels: { cfp: false } },
    { panels: { 'my-brief': true } },
    { panels: { trackers: false } },
    { panels: { morning: true } },
    { panels: { morning: false } },
    { panels: { topics: 'no' } },
    { panels: { topics: false, nope: true } },
    { panels: { topics: false, trackers: false } },
    { panels: [] },
    { panels: null },
    { topics: false },
    {},
  ];
  for (const body of bodies) {
    const resp = await call(base, 'PUT', '/api/me/settings', cookie, body);
    assert.equal(resp.status, 422, JSON.stringify(body));
    assert.equal((resp.body as { ok: boolean }).ok, false);
  }
  assert.deepEqual((await pool.query('SELECT 1 FROM user_panel_settings')).rows, []);
});

test('settings: an always-on kind may be sent as true and writes nothing', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const base = await serveWith(t, pool);
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const resp = await call(base, 'PUT', '/api/me/settings', cookie, { panels: { trackers: true } });
  assert.deepEqual(resp, { status: 200, body: { ok: true, panels: DEFAULTS } });
  assert.deepEqual((await pool.query('SELECT 1 FROM user_panel_settings')).rows, []);
});

test('settings: Stories and Quiet start off, and each can be turned on and off again (NEWS-518)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const base = await serveWith(t, pool);
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const kinds = async () =>
    (await pool.query('SELECT kind, visible FROM user_panel_settings WHERE user_id = $1 ORDER BY kind', [reader.id])).rows;

  // Off is the starting value, so saving it is accepted and writes nothing.
  assert.deepEqual(await call(base, 'PUT', '/api/me/settings', cookie, { panels: { stories: false } }), {
    status: 200,
    body: { ok: true, panels: DEFAULTS },
  });
  assert.deepEqual(await kinds(), []);

  // Each opts in on its own.
  assert.deepEqual(await call(base, 'PUT', '/api/me/settings', cookie, { panels: { stories: true } }), {
    status: 200,
    body: { ok: true, panels: { ...DEFAULTS, stories: true } },
  });
  assert.deepEqual(await kinds(), [{ kind: 'stories', visible: true }]);
  await call(base, 'PUT', '/api/me/settings', cookie, { panels: { quiet: true } });
  assert.deepEqual((await call(base, 'GET', '/api/me/settings', cookie)).body, {
    ok: true,
    panels: { ...DEFAULTS, stories: true, quiet: true },
  });

  const off = await call(base, 'PUT', '/api/me/settings', cookie, { panels: { stories: false } });
  assert.deepEqual(off.body, { ok: true, panels: { ...DEFAULTS, quiet: true } });
  assert.deepEqual(await kinds(), [{ kind: 'quiet', visible: true }]);
});

test('settings: an always-on row that somehow exists does not hide the panel', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  await pool.query(
    `INSERT INTO user_panel_settings (user_id, kind, visible, updated_at) VALUES ($1, 'trackers', false, now()), ($1, 'morning', true, now())`,
    [reader.id],
  );
  assert.deepEqual(await readPanelSettings(pool, reader.id, false), DEFAULTS);
});

test('settings: signed out is 401; signed in with no account is 403; no database is 503', async (t) => {
  const pool = await scratch(t);
  const base = await serveWith(t, pool);
  assert.equal((await call(base, 'GET', '/api/me/settings')).status, 401);
  assert.equal((await call(base, 'PUT', '/api/me/settings', '', { panels: { topics: false } })).status, 401);
  const noAccount = await serve(t, { ingest: { pool, ready: async () => undefined } });
  const cookie = await login(noAccount, { password: 'pw' });
  assert.deepEqual(await call(noAccount, 'GET', '/api/me/settings', cookie), {
    status: 403,
    body: { ok: false, error: 'needs an account' },
  });
  assert.equal((await call(noAccount, 'PUT', '/api/me/settings', cookie, { panels: { topics: false } })).status, 403);

  const reader = await user(pool, 'reader');
  const down = await serve(t, { ingest: { pool: null, ready: async () => undefined }, accounts: createAccounts(pool, {}) });
  const downCookie = await login(down, { email: reader.email, password: 'secret' });
  assert.equal((await call(down, 'GET', '/api/me/settings', downCookie)).status, 503);
});

test('settings: an empty save changes nothing, the operator is matched in any case, and a save with no database is 503', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const base = await serveWith(t, pool);
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  assert.deepEqual(await call(base, 'PUT', '/api/me/settings', cookie, { panels: {} }), {
    status: 200,
    body: { ok: true, panels: DEFAULTS },
  });
  assert.deepEqual((await pool.query('SELECT 1 FROM user_panel_settings')).rows, []);

  await operator(pool);
  const shouting = await serve(t, {
    ingest: { pool, ready: async () => undefined },
    accounts: createAccounts(pool, {}),
    operatorEmail: 'Operator@Example.COM',
  });
  const opCookie = await login(shouting, { email: OPERATOR, password: 'secret' });
  assert.equal(((await call(shouting, 'GET', '/api/me/settings', opCookie)).body as { panels: { morning?: boolean } }).panels.morning, true);

  const down = await serve(t, { ingest: { pool: null, ready: async () => undefined }, accounts: createAccounts(pool, {}) });
  const downCookie = await login(down, { email: reader.email, password: 'secret' });
  assert.equal((await call(down, 'PUT', '/api/me/settings', downCookie, { panels: { topics: false } })).status, 503);
});
