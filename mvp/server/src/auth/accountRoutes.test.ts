import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { get as httpGet } from 'node:http';
import { connect as connectTcp, createServer, type AddressInfo, type Socket } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import express from 'express';
import { Pool, type PoolConfig, type QueryConfig } from 'pg';
import {
  PREPARE_RETRY_MS,
  createAccounts,
  hashPassword,
  type Accounts,
  type SessionUser,
} from './accounts.js';
import { openAccounts } from './openAccounts.js';
import { requireApiSession, createAuthRouter, type AuthRouterOptions } from './routes.js';
import { createSignInLimiter } from './signInLimiter.js';
import { createSessionMiddleware } from './session.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { createUser, disableUser, enableUser, setUserPasswordHash } from '../store/postgres/userStore.js';
import { testPool } from '../testing/dashboardTestDb.js';
import { createApp, type CreateAppDeps } from '../app.js';
import { readAppVersion } from '../appVersion.js';
import { createKiteBriefRouter } from '../services/briefRoutes.js';
import type { Article } from '../types/article.js';

const saved = {
  SESSION_SECRET: process.env.SESSION_SECRET,
  MVP_PASSWORD: process.env.MVP_PASSWORD,
  MVP_PASSWORD_HASH: process.env.MVP_PASSWORD_HASH,
};

before(() => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** The sign-in routes and one protected route, as createApp mounts them. */
async function serve(t: TestContext, accounts?: Accounts, options: AuthRouterOptions = {}): Promise<string> {
  const app = express();
  app.use('/api', express.json());
  app.use(createSessionMiddleware());
  app.use('/api', requireApiSession(accounts));
  app.use('/api', createAuthRouter(accounts, options));
  app.get('/api/protected', (_req, res) => {
    res.json({ ok: true });
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function post(base: string, body: unknown, cookie = ''): Promise<Response> {
  return fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}

function cookieOf(resp: Response): string {
  return resp.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
}

async function get(base: string, path: string, cookie: string): Promise<Response> {
  return fetch(`${base}${path}`, { headers: { cookie } });
}

const PHIL: SessionUser = { id: 'u-phil', email: 'phil@example.com', displayName: 'Phil' };

/** The session id for account checks made without a request. No test signs it out. */
const SID = 'sid-never-signed-out';

/** A fake account list: one user with password "secret". */
function fakeAccounts(options: { operator?: boolean; failing?: boolean } = {}) {
  const state = { active: true, stamp: 'stamp-1', activeUserCalls: 0, revoked: new Set<string>(), completed: new Map<string, string>() };
  const phil = () => (state.active ? { user: PHIL, stamp: state.stamp } : null);
  const accounts: Accounts = {
    async prepare() {},
    async signIn(email, password) {
      if (options.failing) throw new Error('database down');
      return email.toLowerCase() === PHIL.email && password === 'secret' ? phil() : null;
    },
    hasOperator: options.operator ?? false,
    async operator() {
      if (options.failing) throw new Error('database down');
      return phil();
    },
    async activeUser(id, stamp, sid) {
      state.activeUserCalls += 1;
      if (options.failing) throw new Error('database down');
      return id === PHIL.id && state.active && stamp === state.stamp && !state.revoked.has(sid) ? PHIL : null;
    },
    async isRevoked(sid) {
      if (options.failing) throw new Error('database down');
      return state.revoked.has(sid);
    },
    async pendingUser(sid, complete) {
      if (options.failing) throw new Error('database down');
      if (state.revoked.has(sid)) return 'ended';
      const stamp = state.completed.get(sid);
      if (stamp !== undefined) return state.active && stamp === state.stamp ? PHIL : 'ended';
      if (!state.active) return 'no-operator';
      if (complete) state.completed.set(sid, state.stamp);
      return PHIL;
    },
    async revokeSession(sid) {
      if (options.failing) throw new Error('database down');
      state.revoked.add(sid);
    },
  };
  return { accounts, state };
}

test('email and password sign in a user, and /api/me says who', async (t) => {
  const { accounts } = fakeAccounts();
  const base = await serve(t, accounts);
  const resp = await post(base, { email: 'Phil@Example.com', password: 'secret' });
  assert.equal(resp.status, 200);
  assert.deepEqual(await resp.json(), { ok: true, user: PHIL });
  const cookie = cookieOf(resp);
  assert.equal((await get(base, '/api/protected', cookie)).status, 200);
  // No OPERATOR_EMAIL reaches this router, so no account is the admin (NEWS-445).
  assert.deepEqual(await (await get(base, '/api/me', cookie)).json(), { ok: true, user: PHIL, admin: false });
});

test('a wrong password and an unknown email get the same 401', async (t) => {
  const { accounts } = fakeAccounts();
  const base = await serve(t, accounts);
  const wrong = await post(base, { email: PHIL.email, password: 'nope' });
  const unknown = await post(base, { email: 'nobody@example.com', password: 'secret' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(await wrong.json(), await unknown.json());
  assert.equal(cookieOf(wrong), '');
});

test('email sign-in needs both fields, and answers 503 when accounts are off or down', async (t) => {
  const off = await serve(t);
  assert.equal((await post(off, { email: PHIL.email })).status, 400);
  assert.equal((await post(off, { email: '', password: 'secret' })).status, 400);
  const offResp = await post(off, { email: PHIL.email, password: 'secret' });
  assert.equal(offResp.status, 503);
  assert.match(((await offResp.json()) as { error: string }).error, /not set up/);

  const down = await serve(t, fakeAccounts({ failing: true }).accounts);
  const downResp = await post(down, { email: PHIL.email, password: 'secret' });
  assert.equal(downResp.status, 503);
});

test('a disabled account is signed out on its next request', async (t) => {
  const { accounts, state } = fakeAccounts();
  const base = await serve(t, accounts);
  const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  assert.equal((await get(base, '/api/protected', cookie)).status, 200);
  state.active = false;
  const refused = await get(base, '/api/protected', cookie);
  assert.equal(refused.status, 401);
  assert.deepEqual(refused.headers.getSetCookie(), [], 'a refusal leaves the cookie alone (NEWS-528)');
});

test('a new password signs out sessions made with the old one', async (t) => {
  const { accounts, state } = fakeAccounts();
  const base = await serve(t, accounts);
  const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  assert.equal((await get(base, '/api/protected', cookie)).status, 200);
  state.stamp = 'stamp-2';
  assert.equal((await get(base, '/api/protected', cookie)).status, 401);
  const fresh = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  assert.equal((await get(base, '/api/protected', fresh)).status, 200);
});

test('when the database is down, a signed session is trusted for that request', async (t) => {
  const healthy = fakeAccounts();
  const signIn = await serve(t, healthy.accounts);
  const cookie = cookieOf(await post(signIn, { email: PHIL.email, password: 'secret' }));
  const down = await serve(t, fakeAccounts({ failing: true }).accounts);
  assert.equal((await get(down, '/api/protected', cookie)).status, 200);
  assert.equal((await get(down, '/api/me', cookie)).status, 503);
});

test('with accounts off, the MVP password signs in as before, with no user', async (t) => {
  const base = await serve(t);
  assert.equal((await post(base, { password: 'wrong' })).status, 401);
  const resp = await post(base, { password: 'pw' });
  assert.equal(resp.status, 200);
  assert.deepEqual(await resp.json(), { ok: true }, 'the answer is unchanged');
  const cookie = cookieOf(resp);
  assert.equal((await get(base, '/api/protected', cookie)).status, 200);
  // Accounts off: the MVP password is the operator's, so this session is the admin (NEWS-445).
  assert.deepEqual(await (await get(base, '/api/me', cookie)).json(), { ok: true, user: null, admin: true });
});

test('the MVP password signs in as the operator account when OPERATOR_EMAIL names one', async (t) => {
  const { accounts, state } = fakeAccounts({ operator: true });
  const base = await serve(t, accounts);
  const resp = await post(base, { password: 'pw' });
  assert.equal(resp.status, 200);
  assert.deepEqual(await resp.json(), { ok: true, user: PHIL });
  // It reads as the operator, and does not write a private story (NEWS-343).
  assert.deepEqual(await (await get(base, '/api/me', cookieOf(resp))).json(), {
    ok: true,
    user: PHIL,
    passwordOnly: true,
    admin: false,
  });

  state.active = false;
  const refused = await post(base, { password: 'pw' });
  assert.equal(refused.status, 401);
  assert.match(((await refused.json()) as { error: string }).error, /Operator account is missing or disabled/);
});

test('with OPERATOR_EMAIL set but the database down, the MVP password signs in with no user', async (t) => {
  const base = await serve(t, fakeAccounts({ operator: true, failing: true }).accounts);
  const resp = await post(base, { password: 'pw' });
  assert.equal(resp.status, 200);
  assert.deepEqual(await resp.json(), { ok: true });
  assert.equal((await get(base, '/api/protected', cookieOf(resp))).status, 200, 'trusted while down');
});

test('a session made while the operator lookup failed becomes the operator once the database is back', async (t) => {
  const down = await serve(t, fakeAccounts({ operator: true, failing: true }).accounts);
  const cookie = cookieOf(await post(down, { password: 'pw' }));

  const healthy = await serve(t, fakeAccounts({ operator: true }).accounts);
  const upgraded = await get(healthy, '/api/protected', cookie);
  assert.equal(upgraded.status, 200);
  assert.deepEqual(upgraded.headers.getSetCookie(), [], 'the server keeps the account; the cookie stays (NEWS-535)');
  assert.deepEqual(await (await get(healthy, '/api/me', cookie)).json(), {
    ok: true,
    user: PHIL,
    passwordOnly: true,
    admin: false,
  });

  const disabled = fakeAccounts({ operator: true });
  disabled.state.active = false;
  const refusing = await serve(t, disabled.accounts);
  assert.equal((await get(refusing, '/api/protected', cookie)).status, 401);
});

test('/api/me reuses the account the guard checked', async (t) => {
  const { accounts, state } = fakeAccounts();
  const base = await serve(t, accounts);
  const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  state.activeUserCalls = 0;
  assert.equal((await get(base, '/api/me', cookie)).status, 200);
  assert.equal(state.activeUserCalls, 1);
});

test('a password sign-in after an account sign-in drops the old user', async (t) => {
  const { accounts } = fakeAccounts();
  const base = await serve(t, accounts);
  const first = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  const second = await post(base, { password: 'pw' }, first);
  assert.deepEqual(await (await get(base, '/api/me', cookieOf(second))).json(), {
    ok: true,
    user: null,
    admin: false,
  });
});

test('openAccounts leaves accounts off when Postgres is not configured', () => {
  const logs: string[] = [];
  const accounts = openAccounts({}, { log: (m) => logs.push(m), warn: (m) => logs.push(m) });
  assert.equal(accounts, undefined);
  assert.match(logs.join('\n'), /User accounts off \(POSTGRES_PASSWORD is required\)/);
});

/** A pool whose every connection fails, and the config it was opened with. */
function unreachablePool() {
  const seen: { config?: PoolConfig; connects: number } = { connects: 0 };
  const createPool = (config: PoolConfig) => {
    seen.config = config;
    return {
      on: () => undefined,
      connect: async () => {
        seen.connects += 1;
        throw new Error('connect ECONNREFUSED');
      },
    } as unknown as Pool;
  };
  return { seen, createPool };
}

test('openAccounts keeps the server up when the database cannot be reached', async () => {
  const { seen, createPool } = unreachablePool();
  const logs: string[] = [];
  const warnings: string[] = [];
  const accounts = openAccounts(
    { POSTGRES_PASSWORD: 'x', POSTGRES_HOST: 'db.invalid' },
    { createPool, log: (m) => logs.push(m), warn: (m) => warnings.push(m) },
  );
  assert.ok(accounts, 'accounts are on: Postgres is configured');
  assert.ok(seen.config?.connectionTimeoutMillis, 'a connection attempt cannot wait forever');
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(warnings.join('\n'), /database is not ready \(connect ECONNREFUSED\); sign-in will retry/);
  await assert.rejects(accounts.signIn(PHIL.email, 'secret'), /ECONNREFUSED/);
});

test('a database that fails after a good start is also fast-failed until the retry wait', async (t) => {
  const pool = store(t);
  await ensureDashboardSchema(pool);
  let clock = 2_000_000;
  let calls = 0;
  let broken = false;
  const flaky = {
    query: (...args: Parameters<Pool['query']>) => {
      calls += 1;
      if (broken) return Promise.reject(new Error('connection timeout'));
      return (pool.query as (...a: unknown[]) => unknown)(...args);
    },
    connect: () => pool.connect(),
  } as unknown as Pool;
  const accounts = createAccounts(flaky, {}, () => clock);
  assert.equal(await accounts.activeUser(randomUUID(), 's', SID), null);
  broken = true;
  calls = 0;
  await assert.rejects(accounts.activeUser('u', 's', SID), /connection timeout/);
  await assert.rejects(accounts.activeUser('u', 's', SID), /connection timeout/);
  await assert.rejects(accounts.signIn(PHIL.email, 'secret'), /connection timeout/);
  assert.equal(calls, 1, 'one attempt, then fail fast');
  clock += PREPARE_RETRY_MS;
  broken = false;
  assert.equal(await accounts.activeUser(randomUUID(), 's', SID), null);
});

test('after a failed prepare, calls fail fast until the retry wait has passed', async () => {
  const { seen, createPool } = unreachablePool();
  let clock = 1_000_000;
  const accounts = createAccounts(createPool({}), {}, () => clock);
  await assert.rejects(accounts.prepare(), /ECONNREFUSED/);
  await assert.rejects(accounts.prepare(), /ECONNREFUSED/);
  await assert.rejects(accounts.activeUser('u', 's', SID), /ECONNREFUSED/);
  assert.equal(seen.connects, 1, 'no new attempt inside the wait');
  clock += PREPARE_RETRY_MS;
  await assert.rejects(accounts.prepare(), /ECONNREFUSED/);
  assert.equal(seen.connects, 2);
});

// ---------- a database that stops answering (NEWS-499) ----------

/** The slack on top of a check's limit before a test calls it a hang. */
const MARGIN_MS = 700;

async function elapsed<T>(work: Promise<T>): Promise<{ result: T; ms: number }> {
  const start = performance.now();
  const result = await work;
  return { result, ms: performance.now() - start };
}

/**
 * A pool on the test database through a TCP relay. While `stalled` is true the
 * relay still accepts connections, but passes on none of what Postgres answers.
 */
async function stallablePool(t: TestContext) {
  const url = new URL(process.env.INFORMED_NEWS_TEST_DATABASE_URL ?? '');
  const target = { host: url.hostname, port: Number(url.port || 5432) };
  const relay = { stalled: false };
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    const upstream = connectTcp(target);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => {
        sockets.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.on('data', (chunk) => upstream.write(chunk));
    upstream.on('data', (chunk) => {
      if (!relay.stalled) client.write(chunk);
    });
  });
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  url.hostname = '127.0.0.1';
  url.port = String((server.address() as AddressInfo).port);
  const pool = new Pool({ connectionString: url.href, connectionTimeoutMillis: 3_000 });
  pool.on('error', () => undefined);
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    server.close();
    await pool.end();
  });
  return { pool, relay };
}

/** The real pool, but the account check's own query (by id) sleeps in Postgres instead of answering. */
function sleepingCheckPool(pool: Pool, connect: () => Promise<unknown> = () => pool.connect()): Pool {
  return {
    query: (query: string | (QueryConfig & { query_timeout?: number }), values?: unknown[]) => {
      const text = typeof query === 'string' ? query : query.text;
      if (!/^SELECT .* FROM users WHERE id = \$1$/s.test(text)) return pool.query(query, values);
      const limit = typeof query === 'string' ? undefined : query.query_timeout;
      return pool.query({ text: 'SELECT pg_sleep(5)', query_timeout: limit } as QueryConfig);
    },
    connect,
  } as unknown as Pool;
}

async function newReader(pool: Pool, password: string): Promise<{ id: string; email: string }> {
  await ensureDashboardSchema(pool);
  const email = `reader-${randomUUID()}@example.com`;
  return createUser(pool, { email, displayName: 'Reader', passwordHash: await hashPassword(password) });
}

test('a database that stops answering holds a signed-in request no longer than the limit (NEWS-499)', async (t) => {
  const limit = 1_000;
  const { pool, relay } = await stallablePool(t);
  const { id, email } = await newReader(pool, 'old password 1');
  let clock = 3_000_000;
  const base = await serveApp(t, createAccounts(pool, {}, () => clock, limit));
  const signIn = async (password: string) => cookieOf(await post(base, { email, password }));
  const cookie = await signIn('old password 1');
  const within = (path: string, ms: number) =>
    fetch(`${base}${path}`, { headers: { cookie }, signal: AbortSignal.timeout(ms) });

  relay.stalled = true;
  // The account could not be checked: the same 503 as when the database is down.
  assert.equal((await within('/api/me', limit + MARGIN_MS)).status, 503);
  // The breaker is open, so the next one does not wait at all.
  const next = await elapsed(within('/api/me', limit + MARGIN_MS));
  assert.equal(next.result.status, 503);
  assert.ok(next.ms < limit, `answered in ${next.ms} ms`);

  clock += PREPARE_RETRY_MS;
  const overviewResp = await within('/api/brief/overview', limit + MARGIN_MS);
  assert.equal(((await overviewResp.json()) as Overview).signedIn, true, 'the signed session is trusted');

  // Postgres answers again. No connection that was cut off mid-query is used again.
  relay.stalled = false;
  clock += PREPARE_RETRY_MS;
  await assertSignedIn(base, cookie);
  await setUserPasswordHash(pool, id, await hashPassword('new password 22'));
  assert.equal((await get(base, '/api/me', cookie)).status, 401, 'a session from before a password change');
  const fresh = await signIn('new password 22');
  assert.equal((await get(base, '/api/me', fresh)).status, 200);
  await disableUser(pool, id);
  assert.equal((await get(base, '/api/me', fresh)).status, 401, 'a disabled account');
});

test('a session with no account is checked inside the same limit and breaker (NEWS-371)', async (t) => {
  const limit = 1_000;
  const { pool, relay } = await stallablePool(t);
  await ensureDashboardSchema(pool);
  const accounts = createAccounts(pool, {}, () => 3_000_000, limit);
  // An unknown email waits for the decoy hash, so its work does not slow the check below on a busy machine.
  assert.equal(await accounts.signIn('nobody@example.com', 'x'), null);
  assert.equal(await accounts.isRevoked(SID), false);

  relay.stalled = true;
  const outcome = () =>
    Promise.race([
      accounts.isRevoked(SID).then(() => 'answered', () => 'gave up'),
      new Promise((resolve) => setTimeout(resolve, limit + MARGIN_MS, 'still waiting').unref()),
    ]);
  assert.equal(await outcome(), 'gave up');
  const next = await elapsed(outcome());
  assert.equal(next.result, 'gave up');
  assert.ok(next.ms < limit, `the breaker is open, yet it took ${next.ms} ms`);
});

test('a crowd of stalled checks leaves connections for sign-in, and gives its own back (NEWS-499)', async (t) => {
  const limit = 1_500;
  const pool = store(t);
  const { id, email } = await newReader(pool, 'correct horse');
  const accounts = createAccounts(sleepingCheckPool(pool), { OPERATOR_EMAIL: email }, Date.now, limit);
  await accounts.prepare();
  const crowd = Array.from({ length: 40 }, () => elapsed(accounts.activeUser(id, 's', SID).catch((err: unknown) => err)));
  let settled = 0;
  for (const check of crowd) void check.then(() => (settled += 1));

  // The same lookup as an email sign-in, without the time bcrypt takes.
  assert.equal((await accounts.operator())?.user.id, id);
  assert.equal(settled, 0, 'sign-in did not have to wait for the stalled checks');

  for (const { result, ms } of await Promise.all(crowd)) {
    assert.ok(result instanceof Error, 'a check that gives up throws');
    assert.ok(ms < limit + MARGIN_MS, `gave up in ${ms} ms`);
  }
  // Every connection that was busy with a stalled check is gone, and the pool works in full.
  // Well before the 5 seconds a stalled query sleeps, so none of them ended by itself.
  const held = () => pool.totalCount - pool.idleCount;
  const deadline = performance.now() + 2_000;
  while (held() > 0 && performance.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(held(), 0, 'no connection is still held');
  const answers = await Promise.all(Array.from({ length: 10 }, () => pool.query('SELECT 1 AS one')));
  for (const { rows } of answers) assert.deepEqual(rows, [{ one: 1 }]);
  assert.equal(pool.waitingCount, 0);
});

test('the turns of checks that gave up are free again after the wait (NEWS-499)', async (t) => {
  const pool = store(t);
  const { id, email } = await newReader(pool, 'correct horse');
  let clock = 4_000_000;
  let stalled = true;
  const sleeping = sleepingCheckPool(pool);
  const switching = {
    query: (...args: unknown[]) =>
      ((stalled ? sleeping : pool).query as (...a: unknown[]) => unknown).apply(stalled ? sleeping : pool, args),
    connect: () => pool.connect(),
  } as unknown as Pool;
  const accounts = createAccounts(switching, {}, () => clock, 1_000);
  const signed = await accounts.signIn(email, 'correct horse');
  assert.ok(signed);
  for (let round = 0; round < 2; round += 1) {
    await Promise.all(Array.from({ length: 30 }, () => assert.rejects(accounts.activeUser(id, signed.stamp, SID))));
    clock += PREPARE_RETRY_MS;
  }
  stalled = false;
  const users = await Promise.all(Array.from({ length: 30 }, () => accounts.activeUser(id, signed.stamp, SID)));
  assert.ok(users.every((user) => user?.id === id));
});

test('a pause in this process is not a database that stopped answering: a disabled account stays out (NEWS-499)', async (t) => {
  const limit = 300;
  const pool = store(t);
  const { id, email } = await newReader(pool, 'correct horse');
  let pauses = 0;
  // Postgres answers 50 ms into the check, while this process is paused past the limit.
  const pausing = {
    query: (query: QueryConfig, values?: unknown[]) => {
      if (!/ FROM users WHERE id = \$1$/.test(query.text)) return pool.query(query, values);
      const text = `WITH pause AS (SELECT pg_sleep(0.05)) SELECT found.* FROM (${query.text}) AS found, pause`;
      setImmediate(() => {
        pauses += 1;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, limit * 2);
      });
      return pool.query({ ...query, text }, values);
    },
    connect: () => pool.connect(),
  } as unknown as Pool;
  const accounts = createAccounts(pausing, {}, Date.now, limit);
  const signed = await accounts.signIn(email, 'correct horse');
  assert.ok(signed);
  await disableUser(pool, id);
  assert.equal(await accounts.activeUser(id, signed.stamp, SID), null, 'refused, not "the database cannot be reached"');
  assert.equal(await accounts.activeUser(id, signed.stamp, SID), null, 'and the breaker is still closed');
  assert.equal(pauses, 2);
});

test('the limit is for the whole check: waiting for the schema counts too (NEWS-499)', async (t) => {
  const limit = 1_000;
  const pool = store(t);
  const slow = sleepingCheckPool(pool, async () => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    return pool.connect();
  });
  const accounts = createAccounts(slow, {}, Date.now, limit);
  const { ms } = await elapsed(assert.rejects(accounts.activeUser(randomUUID(), 's', SID)));
  assert.ok(ms > limit - 50 && ms < 1_500, `gave up in ${ms} ms`);
});

test('a slow schema step completes, and a check that gave up on it opens the breaker only for the usual wait (NEWS-499)', async (t) => {
  const limit = 200;
  const pool = store(t);
  const { id, email } = await newReader(pool, 'correct horse');
  let clock = 5_000_000;
  let connects = 0;
  let letThrough = () => {};
  const gate = new Promise<void>((resolve) => (letThrough = resolve));
  const slow = {
    query: pool.query.bind(pool),
    connect: async () => {
      connects += 1;
      await gate;
      return pool.connect();
    },
  } as unknown as Pool;
  const accounts = createAccounts(slow, {}, () => clock, limit);
  const startup = accounts.prepare();
  const waitingSignIn = accounts.signIn(email, 'correct horse');

  const gaveUp = await elapsed(assert.rejects(accounts.activeUser(id, 's', SID), /account check/));
  assert.ok(gaveUp.ms < limit + MARGIN_MS, `gave up in ${gaveUp.ms} ms`);
  await assert.rejects(accounts.activeUser(id, 's', SID), /account check/);

  // Part of the wait passes, then the schema step ends. That does not start the wait again.
  clock += PREPARE_RETRY_MS - 1;
  letThrough();
  await startup;
  await assert.rejects(waitingSignIn, /account check/, 'the breaker is still open');
  clock += 1;
  assert.equal((await accounts.signIn(email, 'correct horse'))?.user.id, id);
  assert.equal(connects, 1, 'one schema step, never cut short or started again');
});

test('a failure that comes after a check gave up is neither unhandled nor a second wait (NEWS-499)', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (err: unknown) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  try {
    let clock = 6_000_000;
    let failLate = (_err: Error) => {};
    let queries = 0;
    const pool = {
      connect: async () => ({ query: async () => ({ rows: [{ version: 1_000 }] }), release: () => undefined }),
      query: () => {
        queries += 1;
        return new Promise((_resolve, reject) => (failLate = reject));
      },
    } as unknown as Pool;
    const accounts = createAccounts(pool, {}, () => clock, 100);
    await assert.rejects(accounts.activeUser('u', 's', SID), /account check/);
    clock += PREPARE_RETRY_MS - 1;
    failLate(new Error('late'));
    await new Promise((resolve) => setImmediate(resolve));
    clock += 1;
    await assert.rejects(accounts.activeUser('u', 's', SID), /account check/);
    assert.equal(queries, 2, 'the late failure did not start the wait again');
    failLate(new Error('late'));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

// Against the real store

function store(t: TestContext): Pool {
  const pool = testPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(() => pool.end());
  return pool;
}

test('real accounts: sign in with a bcrypt hash, refuse a disabled user, resolve the operator', async (t) => {
  const pool = store(t);
  await ensureDashboardSchema(pool);
  const email = `reader-${randomUUID()}@example.com`;
  const created = await createUser(pool, {
    email,
    displayName: 'Reader',
    passwordHash: await hashPassword('correct horse'),
  });
  const accounts = createAccounts(pool, { OPERATOR_EMAIL: email.toUpperCase() });
  const expected = { id: created.id, email, displayName: 'Reader' };

  const signed = await accounts.signIn(email.toUpperCase(), 'correct horse');
  assert.deepEqual(signed?.user, expected);
  assert.ok(signed && signed.stamp.length > 0 && !signed.stamp.includes('$2'));
  assert.equal(await accounts.signIn(email, 'wrong'), null);
  assert.equal(await accounts.signIn(`nobody-${randomUUID()}@example.com`, 'correct horse'), null);
  assert.equal(accounts.hasOperator, true);
  assert.deepEqual(await accounts.operator(), signed);
  assert.deepEqual(await accounts.activeUser(created.id, signed.stamp, SID), expected);
  assert.equal(await accounts.activeUser(created.id, 'other-stamp', SID), null);

  await setUserPasswordHash(pool, created.id, await hashPassword('battery staple'));
  assert.equal(await accounts.activeUser(created.id, signed.stamp, SID), null, 'old sessions end');
  const again = await accounts.signIn(email, 'battery staple');
  assert.ok(again && again.stamp !== signed.stamp);

  await disableUser(pool, created.id);
  assert.equal(await accounts.signIn(email, 'battery staple'), null);
  assert.equal(await accounts.operator(), null);
  assert.equal(await accounts.activeUser(created.id, again.stamp, SID), null);

  const noOperator = createAccounts(pool, {});
  assert.equal(noOperator.hasOperator, false);
  assert.equal(await noOperator.operator(), null);
});

// ---------- change my password (NEWS-448) ----------

async function changePassword(base: string, cookie: string, body: unknown): Promise<Response> {
  return fetch(`${base}/api/me/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}

async function reader(t: TestContext, options: AuthRouterOptions = {}) {
  const pool = store(t);
  await ensureDashboardSchema(pool);
  const email = `reader-${randomUUID()}@example.com`;
  await createUser(pool, { email, displayName: 'Reader', passwordHash: await hashPassword('old password 1') });
  const base = await serve(t, createAccounts(pool, {}), options);
  const signIn = async (password: string) => post(base, { email, password });
  const here = cookieOf(await signIn('old password 1'));
  const elsewhere = cookieOf(await signIn('old password 1'));
  return { base, signIn, here, elsewhere };
}

test('POST /api/me/password changes the password: this session stays, the others end (NEWS-448)', async (t) => {
  const r = await reader(t);
  const resp = await changePassword(r.base, r.here, { currentPassword: 'old password 1', newPassword: 'new password 22' });
  assert.equal(resp.status, 200);
  assert.deepEqual(await resp.json(), { ok: true });
  // The answer re-stamps this session, so use its new cookie when it sends one.
  const kept = cookieOf(resp) || r.here;
  assert.equal((await get(r.base, '/api/protected', kept)).status, 200, 'this device stays signed in');
  assert.equal((await get(r.base, '/api/protected', r.elsewhere)).status, 401, 'other devices are signed out');
  assert.equal((await r.signIn('old password 1')).status, 401);
  assert.equal((await r.signIn('new password 22')).status, 200);
});

test('a wrong current password is 403 and changes nothing (NEWS-448)', async (t) => {
  const r = await reader(t);
  const resp = await changePassword(r.base, r.here, { currentPassword: 'not it', newPassword: 'new password 22' });
  assert.equal(resp.status, 403);
  assert.equal(((await resp.json()) as { ok: boolean }).ok, false);
  assert.equal((await get(r.base, '/api/protected', r.here)).status, 200, 'not signed out');
  assert.equal((await get(r.base, '/api/protected', r.elsewhere)).status, 200);
  assert.equal((await r.signIn('old password 1')).status, 200);
});

test('a new password under 12 characters is 422, and a missing field is 400; nothing changes (NEWS-448)', async (t) => {
  const r = await reader(t);
  const short = await changePassword(r.base, r.here, { currentPassword: 'old password 1', newPassword: 'short' });
  assert.equal(short.status, 422);
  assert.match(((await short.json()) as { error: string }).error, /12 characters/);
  assert.equal((await changePassword(r.base, r.here, { newPassword: 'new password 22' })).status, 400);
  assert.equal((await changePassword(r.base, r.here, { currentPassword: 'old password 1' })).status, 400);
  assert.equal((await r.signIn('old password 1')).status, 200);
});

test('wrong current passwords count against the sign-in limit: 429 once it is reached (NEWS-448)', async (t) => {
  const limiter = createSignInLimiter({ perIp: 100, perAccount: 2, windowMs: 60_000, maxKeys: 100 });
  const r = await reader(t, { signInLimiter: limiter });
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await changePassword(r.base, r.here, { currentPassword: 'nope', newPassword: 'new password 22' })).status, 403);
  }
  const limited = await changePassword(r.base, r.here, { currentPassword: 'old password 1', newPassword: 'new password 22' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await get(r.base, '/api/protected', r.elsewhere)).status, 200, 'nothing changed');
});

test('a session with no account is 403; signed out is 401 (NEWS-448)', async (t) => {
  const pool = store(t);
  await ensureDashboardSchema(pool);
  const base = await serve(t, createAccounts(pool, {}));
  const passwordOnly = cookieOf(await post(base, { password: 'pw' }));
  assert.equal((await changePassword(base, passwordOnly, { currentPassword: 'pw', newPassword: 'new password 22' })).status, 403);
  assert.equal((await changePassword(base, '', { currentPassword: 'x', newPassword: 'new password 22' })).status, 401);
});

test('with the account check down, changing the password is 503, not "sign in with your email" (NEWS-448)', async (t) => {
  const healthy = fakeAccounts();
  const signIn = await serve(t, healthy.accounts);
  const cookie = cookieOf(await post(signIn, { email: PHIL.email, password: 'secret' }));
  const down = await serve(t, fakeAccounts({ failing: true }).accounts);
  const resp = await changePassword(down, cookie, { currentPassword: 'secret', newPassword: 'new password 22' });
  assert.equal(resp.status, 503);
});

test('the MVP-password sign-in cannot change the operator account\'s password, even with it (NEWS-448)', async (t) => {
  const pool = store(t);
  await ensureDashboardSchema(pool);
  const email = `operator-${randomUUID()}@example.com`;
  await createUser(pool, { email, displayName: 'Operator', passwordHash: await hashPassword('old password 1') });
  const base = await serve(t, createAccounts(pool, { OPERATOR_EMAIL: email }));
  const passwordOnly = cookieOf(await post(base, { password: 'pw' }));
  assert.equal((await get(base, '/api/protected', passwordOnly)).status, 200, 'signed in as the operator');
  const resp = await changePassword(base, passwordOnly, { currentPassword: 'old password 1', newPassword: 'new password 22' });
  assert.equal(resp.status, 403);
  assert.equal((await post(base, { email, password: 'old password 1' })).status, 200, 'nothing changed');
});

// ---------- signed-in state on the public overview (NEWS-256), and the Brief signed out (NEWS-365) ----------

/** The whole app, as index.ts builds it, with one story and one topic that has keywords. `empty`: no stories, so the fixture Brief. */
async function serveApp(t: TestContext, accounts?: Accounts, empty = false, extra: CreateAppDeps = {}): Promise<string> {
  const at = '2026-09-30T10:00:00.000Z';
  const article: Article = {
    id: 'a1',
    title: 'Headline',
    sourceKind: 'rss',
    canonicalUrl: 'https://news.example/a1',
    citations: [],
    publisherUrl: 'https://news.example/a1',
    publisherDomain: 'news.example',
    handle: null,
    publishedAt: at,
    snippet: '',
    bodyText: null,
    bodyStatus: 'unavailable',
    publisherTitle: null,
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
    clusterId: null,
    fetchedAt: at,
    classification: null,
    classifiedAt: null,
    classifyError: null,
  };
  const app = createApp({
    accounts,
    readArticles: async () => (empty ? [] : [article]),
    readTriage: async () => ({ records: {}, updatedAt: null }),
    readTopics: async () => ({
      topics: [
        {
          id: 'iran',
          name: 'Iran',
          kind: 'desired',
          level: 'core',
          description: '',
          keywords: ['hormuz'],
          searchQuery: 'iran',
          sections: [],
          notes: '',
          createdAt: at,
          updatedAt: at,
        },
      ],
      updatedAt: null,
    }),
    readMuteRules: async () => ({ rules: [], updatedAt: null }),
    readBriefSeen: async () => ({ seen: {}, updatedAt: null }),
    readBriefSummaries: async () => ({ summaries: {}, updatedAt: null }),
    readBriefFullStories: async () => ({ fullStories: {}, updatedAt: null }),
    readMeta: async () => ({ lastFetchAt: null, lastError: null }),
    readBriefMembership: async () => ({ acceptedClusterIds: [], updatedAt: null }),
    now: () => new Date('2026-09-30T12:00:00.000Z'),
    ...extra,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type Overview = { signedIn: boolean; topics?: { topicId: string; keywords: string[] }[] };

/** GET the public overview: always 200, and it never writes the session cookie. */
async function overview(base: string, cookie = ''): Promise<Overview> {
  const resp = await get(base, '/api/brief/overview', cookie);
  assert.equal(resp.status, 200);
  assert.deepEqual(resp.headers.getSetCookie(), [], 'a public read leaves the cookie alone');
  assert.equal(resp.headers.get('cache-control'), 'private, no-store');
  return (await resp.json()) as Overview;
}

async function assertSignedIn(base: string, cookie: string): Promise<void> {
  const body = await overview(base, cookie);
  assert.equal(body.signedIn, true);
  assert.deepEqual(body.topics?.map((topic) => topic.keywords), [['hormuz']]);
}

/** The whole signed-out overview: the version and nothing about topics, counts, stories or runs (NEWS-365). */
const SIGNED_OUT_OVERVIEW = { ok: true, version: readAppVersion(), signedIn: false };

/** One address per Brief route that needs a session. A test below checks that none is missing. */
const SESSION_BRIEF_ROUTES: Record<string, string[]> = {
  '/batches/latest': ['/api/batches/latest'],
  '/batches/:batchId/categories/:categoryId/stories': [
    '/api/batches/latest/categories/world/stories?limit=12',
    '/api/batches/owned-latest/categories/world/stories',
    '/api/batches/latest/categories/nope/stories',
  ],
  '/batches/:batchId/categories': ['/api/batches/latest/categories', '/api/batches/owned-latest/categories'],
  '/batches/:batchId/claims': ['/api/batches/latest/claims', '/api/batches/owned-latest/claims'],
  '/categories/metadata': ['/api/categories/metadata'],
  '/chaos/history': ['/api/chaos/history?days=7'],
  '/batches/:batchId/chaos': ['/api/batches/latest/chaos'],
  // `login` and `logout` are the names the guard lets through under /api: not as batch ids.
  '/batches/:batchId': ['/api/batches/owned-latest', '/api/batches/nope', '/api/batches/login', '/api/batches/logout'],
};

/** Reads as a visitor with no cookie does: the bare overview, and every other Brief route refused by the guard. */
async function assertSignedOut(base: string, cookie: string): Promise<void> {
  assert.deepEqual(await overview(base, cookie), SIGNED_OUT_OVERVIEW);
  await assertBriefRefused(base, cookie);
}

async function assertBriefRefused(base: string, cookie: string): Promise<void> {
  for (const path of Object.values(SESSION_BRIEF_ROUTES).flat()) {
    const resp = await get(base, path, cookie);
    assert.equal(resp.status, 401, path);
    assert.deepEqual(await resp.json(), { ok: false, error: 'Unauthorized' }, path);
  }
}

test('signed out, the Brief routes answer 401 and the overview says only the version (NEWS-365)', async (t) => {
  for (const accounts of [undefined, fakeAccounts().accounts]) {
    await assertSignedOut(await serveApp(t, accounts), '');
    // An empty store answers the fixture story when signed in; signed out it is refused the same way.
    await assertSignedOut(await serveApp(t, accounts, true), '');
  }
});

test('a cookie that only claims to be signed in, with no valid signature, is signed out (NEWS-365)', async (t) => {
  const flag = Buffer.from(JSON.stringify({ authenticated: true })).toString('base64');
  const base = await serveApp(t, fakeAccounts().accounts);
  await assertSignedOut(base, `mvp_session=${flag}`);
  // A wrong signature is dropped by the session middleware, so this one is read here, not by `overview`.
  const badSignature = `mvp_session=${flag}; mvp_session.sig=nope`;
  assert.deepEqual(await (await get(base, '/api/brief/overview', badSignature)).json(), SIGNED_OUT_OVERVIEW);
  await assertBriefRefused(base, badSignature);
});

test('signed in, the Brief routes answer as before (NEWS-365)', async (t) => {
  for (const empty of [false, true]) {
    const base = await serveApp(t, fakeAccounts().accounts, empty);
    const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
    for (const path of Object.values(SESSION_BRIEF_ROUTES).flat()) {
      const missing = /nope|log(in|out)|\/chaos$/.test(path);
      assert.equal((await get(base, path, cookie)).status, missing ? 404 : 200, path);
    }
  }
});

test('every route of the session Brief router is in the signed-out checks (NEWS-365)', () => {
  const paths = createKiteBriefRouter().stack.map((layer) => layer.route?.path);
  assert.deepEqual([...paths].sort(), Object.keys(SESSION_BRIEF_ROUTES).sort());
});

// ---------- the Brief's session-only answers are private to caches (NEWS-507) ----------

const PRIVATE_TO_CACHES = 'private, no-cache';

/** GET with If-None-Match. fetch() adds `Cache-Control: no-cache` to one of these, which turns the 304 off. */
function getIfNoneMatch(base: string, path: string, cookie: string, etag: string) {
  return new Promise<{ status?: number; cacheControl?: string; body: string }>((resolve, reject) => {
    httpGet(`${base}${path}`, { headers: { cookie, 'if-none-match': etag } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, cacheControl: res.headers['cache-control'], body }));
    }).on('error', reject);
  });
}

test('signed in, every Brief route is private to caches, on a 200, a 404 and a 304 (NEWS-507)', async (t) => {
  for (const empty of [false, true]) {
    const base = await serveApp(t, fakeAccounts().accounts, empty);
    const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
    for (const path of Object.values(SESSION_BRIEF_ROUTES).flat()) {
      const first = await get(base, path, cookie);
      assert.equal(first.headers.get('cache-control'), PRIVATE_TO_CACHES, `${first.status} ${path}`);
      // The empty store's fixture answers carry the time of the read, so their ETag is new each time.
      if (empty || first.status !== 200) continue;
      const etag = first.headers.get('etag');
      assert.ok(etag, path);
      assert.deepEqual(
        await getIfNoneMatch(base, path, cookie, etag),
        { status: 304, cacheControl: PRIVATE_TO_CACHES, body: '' },
        path,
      );
    }
  }
});

test('a Brief route that fails is private to caches too (NEWS-507)', async (t) => {
  const base = await serveApp(t, fakeAccounts().accounts, false, {
    readArticles: async () => { throw new Error('store down'); },
  });
  const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  for (const path of [
    '/api/batches/latest',
    '/api/batches/owned-latest',
    '/api/batches/latest/categories',
    '/api/batches/latest/categories/world/stories',
    '/api/batches/latest/claims',
  ]) {
    const resp = await get(base, path, cookie);
    assert.equal(resp.status, 500, path);
    assert.equal(resp.headers.get('cache-control'), PRIVATE_TO_CACHES, path);
  }
});

test('signed out, no shared cache may keep a Brief 401, and a known ETag gets no 304 (NEWS-507)', async (t) => {
  const { accounts, state } = fakeAccounts();
  const base = await serveApp(t, accounts);
  const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  const etags = new Map<string, string>();
  for (const path of Object.values(SESSION_BRIEF_ROUTES).flat()) {
    etags.set(path, (await get(base, path, cookie)).headers.get('etag') ?? '');
  }
  state.active = false;
  // No cookie, then the cookie of an account that has since been disabled.
  for (const signedOut of ['', cookie]) {
    for (const [path, etag] of etags) {
      const resp = await getIfNoneMatch(base, path, signedOut, etag);
      assert.equal(resp.status, 401, path);
      assert.equal(resp.cacheControl, PRIVATE_TO_CACHES, path);
    }
  }
});

test('the Brief cache header stays off every other route (NEWS-507)', async (t) => {
  const base = await serveApp(t, fakeAccounts().accounts);
  const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  const others: [path: string, signedIn: number, signedOut: number][] = [
    ['/api/me', 200, 401],
    ['/api/topics', 200, 401],
    ['/api/articles', 200, 401],
    ['/api/brief/membership', 200, 401],
    ['/api/categories', 404, 401],
    ['/api/chaos', 404, 401],
    ['/api/batchesx', 404, 401],
    ['/healthz', 200, 200],
  ];
  for (const [path, signedIn, signedOut] of others) {
    for (const [who, status] of [[cookie, signedIn], ['', signedOut]] as const) {
      const resp = await get(base, path, who);
      assert.equal(resp.status, status, path);
      assert.equal(resp.headers.get('cache-control'), null, `${status} ${path}`);
    }
  }
  // The overview keeps its own, stricter header, signed in and out.
  await overview(base, cookie);
  await overview(base);
});

test('public brief: an active account is signed in; a visitor costs no account check (NEWS-256)', async (t) => {
  const { accounts, state } = fakeAccounts();
  const base = await serveApp(t, accounts);
  const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  await assertSignedIn(base, cookie);
  assert.equal(state.activeUserCalls, 1);
  assert.equal((await overview(base)).signedIn, false);
  assert.equal(state.activeUserCalls, 1);
});

test('public brief: a disabled account gets the signed-out response (NEWS-256)', async (t) => {
  const { accounts, state } = fakeAccounts();
  const base = await serveApp(t, accounts);
  const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  state.active = false;
  await assertSignedOut(base, cookie);
  // The guard refuses the same session.
  const refused = await get(base, '/api/me', cookie);
  assert.equal(refused.status, 401);
  assert.deepEqual(refused.headers.getSetCookie(), []);
});

test('public brief: a session whose stamp is out of date is signed out (NEWS-256)', async (t) => {
  const { accounts, state } = fakeAccounts();
  const base = await serveApp(t, accounts);
  const cookie = cookieOf(await post(base, { email: PHIL.email, password: 'secret' }));
  state.stamp = 'stamp-2';
  await assertSignedOut(base, cookie);
});

test('public brief, real accounts: a session from before a disable stays signed out after a re-enable (NEWS-256)', async (t) => {
  const pool = store(t);
  await ensureDashboardSchema(pool);
  const email = `reader-${randomUUID()}@example.com`;
  const { id } = await createUser(pool, { email, displayName: 'Reader', passwordHash: await hashPassword('old password 1') });
  const base = await serveApp(t, createAccounts(pool, {}));
  const signIn = async (password: string) => cookieOf(await post(base, { email, password }));

  const before = await signIn('old password 1');
  await assertSignedIn(base, before);
  await disableUser(pool, id);
  await assertSignedOut(base, before);
  await enableUser(pool, id);
  await assertSignedOut(base, before);

  const fresh = await signIn('old password 1');
  await assertSignedIn(base, fresh);
  await setUserPasswordHash(pool, id, await hashPassword('new password 22'));
  await assertSignedOut(base, fresh);
});

test('public brief: with accounts off, the session cookie decides (NEWS-256)', async (t) => {
  const off = await serveApp(t);
  await assertSignedIn(off, cookieOf(await post(off, { password: 'pw' })));
  // A cookie from a time accounts were on is trusted too, as the guard trusts it.
  const on = await serveApp(t, fakeAccounts().accounts);
  await assertSignedIn(off, cookieOf(await post(on, { email: PHIL.email, password: 'secret' })));
});

test('public brief: with accounts on, a session that names no account is signed in, as the guard lets it through (NEWS-256)', async (t) => {
  const { accounts, state } = fakeAccounts();
  const base = await serveApp(t, accounts);
  await assertSignedIn(base, cookieOf(await post(base, { password: 'pw' })));
  assert.equal(state.activeUserCalls, 0);
});

test('public brief: with the database down, a signed session is trusted and later reads do not wait on it (NEWS-256)', async (t) => {
  const healthy = await serveApp(t, fakeAccounts().accounts);
  const cookie = cookieOf(await post(healthy, { email: PHIL.email, password: 'secret' }));
  const { seen, createPool } = unreachablePool();
  const down = await serveApp(t, createAccounts(createPool({}), {}));
  await assertSignedIn(down, cookie);
  await assertSignedIn(down, cookie);
  assert.equal((await get(down, '/api/topics', cookie)).status, 200, 'the guard trusts it too');
  assert.equal(seen.connects, 1, 'one attempt, then the breaker fails fast');
});

test('public brief: a session waiting on its operator account is looked up, and only the guard completes it (NEWS-256)', async (t) => {
  const down = await serveApp(t, fakeAccounts({ operator: true, failing: true }).accounts);
  const pending = cookieOf(await post(down, { password: 'pw' }));
  await assertSignedIn(down, pending);

  const { accounts, state } = fakeAccounts({ operator: true });
  const healthy = await serveApp(t, accounts);
  await assertSignedIn(healthy, pending);
  assert.equal(state.completed.size, 0, 'a public read completes nothing');
  assert.equal((await get(healthy, '/api/me', pending)).status, 200);
  assert.equal(state.completed.size, 1, 'the guard does');

  const disabled = fakeAccounts({ operator: true });
  disabled.state.active = false;
  await assertSignedOut(await serveApp(t, disabled.accounts), pending);
});
