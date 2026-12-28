import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { connect as connectTcp, createServer, type AddressInfo, type Socket } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import { Pool } from 'pg';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
<<<<<<< HEAD
import { createUser, disableUser, enableUser, setUserPasswordHash } from '../store/postgres/userStore.js';
=======
import { createUser, disableUser, setUserPasswordHash } from '../store/postgres/userStore.js';
import type { ChangeFeed } from '../stream/changeFeed.js';
>>>>>>> origin/main
import { scratchSchemaPool } from '../testing/dashboardTestDb.js';
import type { Topic } from '../types/topic.js';
import { createAccounts, hashPassword, PREPARE_RETRY_MS, type Accounts } from './accounts.js';

/** Signing out ends the session on the server, and a session lasts 7 days (NEWS-371). */

const SECRET = 'test-secret';
const PASSWORD = 'old password 1';
const DAY_MS = 24 * 60 * 60 * 1000;

const TOPIC: Topic = {
  id: 'space',
  name: 'Space',
  kind: 'desired',
  level: 'core',
  description: '',
  keywords: ['space'],
  searchQuery: 'space',
  sections: [],
  notes: '',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const saved = {
  SESSION_SECRET: process.env.SESSION_SECRET,
  MVP_PASSWORD: process.env.MVP_PASSWORD,
  MVP_PASSWORD_HASH: process.env.MVP_PASSWORD_HASH,
  SESSION_COOKIE_NAME: process.env.SESSION_COOKIE_NAME,
};

let passwordHash: string;

before(async () => {
  process.env.SESSION_SECRET = SECRET;
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  delete process.env.SESSION_COOKIE_NAME;
  passwordHash = await hashPassword(PASSWORD);
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** A database of its own, so the rows in revoked_sessions are this test's alone. */
async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  return pool;
}

async function newReader(pool: Pool): Promise<{ id: string; email: string }> {
  return createUser(pool, { email: `reader-${randomUUID()}@example.com`, displayName: 'Reader', passwordHash });
}

/** The whole app. Topics and the Brief come from (almost empty) files, stories from the pool. */
async function serve(
  t: TestContext,
  pool: Pool | null,
  accounts?: Accounts,
  extra: Pick<CreateAppDeps, 'operatorEmail' | 'stream'> = {},
): Promise<string> {
  const server = createApp({ ...appDeps(pool, accounts), ...extra }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections(); // A live stream left open would hold the server open.
      }),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function appDeps(pool: Pool | null, accounts?: Accounts): CreateAppDeps {
  return {
    accounts,
    ingest: pool ? ({ pool, ready: async () => undefined } as unknown as IngestConfig) : undefined,
    readArticles: async () => [],
    readTriage: async () => ({ records: {}, updatedAt: null }),
    readTopics: async () => ({ topics: [TOPIC], updatedAt: null }),
    readMuteRules: async () => ({ rules: [], updatedAt: null }),
    readBriefSeen: async () => ({ seen: {}, updatedAt: null }),
    readBriefSummaries: async () => ({ summaries: {}, updatedAt: null }),
    readBriefFullStories: async () => ({ fullStories: {}, updatedAt: null }),
    readMeta: async () => ({ lastFetchAt: null, lastError: null }),
    readBriefMembership: async () => ({ acceptedClusterIds: [], updatedAt: null }),
  };
}

function cookieOf(resp: Response): string {
  return resp.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
}

async function signIn(base: string, body: { email?: string; password: string }): Promise<string> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(resp.status, 200);
  return cookieOf(resp);
}

async function status(base: string, path: string, cookie: string): Promise<number> {
  const resp = await fetch(`${base}${path}`, { headers: { cookie } });
  await resp.body?.cancel();
  return resp.status;
}

async function overviewSignedIn(base: string, cookie: string): Promise<boolean> {
  const resp = await fetch(`${base}/api/brief/overview`, { headers: { cookie } });
  assert.equal(resp.status, 200);
  return ((await resp.json()) as { signedIn: boolean }).signedIn;
}

/** Sign out: always `{ ok: true }`. */
async function signOut(base: string, cookie: string): Promise<Response> {
  const resp = await fetch(`${base}/api/logout`, { method: 'POST', headers: { cookie } });
  assert.equal(resp.status, 200);
  assert.deepEqual(await resp.json(), { ok: true });
  return resp;
}

function assertCleared(resp: Response): void {
  assert.match(resp.headers.getSetCookie().join('\n'), /^mvp_session=;/m);
}

type SessionPayload = Record<string, unknown>;

function payloadOf(cookie: string): SessionPayload {
  const value = /mvp_session=([^;]+)/.exec(cookie)?.[1] ?? '';
  return JSON.parse(Buffer.from(value, 'base64').toString('utf8')) as SessionPayload;
}

/** The cookie the server would have signed for this session. */
function signed(payload: SessionPayload): string {
  const pair = `mvp_session=${Buffer.from(JSON.stringify(payload)).toString('base64')}`;
  return `${pair}; mvp_session.sig=${createHmac('sha1', SECRET).update(pair).digest('base64url')}`;
}

/** The same session as if it had started `ms` ago. */
function aged(cookie: string, ms: number): string {
  return signed({ ...payloadOf(cookie), iat: Date.now() - ms });
}

async function rows(pool: Pool): Promise<string[]> {
  const result = await pool.query<{ sid: string }>('SELECT sid FROM revoked_sessions ORDER BY revoked_at');
  return result.rows.map((row) => row.sid);
}

/** The pool, with a switch that makes every use of it fail as a stopped database does. */
function switchable(pool: Pool) {
  const db = { down: false };
  const refused = () => Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED' });
  const wrapped = {
    query: (...args: unknown[]) =>
      db.down ? Promise.reject(refused()) : (pool.query as (...a: unknown[]) => unknown).apply(pool, args),
    connect: () => (db.down ? Promise.reject(refused()) : pool.connect()),
  } as unknown as Pool;
  return { db, pool: wrapped };
}

function captureErrors(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => void lines.push(args.join(' ')));
  return lines;
}

test('a saved cookie is refused on every guarded route after signing out', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const base = await serve(t, pool, createAccounts(pool, {}));
  const cookie = await signIn(base, { email, password: PASSWORD });
  const open = ['/api/me', '/api/stories', '/api/dashboard', '/api/topics', '/api/articles', '/api/batches/latest'];
  for (const path of open) assert.equal(await status(base, path, cookie), 200, path);
  assert.equal(await overviewSignedIn(base, cookie), true);

  assertCleared(await signOut(base, cookie));
  // The last one is no route at all: the guard refuses before any route is looked for.
  for (const path of [...open, '/api/me/settings', '/api/stream', '/api/admin/users', '/api/no-such-route']) {
    assert.equal(await status(base, path, cookie), 401, path);
  }
  assert.equal(await overviewSignedIn(base, cookie), false, 'the public overview answers as signed out');
});

test('signing out ends that session only, and signing out twice is fine', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const base = await serve(t, pool, createAccounts(pool, {}));
  const here = await signIn(base, { email, password: PASSWORD });
  const elsewhere = await signIn(base, { email, password: PASSWORD });
  assert.notEqual(payloadOf(here).sid, payloadOf(elsewhere).sid);
  await signOut(base, here);
  await signOut(base, here);
  assert.equal(await status(base, '/api/me', here), 401);
  assert.equal(await status(base, '/api/me', elsewhere), 200);
  assert.deepEqual(await rows(pool), [payloadOf(here).sid]);
});

test('a password-only session is refused after signing out, also one the guard made the operator\'s', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const { db, pool: flaky } = switchable(pool);
  captureErrors(t);

  const plain = await serve(t, pool, createAccounts(pool, {}));
  const noAccount = await signIn(plain, { password: 'pw' });
  const other = await signIn(plain, { password: 'pw' });
  assert.equal(payloadOf(noAccount).userId, undefined);
  assert.equal(await status(plain, '/api/topics', noAccount), 200);
  await signOut(plain, noAccount);
  assert.equal(await status(plain, '/api/topics', noAccount), 401);
  assert.equal(await overviewSignedIn(plain, noAccount), false);
  assert.equal(await status(plain, '/api/topics', other), 200);

  let clock = 1_000_000;
  const base = await serve(t, pool, createAccounts(flaky, { OPERATOR_EMAIL: email }, () => clock));
  db.down = true;
  const pending = await signIn(base, { password: 'pw' });
  assert.equal(payloadOf(pending).operatorPending, true);
  db.down = false;
  clock += PREPARE_RETRY_MS;
  const upgraded = cookieOf(await fetch(`${base}/api/me`, { headers: { cookie: pending } }));
  assert.ok(payloadOf(upgraded).userId, 'the guard found the operator account');
  assert.equal(payloadOf(upgraded).sid, payloadOf(pending).sid, 'still the same session');
  assert.equal(payloadOf(upgraded).iat, payloadOf(pending).iat);
  await signOut(base, upgraded);
  assert.equal(await status(base, '/api/me', upgraded), 401);
  assert.equal(await status(base, '/api/me', pending), 401, 'the cookie from before the upgrade too');
});

test('a session older than 7 days is refused, whatever its cookie says', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const base = await serve(t, pool, createAccounts(pool, {}));
  for (const cookie of [
    await signIn(base, { email, password: PASSWORD }),
    await signIn(base, { password: 'pw' }),
  ]) {
    assert.equal(await status(base, '/api/topics', signed(payloadOf(cookie))), 200, 'the test signs as the server does');
    assert.equal(await status(base, '/api/topics', aged(cookie, 7 * DAY_MS - 60_000)), 200);
    const old = aged(cookie, 7 * DAY_MS + 1_000);
    assert.equal(await overviewSignedIn(base, old), false);
    const refused = await fetch(`${base}/api/topics`, { headers: { cookie: old } });
    assert.equal(refused.status, 401);
    assert.deepEqual(refused.headers.getSetCookie(), []);
  }
});

/** A browser's cookies: each answer is applied when it arrives, whatever the request had sent. */
function browser() {
  const jar = new Map<string, string>();
  return {
    cookie: () => [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
    take(resp: Response): void {
      for (const line of resp.headers.getSetCookie()) {
        const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
        if (value === '') jar.delete(name);
        else jar.set(name, value);
      }
    },
  };
}

function postJson(base: string, path: string, cookie: string, body: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}

const NEW_PASSWORD = 'new password 22';
const changeBody = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };

for (const newer of ['a password change', 'a new sign-in'] as const) {
  test(`a late refusal of the old session leaves the cookie from ${newer} (NEWS-528)`, async (t) => {
    const pool = await scratch(t);
    const { email } = await newReader(pool);
    const accounts = createAccounts(pool, {});
    // Holds the next account check until `release`.
    let hold = false;
    let release = (): void => undefined;
    let held = (): void => undefined;
    const isHeld = new Promise<void>((resolve) => (held = resolve));
    const base = await serve(t, pool, {
      ...accounts,
      async activeUser(...args) {
        if (hold) {
          hold = false;
          await new Promise<void>((resolve) => {
            release = resolve;
            held();
          });
        }
        return accounts.activeUser(...args);
      },
    });
    const tab = browser();
    tab.take(await postJson(base, '/api/login', '', { email, password: PASSWORD }));
    const old = tab.cookie();

    hold = true;
    const late = fetch(`${base}/api/stories`, { headers: { cookie: old } });
    await isHeld;
    if (newer === 'a password change') {
      tab.take(await postJson(base, '/api/me/password', old, changeBody));
    } else {
      tab.take(await signOut(base, old));
      tab.take(await postJson(base, '/api/login', tab.cookie(), { email, password: PASSWORD }));
    }
    assert.notEqual(tab.cookie(), old);
    release();
    const refused = await late;
    assert.equal(refused.status, 401);
    tab.take(refused);
    assert.equal(await status(base, '/api/me', tab.cookie()), 200, 'the browser is still signed in');
  });
}

test('a refused session gets 401 with no Set-Cookie on every request; then signing in works, and signing out still clears (NEWS-528)', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const gone = await newReader(pool);
  const base = await serve(t, pool, createAccounts(pool, {}));
  const signedOut = await signIn(base, { email, password: PASSWORD });
  await signOut(base, signedOut);
  const disabled = await signIn(base, { email: gone.email, password: PASSWORD });
  await disableUser(pool, gone.id);
  const oldPassword = await signIn(base, { email, password: PASSWORD });
  const changed = await postJson(base, '/api/me/password', await signIn(base, { email, password: PASSWORD }), changeBody);
  assert.equal(changed.status, 200);
  assert.notEqual(cookieOf(changed), '', 'a password change still sets its cookie');
  const current = cookieOf(changed);
  const { sid: _sid, ...noId } = payloadOf(current);

  const refused: [string, string][] = [
    ['signed out', signedOut],
    ['disabled', disabled],
    ['old password', oldPassword],
    ['too old', aged(current, 7 * DAY_MS + 1_000)],
    ['no id', signed(noId)],
  ];
  for (const [name, cookie] of refused) {
    for (const path of ['/api/me', '/api/stories', '/api/topics', '/api/me']) {
      const resp = await fetch(`${base}${path}`, { headers: { cookie } });
      assert.equal(resp.status, 401, `${name}: ${path}`);
      assert.deepEqual(resp.headers.getSetCookie(), [], `${name}: ${path}`);
    }
    // The browser still sends the refused cookie with its next sign-in.
    const again = await postJson(base, '/api/login', cookie, { email, password: NEW_PASSWORD });
    assert.equal(again.status, 200, name);
    assert.equal(await status(base, '/api/me', cookieOf(again)), 200, name);
    assertCleared(await signOut(base, cookie));
  }
});

/** A site-password session whose operator lookup failed, and the server once its database is back. */
async function pendingOperator(t: TestContext) {
  const pool = await scratch(t);
  const { id, email } = await newReader(pool);
  const { db, pool: flaky } = switchable(pool);
  const errors = captureErrors(t);
  let clock = 1_000_000;
  const accounts = createAccounts(flaky, { OPERATOR_EMAIL: email }, () => clock);
  const recording = { down: false };
  const base = await serve(t, pool, {
    ...accounts,
    async revokeSession(sid) {
      if (recording.down) throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED' });
      await accounts.revokeSession(sid);
    },
  });
  db.down = true;
  const pending = await signIn(base, { password: 'pw' });
  assert.equal(payloadOf(pending).operatorPending, true);
  db.down = false;
  clock += PREPARE_RETRY_MS;
  errors.length = 0;
  return { pool, id, base, pending, recording, errors };
}

test('a pending operator session refused while the account is disabled stays refused after the re-enable (NEWS-528)', async (t) => {
  const { pool, id, base, pending } = await pendingOperator(t);
  await disableUser(pool, id);
  const refused = await fetch(`${base}/api/me`, { headers: { cookie: pending } });
  assert.equal(refused.status, 401);
  assert.deepEqual(refused.headers.getSetCookie(), []);
  assert.deepEqual(await rows(pool), [payloadOf(pending).sid]);

  await enableUser(pool, id);
  assert.equal(await status(base, '/api/me', pending), 401);
  assert.equal(await status(base, '/api/topics', pending), 401);
  assert.equal(await overviewSignedIn(base, pending), false);
  const again = await signIn(base, { password: 'pw' });
  assert.equal(await status(base, '/api/me', again), 200, 'a new sign-in works');
});

test('a refused pending operator session that could not be recorded is still refused, and recorded on the next request (NEWS-528)', async (t) => {
  const { pool, id, base, pending, recording, errors } = await pendingOperator(t);
  await disableUser(pool, id);
  recording.down = true;
  assert.equal(await status(base, '/api/me', pending), 401);
  assert.deepEqual(await rows(pool), []);
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? '', /^A refused session was not recorded.*\(ECONNREFUSED\)$/);

  recording.down = false;
  assert.equal(await status(base, '/api/me', pending), 401);
  await enableUser(pool, id);
  assert.equal(await status(base, '/api/me', pending), 401);
});

test('a password change refused because the account was just disabled leaves the cookie alone (NEWS-528)', async (t) => {
  const pool = await scratch(t);
  const { id, email } = await newReader(pool);
  const accounts = createAccounts(pool, {});
  const base = await serve(t, pool, {
    ...accounts,
    async changePassword(...args) {
      await disableUser(pool, id);
      return (await accounts.changePassword?.(...args)) ?? null;
    },
  });
  const cookie = await signIn(base, { email, password: PASSWORD });
  const resp = await postJson(base, '/api/me/password', cookie, changeBody);
  assert.equal(resp.status, 401);
  assert.deepEqual(resp.headers.getSetCookie(), []);
});

test('a session from before this change, or with a bad id or time, fails closed', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const accounts = createAccounts(pool, {});
  for (const base of [await serve(t, pool, accounts), await serve(t, null)]) {
    const session = payloadOf(await signIn(await serve(t, pool, accounts), { email, password: PASSWORD }));
    const { sid, iat, ...before } = session;
    const bad = [
      before,
      { ...before, sid },
      { ...before, iat },
      { ...session, sid: '' },
      { ...session, sid: 7 },
      { ...session, iat: String(iat) },
      { ...session, iat: null },
    ];
    for (const payload of bad) {
      assert.equal(await status(base, '/api/topics', signed(payload)), 401, JSON.stringify(payload));
      assert.equal(await overviewSignedIn(base, signed(payload)), false);
    }
    assert.equal(await status(base, '/api/topics', signed(session)), 200);
  }
});

test('a password change keeps this session\'s id and start, and ends the others; a disabled account is refused', async (t) => {
  const pool = await scratch(t);
  const { id, email } = await newReader(pool);
  const base = await serve(t, pool, createAccounts(pool, {}));
  const here = aged(await signIn(base, { email, password: PASSWORD }), 3 * DAY_MS);
  const elsewhere = await signIn(base, { email, password: PASSWORD });
  const changed = await fetch(`${base}/api/me/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: here },
    body: JSON.stringify({ currentPassword: PASSWORD, newPassword: 'new password 22' }),
  });
  assert.equal(changed.status, 200);
  const kept = cookieOf(changed);
  assert.equal(payloadOf(kept).sid, payloadOf(here).sid);
  assert.equal(payloadOf(kept).iat, payloadOf(here).iat, 'a password change does not start the 7 days again');
  assert.equal(await status(base, '/api/me', kept), 200);
  assert.equal(await status(base, '/api/me', elsewhere), 401);
  await signOut(base, kept);
  assert.equal(await status(base, '/api/me', kept), 401);

  await setUserPasswordHash(pool, id, passwordHash);
  const again = await signIn(base, { email, password: PASSWORD });
  assert.equal(await status(base, '/api/me', again), 200);
  await disableUser(pool, id);
  assert.equal(await status(base, '/api/me', again), 401);
});

test('with the database down, a session is trusted for topics and the Brief but not past 7 days; then a signed-out one is refused', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const { db, pool: flaky } = switchable(pool);
  let clock = 1_000_000;
  const base = await serve(t, pool, createAccounts(flaky, {}, () => clock));
  captureErrors(t);
  for (const body of [{ email, password: PASSWORD }, { password: 'pw' }]) {
    const cookie = await signIn(base, body);
    const ended = await signIn(base, body);
    await signOut(base, ended);

    db.down = true;
    for (const session of [cookie, ended]) {
      // The accepted limit: a signed-out session cannot be told apart until the database is back.
      assert.equal(await status(base, '/api/topics', session), 200);
      assert.equal(await overviewSignedIn(base, session), true);
    }
    const old = aged(cookie, 7 * DAY_MS + 1_000);
    assert.equal(await status(base, '/api/topics', old), 401);
    assert.equal(await overviewSignedIn(base, old), false);

    db.down = false;
    clock += PREPARE_RETRY_MS;
    assert.equal(await status(base, '/api/topics', ended), 401);
    assert.equal(await status(base, '/api/topics', cookie), 200);
  }
});

test('signing out with the database down clears the cookie, and logs the failure by code only', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const { db, pool: flaky } = switchable(pool);
  const base = await serve(t, pool, createAccounts(flaky, {}));
  const cookie = await signIn(base, { email, password: PASSWORD });
  db.down = true;
  const errors = captureErrors(t);
  assertCleared(await signOut(base, cookie));
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? '', /^Sign-out was not recorded.*\(ECONNREFUSED\)$/);
  assert.doesNotMatch(errors[0] ?? '', /10\.0\.0\.1/);
  assert.ok(!(errors[0] ?? '').includes(String(payloadOf(cookie).sid)));

  // The write that failed did not turn the checks off: they still ask the database at once.
  db.down = false;
  const other = await signIn(base, { email, password: PASSWORD });
  await signOut(base, other);
  assert.equal(await status(base, '/api/me', other), 401);
});

test('a sign-out within the wait after a failed check is still recorded when the database is back', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const { db, pool: flaky } = switchable(pool);
  let clock = 1_000_000;
  const base = await serve(t, pool, createAccounts(flaky, {}, () => clock));
  captureErrors(t);
  const cookie = await signIn(base, { email, password: PASSWORD });
  db.down = true;
  assert.equal(await status(base, '/api/me', cookie), 503);
  db.down = false;
  await signOut(base, cookie);
  assert.deepEqual(await rows(pool), [payloadOf(cookie).sid]);
  clock += PREPARE_RETRY_MS;
  assert.equal(await status(base, '/api/me', cookie), 401);
});

test('signing out does not wait on a database that stopped answering past the limit', async (t) => {
  const url = new URL(process.env.INFORMED_NEWS_TEST_DATABASE_URL ?? '');
  const target = { host: url.hostname, port: Number(url.port || 5432) };
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const schema = (await pool.query<{ name: string }>('SELECT current_schema() AS name')).rows[0]?.name;
  // Accepts connections, but passes on none of what Postgres answers while stalled.
  let stalled = false;
  const sockets = new Set<Socket>();
  const relay = createServer((client) => {
    const upstream = connectTcp(target);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => {
        client.destroy();
        upstream.destroy();
      });
    }
    client.on('data', (chunk) => upstream.write(chunk));
    upstream.on('data', (chunk) => void (stalled || client.write(chunk)));
  });
  relay.listen(0, '127.0.0.1');
  await new Promise((resolve) => relay.once('listening', resolve));
  url.hostname = '127.0.0.1';
  url.port = String((relay.address() as AddressInfo).port);
  const slow = new Pool({
    connectionString: url.href,
    connectionTimeoutMillis: 3_000,
    options: `-c search_path=${schema}`,
  });
  slow.on('error', () => undefined);
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    relay.close();
    await slow.end();
  });
  const limit = 500;
  const base = await serve(t, pool, createAccounts(slow, {}, Date.now, limit));
  const cookie = await signIn(base, { email, password: PASSWORD });
  stalled = true;
  const errors = captureErrors(t);
  const start = performance.now();
  // More at once than the turns there are: the ones that wait for a turn give up on time too.
  for (const resp of await Promise.all(Array.from({ length: 12 }, () => signOut(base, cookie)))) assertCleared(resp);
  const ms = performance.now() - start;
  assert.ok(ms < limit + 700, `answered in ${ms} ms`);
  assert.equal(errors.length, 12);
});

test('signing out with no session, a tampered cookie, or one that is too old writes no row', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const base = await serve(t, pool, createAccounts(pool, {}));
  const cookie = await signIn(base, { email, password: PASSWORD });
  const { sid, ...rest } = payloadOf(cookie);
  const signature = cookie.slice(cookie.indexOf('mvp_session.sig='));
  const forged = signed({ ...rest, sid: 'someone-else' }).split('; ')[0];
  const attempts = [
    '',
    'mvp_session=rubbish',
    cookie.split('; ')[0] ?? '',
    `${forged}; ${signature}`,
    `${forged}; mvp_session.sig=nope`,
    aged(cookie, 7 * DAY_MS + 1_000),
    signed(rest),
    signed({ sid, iat: Date.now() }),
  ];
  for (const attempt of attempts) await signOut(base, attempt);
  assert.deepEqual(await rows(pool), []);
  assert.equal(await status(base, '/api/me', cookie), 200, 'and ends no session');
});

test('rows older than 7 days are deleted at the next sign-out; newer ones stay', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  await pool.query(
    `INSERT INTO revoked_sessions (sid, revoked_at)
     VALUES ('old', now() - interval '7 days 1 minute'), ('newer', now() - interval '6 days 23 hours')`,
  );
  const base = await serve(t, pool, createAccounts(pool, {}));
  const cookies = await Promise.all(Array.from({ length: 5 }, () => signIn(base, { email, password: PASSWORD })));
  await Promise.all(cookies.map((cookie) => signOut(base, cookie)));
  const left = await rows(pool);
  assert.equal(left[0], 'newer');
  assert.deepEqual(left.slice(1).sort(), cookies.map((cookie) => String(payloadOf(cookie).sid)).sort());
});

test('with accounts off, sign-in, the guarded routes and signing out work as before', async (t) => {
  const base = await serve(t, null);
  assert.equal(await status(base, '/api/topics', ''), 401);
  const cookie = await signIn(base, { password: 'pw' });
  assert.equal(await status(base, '/api/topics', cookie), 200);
  assert.equal(await overviewSignedIn(base, cookie), true);
  assert.equal(await status(base, '/api/topics', aged(cookie, 7 * DAY_MS + 1_000)), 401, 'the age needs no database');
  const errors = captureErrors(t);
  assertCleared(await signOut(base, cookie));
  assert.deepEqual(errors, []);
});

/**
 * Routes that need the database refuse a session that could not be checked (NEWS-526).
 * The tests below make one check fail and bring the database back: for PREPARE_RETRY_MS no session is
 * checked, while stories can be read and written again.
 */

type Call = { method: string; path: string; body?: unknown; ok: number };

/** One of each kind of route that needs the database, with what a checked session gets. */
const DATABASE_CALLS: Call[] = [
  { method: 'GET', path: '/api/dashboard', ok: 200 },
  { method: 'GET', path: '/api/stories', ok: 200 },
  { method: 'GET', path: '/api/search?q=space', ok: 200 },
  { method: 'POST', path: '/api/my-stories', body: { title: 'Mine', status: 'developing' }, ok: 201 },
  { method: 'GET', path: '/api/topic-states', ok: 200 },
  { method: 'PUT', path: '/api/topics/space/follow-state', body: { state: 'follow' }, ok: 200 },
  { method: 'GET', path: '/api/me/settings', ok: 200 },
  { method: 'PUT', path: '/api/me/settings', body: { panels: { cfp: false } }, ok: 200 },
];

/** Topics and the Brief are files: they answer whether or not the session could be checked. */
const FILE_PATHS = ['/api/topics', '/api/batches/latest', '/api/articles', '/api/brief/mutes'];

function send(base: string, cookie: string, { method, path, body }: Omit<Call, 'ok'>): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** `503` with the answer of an unreachable database, and the cookie left as it was. */
async function assertUnavailable(resp: Response, what: string): Promise<void> {
  assert.equal(resp.status, 503, what);
  assert.deepEqual(await resp.json(), { ok: false, error: 'data unavailable' }, what);
  assert.deepEqual(resp.headers.getSetCookie(), [], `${what}: the cookie is unchanged`);
}

/** An app with a database that can fail for the session check alone, and its breaker's clock. */
async function withWindow(t: TestContext, extra: Pick<CreateAppDeps, 'operatorEmail' | 'stream'> = {}) {
  const pool = await scratch(t);
  const { id, email } = await newReader(pool);
  const { db, pool: flaky } = switchable(pool);
  const clock = { now: 1_000_000 };
  const base = await serve(t, pool, createAccounts(flaky, {}, () => clock.now), extra);
  captureErrors(t);
  return {
    pool,
    id,
    email,
    base,
    /** One check fails, then the database is back; the wait has begun. */
    async failOneCheck(cookie: string): Promise<void> {
      db.down = true;
      assert.equal(await status(base, '/api/topics', cookie), 200);
      db.down = false;
    },
    endWait(): void {
      clock.now += PREPARE_RETRY_MS;
    },
  };
}

test('after a failed check, a signed-out or disabled session gets 503 from the database routes, and the files answer', async (t) => {
  const { pool, id, email, base, failOneCheck, endWait } = await withWindow(t);
  const signedOut = await signIn(base, { email, password: PASSWORD });
  const passwordOnly = await signIn(base, { password: 'pw' });
  await signOut(base, signedOut);
  await signOut(base, passwordOnly);
  const disabled = await signIn(base, { email, password: PASSWORD });
  await disableUser(pool, id);

  const copies: [string, string][] = [
    ['signed out', signedOut],
    ['signed out, password only', passwordOnly],
    ['disabled', disabled],
  ];
  await failOneCheck(disabled);
  for (const [name, cookie] of copies) {
    for (const call of DATABASE_CALLS) {
      await assertUnavailable(await send(base, cookie, call), `${name}: ${call.method} ${call.path}`);
    }
    for (const path of FILE_PATHS) assert.equal(await status(base, path, cookie), 200, `${name}: ${path}`);
    assert.equal(await overviewSignedIn(base, cookie), true, name);
  }
  const written = await pool.query('SELECT 1 FROM stories WHERE owner_user_id = $1', [id]);
  assert.equal(written.rowCount, 0, 'nothing was written');

  endWait();
  for (const [name, cookie] of copies) assert.equal(await status(base, '/api/stories', cookie), 401, name);
});

test('after a failed check, a good session gets 503 from the database routes and works after the wait', async (t) => {
  const { email, base, failOneCheck, endWait } = await withWindow(t);
  const cookie = await signIn(base, { email, password: PASSWORD });
  const passwordOnly = await signIn(base, { password: 'pw' });

  await failOneCheck(cookie);
  for (const call of DATABASE_CALLS) {
    await assertUnavailable(await send(base, cookie, call), `${call.method} ${call.path}`);
  }
  await assertUnavailable(await send(base, passwordOnly, { method: 'GET', path: '/api/stories' }), 'password only');
  for (const path of FILE_PATHS) assert.equal(await status(base, path, cookie), 200, path);

  endWait();
  for (const call of DATABASE_CALLS) {
    const resp = await send(base, cookie, call);
    await resp.body?.cancel();
    assert.equal(resp.status, call.ok, `${call.method} ${call.path}`);
    assert.deepEqual(resp.headers.getSetCookie(), [], 'the same sign-in');
  }
  assert.equal(await status(base, '/api/stories', passwordOnly), 200);
});

test('a password-only session whose operator lookup failed gets 503 from the database routes until it is looked up', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  const { db, pool: flaky } = switchable(pool);
  let clock = 1_000_000;
  const base = await serve(t, pool, createAccounts(flaky, { OPERATOR_EMAIL: email }, () => clock));
  captureErrors(t);
  db.down = true;
  const pending = await signIn(base, { password: 'pw' });
  db.down = false;
  await assertUnavailable(await send(base, pending, { method: 'GET', path: '/api/stories' }), 'pending');
  assert.equal(await status(base, '/api/topics', pending), 200);
  clock += PREPARE_RETRY_MS;
  assert.equal(await status(base, '/api/stories', pending), 200);
});

test('the live stream does not open for a session that could not be checked, also when it reconnects', async (t) => {
  const feed = { subscribe: () => () => undefined } as unknown as ChangeFeed;
  const { email, base, failOneCheck, endWait } = await withWindow(t, { stream: { feed, maxAgeMs: 200 } });
  const cookie = await signIn(base, { email, password: PASSWORD });
  const copy = await signIn(base, { email, password: PASSWORD });

  const open = await fetch(`${base}/api/stream`, { headers: { cookie: copy } });
  assert.equal(open.status, 200);
  await signOut(base, copy);
  await failOneCheck(cookie);
  assert.match(await open.text(), /event: bye/, 'the open stream ends at its age');
  for (const session of [copy, cookie]) {
    await assertUnavailable(await send(base, session, { method: 'GET', path: '/api/stream' }), 'stream');
  }

  endWait();
  assert.equal(await status(base, '/api/stream', copy), 401);
  assert.equal(await status(base, '/api/stream', cookie), 200);
});

type Layer = {
  name: string;
  regexp: RegExp;
  route?: { path: string; methods: Record<string, boolean> };
  handle: { stack?: Layer[] };
};

/** Every route in a router mounted on /api (routes set on the app itself in app.ts read files only). */
function routesInRouters(deps: CreateAppDeps): { method: string; path: string }[] {
  const app = createApp(deps) as unknown as { _router: { stack: Layer[] } };
  return app._router.stack
    .filter((layer) => layer.name === 'router' && layer.regexp.test('/api/x'))
    .flatMap((layer) => layer.handle.stack ?? [])
    .flatMap(({ route }) =>
      route ? Object.keys(route.methods).map((method) => ({ method: method.toUpperCase(), path: route.path })) : [],
    );
}

test('every route in a router is refused to an unchecked session, or is known to need no check here', async (t) => {
  const { email, base, failOneCheck } = await withWindow(t);
  const cookie = await signIn(base, { email, password: PASSWORD });
  // The Brief's files; sign-in, sign-out and the account, which decide for themselves; admin, which fails closed.
  const elsewhere = /^\/(batches|categories|chaos|brief|admin)(\/|$)|^\/(login|logout|me|me\/password)$/;
  const routes = routesInRouters(appDeps(null)).filter(({ path }) => !elsewhere.test(path));
  assert.ok(routes.length >= 25, `found ${routes.length} routes`);
  await failOneCheck(cookie);
  for (const { method, path } of routes) {
    const url = `/api${path.replace(/:\w+/g, 'x')}`;
    await assertUnavailable(await send(base, cookie, { method, path: url }), `${method} ${path}`);
    // Express matches a route in any letter case; so must the guard.
    await assertUnavailable(await send(base, cookie, { method, path: url.toUpperCase() }), `${method} ${path}, upper case`);
    // Express lets a second slash after the mount through to the router; the guard must see it too.
    await assertUnavailable(await send(base, cookie, { method, path: url.replace('/api/', '/api//') }), `${method} ${path}, double slash`);
  }
});

test('with accounts off, the database routes answer as before', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, pool);
  const cookie = await signIn(base, { password: 'pw' });
  for (const path of ['/api/stories', '/api/dashboard', '/api/sources', ...FILE_PATHS]) {
    assert.equal(await status(base, path, cookie), 200, path);
  }
  for (const path of ['/api/topic-states', '/api/me/settings']) {
    assert.equal(await status(base, path, cookie), 403, `${path} needs an account`);
  }
});
