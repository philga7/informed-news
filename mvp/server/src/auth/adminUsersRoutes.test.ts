import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword, sessionStamp } from './accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { createStory, ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { setFollowState } from '../store/postgres/followStore.js';
import { markRead } from '../store/postgres/readMarkerStore.js';
import { createUser, disableUser, findUserByEmail, readUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

/** Admin accounts routes (NEWS-451): list, create, disable, re-enable, reset password. */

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

async function tryLogin(base: string, body: { password: string; email?: string }): Promise<{ status: number; cookie: string }> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  await resp.text();
  return {
    status: resp.status,
    cookie: resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; '),
  };
}

async function login(base: string, body: { password: string; email?: string }): Promise<string> {
  const { status, cookie } = await tryLogin(base, body);
  assert.equal(status, 200);
  return cookie;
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

type World = {
  pool: Pool;
  base: string;
  admin: UserRecord;
  reader: UserRecord;
  adminCookie: string;
  readerCookie: string;
};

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
    reader,
    adminCookie: await login(base, { email: admin.email, password: 'secret' }),
    readerCookie: await login(base, { email: reader.email, password: 'secret' }),
  };
}

const NOT_FOUND = { ok: false, error: 'not found' };

/** Every admin action, aimed at `target`. */
function everyAction(target: string): Array<[string, string, unknown]> {
  return [
    ['GET', '/api/admin/users', undefined],
    ['POST', '/api/admin/users', { email: `new-${randomUUID()}@example.com`, displayName: 'New' }],
    ['POST', `/api/admin/users/${target}/disable`, {}],
    ['POST', `/api/admin/users/${target}/enable`, {}],
    ['POST', `/api/admin/users/${target}/password`, {}],
  ];
}

test('a signed-in reader gets 404 from every admin route, and nothing changes', async (t) => {
  const w = await world(t);
  const before = await findUserByEmail(w.pool, w.admin.email);
  const countBefore = (await w.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
  for (const [method, path, body] of everyAction(w.admin.id)) {
    const res = await send(w.base, method, path, w.readerCookie, body);
    assert.equal(res.status, 404, `${method} ${path}`);
    assert.deepEqual(res.body, NOT_FOUND, `${method} ${path}`);
  }
  // Also for an id that does not exist: the same 404, so a reader learns nothing.
  const unknown = await send(w.base, 'POST', `/api/admin/users/${randomUUID()}/disable`, w.readerCookie, {});
  assert.deepEqual([unknown.status, unknown.body], [404, NOT_FOUND]);
  const afterAll = await findUserByEmail(w.pool, w.admin.email);
  assert.equal(afterAll?.disabledAt, null);
  assert.equal(afterAll?.passwordHash, before?.passwordHash);
  assert.equal((await w.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n, countBefore);
});

test('signed out is 401; a session with no account, or no OPERATOR_EMAIL, is 404', async (t) => {
  const w = await world(t);
  for (const [method, path, body] of everyAction(w.reader.id)) {
    const res = await send(w.base, method, path, '', body);
    assert.equal(res.status, 401, `${method} ${path}`);
  }

  // No OPERATOR_EMAIL: nobody is the admin, not even the account that would be.
  const none = await world(t, () => undefined);
  const noAccount = await login(none.base, { password: 'pw' });
  for (const cookie of [none.adminCookie, noAccount]) {
    for (const [method, path, body] of everyAction(none.reader.id)) {
      const res = await send(none.base, method, path, cookie, body);
      assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
    }
  }
  assert.equal((await readUser(none.pool, none.reader.id))?.disabledAt, null);
});

test('the admin check reads the account on each request: an admin whose email is no longer OPERATOR_EMAIL is 404', async (t) => {
  // OPERATOR_EMAIL names the admin in another case and with spaces; it still matches.
  const w = await world(t, (admin) => `  ${admin.email.toUpperCase()} `);
  assert.equal((await send(w.base, 'GET', '/api/admin/users', w.adminCookie)).status, 200);
  await w.pool.query('UPDATE users SET email = $2 WHERE id = $1', [w.admin.id, `moved-${randomUUID()}@example.com`]);
  const res = await send(w.base, 'GET', '/api/admin/users', w.adminCookie);
  assert.deepEqual([res.status, res.body], [404, NOT_FOUND]);
});

test('GET /api/admin/users lists every account with follow counts, and never a password hash', async (t) => {
  const w = await world(t);
  const disabled = await user(w.pool, 'gone');
  await disableUser(w.pool, disabled.id);
  const quiet = await user(w.pool, 'quiet');
  const story = await createStory(w.pool, TEST_WRITER, { role: 'hub', hubId: null, title: 'Watch', status: 'developing' });
  const other = await createStory(w.pool, TEST_WRITER, { role: 'hub', hubId: null, title: 'Other', status: 'developing' });
  await setFollowState(w.pool, w.reader.id, { kind: 'story', storyId: story.id }, 'follow');
  await setFollowState(w.pool, w.reader.id, { kind: 'story', storyId: other.id }, 'hide');
  await setFollowState(w.pool, w.reader.id, { kind: 'topic', topicId: 'courts' }, 'follow');
  // Only hides: not started, as the drawing says (no follows and no read place).
  const hider = await user(w.pool, 'hider');
  await setFollowState(w.pool, hider.id, { kind: 'story', storyId: other.id }, 'hide');
  // A read place alone counts as started, with no follows.
  await markRead(w.pool, quiet.id, { kind: 'cfp' }, new Date(Date.now() - 60_000).toISOString());

  const res = await send(w.base, 'GET', '/api/admin/users', w.adminCookie);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.ok, true);
  assert.doesNotMatch(res.text, /passwordHash|password_hash|\$2[aby]\$/);
  const byId = new Map<string, any>(res.body.users.map((row: any) => [row.id, row]));
  assert.equal(byId.size, 5);
  assert.deepEqual([byId.get(hider.id).follows, byId.get(hider.id).started], [{ stories: 0, topics: 0 }, false]);
  assert.deepEqual(byId.get(w.reader.id), {
    id: w.reader.id,
    email: w.reader.email,
    displayName: 'reader',
    createdAt: w.reader.createdAt,
    disabledAt: null,
    admin: false,
    follows: { stories: 1, topics: 1 },
    started: true,
  });
  assert.equal(byId.get(w.admin.id).admin, true);
  assert.deepEqual(byId.get(w.admin.id).follows, { stories: 0, topics: 0 });
  assert.equal(byId.get(w.admin.id).started, false);
  assert.match(byId.get(disabled.id).disabledAt, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(byId.get(quiet.id).follows, { stories: 0, topics: 0 });
  assert.equal(byId.get(quiet.id).started, true);
  // Oldest first, as the CLI lists them.
  const created = res.body.users.map((row: any) => row.createdAt as string);
  assert.deepEqual(created, [...created].sort());
});

test('POST /api/admin/users creates an account and returns its password once; it signs in with it', async (t) => {
  const w = await world(t);
  const email = `new-${randomUUID()}@example.com`;
  const made = await send(w.base, 'POST', '/api/admin/users', w.adminCookie, { email: ` ${email.toUpperCase()} `, displayName: ' Sam ' });
  assert.equal(made.status, 201, made.text);
  assert.doesNotMatch(made.text, /passwordHash|password_hash|\$2[aby]\$/);
  assert.equal(made.body.ok, true);
  assert.equal(made.body.user.email, email);
  assert.equal(made.body.user.displayName, 'Sam');
  assert.equal(made.body.user.disabledAt, null);
  assert.deepEqual(Object.keys(made.body.user).sort(), ['createdAt', 'disabledAt', 'displayName', 'email', 'id']);
  const password = made.body.password as string;
  assert.match(password, /^[A-Za-z0-9_-]{24}$/);
  // Stored as a bcrypt hash, not the password. fastBcrypt.test.ts holds the real cost at 12.
  const stored = await findUserByEmail(w.pool, email);
  assert.match(stored?.passwordHash ?? '', /^\$2[aby]\$/);
  assert.notEqual(stored?.passwordHash, password);
  await login(w.base, { email, password });

  // Each account gets its own password.
  const second = await send(w.base, 'POST', '/api/admin/users', w.adminCookie, { email: `two-${randomUUID()}@example.com`, displayName: 'Two' });
  assert.equal(second.status, 201);
  assert.notEqual(second.body.password, password);
});

test('POST /api/admin/users refuses a taken email (409) and bad input (400), and creates nothing', async (t) => {
  const w = await world(t);
  const count = async () => (await w.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n as number;
  const before = await count();
  const taken = await send(w.base, 'POST', '/api/admin/users', w.adminCookie, { email: w.reader.email.toUpperCase(), displayName: 'Again' });
  assert.equal(taken.status, 409, taken.text);
  assert.equal(taken.body.ok, false);
  assert.match(taken.body.error, /already exists/);
  for (const body of [
    {},
    { email: 'no-at-sign', displayName: 'X' },
    { email: `a-${randomUUID()}@example.com` },
    { email: `a-${randomUUID()}@example.com`, displayName: '   ' },
    { email: 42, displayName: 'X' },
    { email: `a-${randomUUID()}@example.com`, displayName: ['X'] },
  ]) {
    const res = await send(w.base, 'POST', '/api/admin/users', w.adminCookie, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.ok, false);
    assert.equal(res.body.password, undefined);
  }
  assert.equal(await count(), before);
});

test('disable signs the account out on its next request and stops sign-in; enable lets the old password in again', async (t) => {
  const w = await world(t);
  assert.equal((await send(w.base, 'GET', '/api/me', w.readerCookie)).status, 200);

  const disabled = await send(w.base, 'POST', `/api/admin/users/${w.reader.id}/disable`, w.adminCookie, {});
  assert.equal(disabled.status, 200, disabled.text);
  assert.doesNotMatch(disabled.text, /passwordHash|\$2[aby]\$/);
  assert.equal(disabled.body.ok, true);
  assert.equal(disabled.body.user.id, w.reader.id);
  assert.match(disabled.body.user.disabledAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal((await send(w.base, 'GET', '/api/me', w.readerCookie)).status, 401);
  assert.equal((await tryLogin(w.base, { email: w.reader.email, password: 'secret' })).status, 401);

  // Disabling again keeps the first time.
  const again = await send(w.base, 'POST', `/api/admin/users/${w.reader.id}/disable`, w.adminCookie, {});
  assert.equal(again.body.user.disabledAt, disabled.body.user.disabledAt);

  const enabled = await send(w.base, 'POST', `/api/admin/users/${w.reader.id}/enable`, w.adminCookie, {});
  assert.equal(enabled.status, 200, enabled.text);
  assert.doesNotMatch(enabled.text, /passwordHash|\$2[aby]\$/);
  assert.equal(enabled.body.user.disabledAt, null);
  assert.equal(enabled.body.password, undefined);
  const back = await login(w.base, { email: w.reader.email, password: 'secret' });
  assert.equal((await send(w.base, 'GET', '/api/me', back)).body.user.id, w.reader.id);
  // NEWS-466: the cookie from before the disable stays signed out after the enable.
  assert.equal((await send(w.base, 'GET', '/api/me', w.readerCookie)).status, 401);
});

test('re-enabling does not revive a session made before the disable; a fresh sign-in works (NEWS-466)', async (t) => {
  const w = await world(t);
  await send(w.base, 'POST', `/api/admin/users/${w.reader.id}/disable`, w.adminCookie, {});
  await send(w.base, 'POST', `/api/admin/users/${w.reader.id}/enable`, w.adminCookie, {});
  assert.equal((await send(w.base, 'GET', '/api/me', w.readerCookie)).status, 401);
  const fresh = await login(w.base, { email: w.reader.email, password: 'secret' });
  assert.equal((await send(w.base, 'GET', '/api/me', fresh)).status, 200);
  // A second disable and enable also ends the fresh one.
  await send(w.base, 'POST', `/api/admin/users/${w.reader.id}/disable`, w.adminCookie, {});
  await send(w.base, 'POST', `/api/admin/users/${w.reader.id}/enable`, w.adminCookie, {});
  assert.equal((await send(w.base, 'GET', '/api/me', fresh)).status, 401);
});

test('another account\'s disable leaves this account\'s sessions alone (NEWS-466)', async (t) => {
  const w = await world(t);
  const other = await user(w.pool, 'other');
  const otherCookie = await login(w.base, { email: other.email, password: 'secret' });
  await send(w.base, 'POST', `/api/admin/users/${other.id}/disable`, w.adminCookie, {});
  await send(w.base, 'POST', `/api/admin/users/${other.id}/enable`, w.adminCookie, {});
  assert.equal((await send(w.base, 'GET', '/api/me', otherCookie)).status, 401);
  assert.equal((await send(w.base, 'GET', '/api/me', w.readerCookie)).status, 200);
  assert.equal((await send(w.base, 'GET', '/api/admin/users', w.adminCookie)).status, 200);
});

test('at epoch 0 the session stamp is the one sessions already hold, so the rollout signs nobody out (NEWS-466)', () => {
  const hash = '$2b$10$abcdefghijklmnopqrstuuJ4N6Z8b0c2e4g6i8k0m2o4q6s8u0w2y';
  const before = createHash('sha256').update(hash).digest('base64url').slice(0, 22);
  assert.equal(sessionStamp(hash, 0), before);
  assert.notEqual(sessionStamp(hash, 1), before);
  assert.notEqual(sessionStamp(hash, 1), sessionStamp(hash, 2));
});

test('the admin cannot disable their own account (409); it stays active', async (t) => {
  const w = await world(t);
  const res = await send(w.base, 'POST', `/api/admin/users/${w.admin.id}/disable`, w.adminCookie, {});
  assert.equal(res.status, 409, res.text);
  assert.equal(res.body.ok, false);
  assert.equal((await readUser(w.pool, w.admin.id))?.disabledAt, null);
  assert.equal((await send(w.base, 'GET', '/api/admin/users', w.adminCookie)).status, 200);
});

test('POST …/password sets a new password, shown once; old sessions and the old password stop working', async (t) => {
  const w = await world(t);
  const before = await findUserByEmail(w.pool, w.reader.email);
  const reset = await send(w.base, 'POST', `/api/admin/users/${w.reader.id}/password`, w.adminCookie, {});
  assert.equal(reset.status, 200, reset.text);
  assert.doesNotMatch(reset.text, /passwordHash|\$2[aby]\$/);
  assert.equal(reset.body.ok, true);
  assert.equal(reset.body.user.id, w.reader.id);
  const password = reset.body.password as string;
  assert.match(password, /^[A-Za-z0-9_-]{24}$/);
  const after = await findUserByEmail(w.pool, w.reader.email);
  assert.notEqual(after?.passwordHash, before?.passwordHash);
  assert.match(after?.passwordHash ?? '', /^\$2[aby]\$/);

  assert.equal((await send(w.base, 'GET', '/api/me', w.readerCookie)).status, 401);
  assert.equal((await tryLogin(w.base, { email: w.reader.email, password: 'secret' })).status, 401);
  await login(w.base, { email: w.reader.email, password });
});

test('an id with no account is 404 for disable, enable and password, and changes nothing', async (t) => {
  const w = await world(t);
  const before = await findUserByEmail(w.pool, w.reader.email);
  for (const action of ['disable', 'enable', 'password']) {
    const res = await send(w.base, 'POST', `/api/admin/users/${randomUUID()}/${action}`, w.adminCookie, {});
    assert.equal(res.status, 404, action);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.password, undefined);
  }
  assert.deepEqual(await findUserByEmail(w.pool, w.reader.email), before);
});

test('the MVP password, signed in as the OPERATOR_EMAIL account, reads the list but changes nothing (403)', async (t) => {
  const w = await world(t);
  const passwordOnly = await login(w.base, { password: 'pw' });
  const list = await send(w.base, 'GET', '/api/admin/users', passwordOnly);
  assert.equal(list.status, 200, list.text);
  const before = await findUserByEmail(w.pool, w.reader.email);
  const count = (await w.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
  for (const [method, path, body] of everyAction(w.reader.id).slice(1)) {
    const res = await send(w.base, method, path, passwordOnly, body);
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.deepEqual(res.body, { ok: false, error: 'sign in with your email to change accounts' });
  }
  assert.deepEqual(await findUserByEmail(w.pool, w.reader.email), before);
  assert.equal((await w.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n, count);
});

test('the admin cannot reset their own password here (409); their session keeps working', async (t) => {
  const w = await world(t);
  const before = await findUserByEmail(w.pool, w.admin.email);
  const res = await send(w.base, 'POST', `/api/admin/users/${w.admin.id}/password`, w.adminCookie, {});
  assert.equal(res.status, 409, res.text);
  assert.equal(res.body.password, undefined);
  assert.equal((await findUserByEmail(w.pool, w.admin.email))?.passwordHash, before?.passwordHash);
  assert.equal((await send(w.base, 'GET', '/api/admin/users', w.adminCookie)).status, 200);
});

test('when the account check cannot reach the database, the admin routes answer 404, even to the admin cookie', async (t) => {
  const w = await world(t);
  const accounts = createAccounts(w.pool, { OPERATOR_EMAIL: w.admin.email });
  const down = await serve(t, {
    ingest: ingest(w.pool),
    accounts: { ...accounts, activeUser: async () => { throw new Error('database down'); } },
    operatorEmail: w.admin.email,
  });
  for (const [method, path, body] of everyAction(w.reader.id)) {
    const res = await send(down, method, path, w.adminCookie, body);
    assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
  }
  assert.equal((await readUser(w.pool, w.reader.id))?.disabledAt, null);
});

test('no admin answer is cached: every route sends Cache-Control private, no-store', async (t) => {
  const w = await world(t);
  for (const [method, path, body] of everyAction(w.reader.id)) {
    const res = await send(w.base, method, path, w.adminCookie, body);
    assert.ok(res.status < 300, `${method} ${path} ${res.status}`);
    assert.equal(res.cacheControl, 'private, no-store', `${method} ${path}`);
  }
});

test('without a database the admin routes answer 404 to everyone', async (t) => {
  const base = await serve(t, { operatorEmail: 'admin@example.com' });
  const cookie = await login(base, { password: 'pw' });
  for (const [method, path, body] of everyAction('any')) {
    const res = await send(base, method, path, cookie, body);
    assert.deepEqual([res.status, res.body], [404, NOT_FOUND], `${method} ${path}`);
  }
});
