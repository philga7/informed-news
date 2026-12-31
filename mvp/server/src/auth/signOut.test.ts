import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { connect as connectTcp, createServer, type AddressInfo, type Socket } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import { Pool } from 'pg';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { createUser, disableUser, enableUser, setUserPasswordHash } from '../store/postgres/userStore.js';
import type { ChangeFeed } from '../stream/changeFeed.js';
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

/** The SQL of a `pool.query` call. */
function sqlOf(query: unknown): string {
  return typeof query === 'string' ? query : (query as { text: string }).text;
}

/** Picks queries by their SQL. */
type Matcher = Pick<RegExp, 'test'>;

/** The pool, with a switch that makes every use of it, or each matching query, fail as a stopped database does. */
function switchable(pool: Pool) {
  const db: { down: boolean; failing: Matcher | null } = { down: false, failing: null };
  const refused = () => Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED' });
  const wrapped = {
    query: (...args: unknown[]) =>
      db.down || db.failing?.test(sqlOf(args[0])) ? Promise.reject(refused()) : (pool.query as (...a: unknown[]) => unknown).apply(pool, args),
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
  const me = await fetch(`${base}/api/me`, { headers: { cookie: pending } });
  assert.equal(((await me.json()) as { user: { email: string } }).user.email, email, 'the guard found the operator account');
  await signOut(base, pending);
  assert.equal(await status(base, '/api/me', pending), 401);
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
  const reader = await newReader(pool);
  const held = holdable(pool);
  const { db, pool: flaky } = switchable(held.pool);
  const errors = captureErrors(t);
  let clock = 1_000_000;
  const accounts = createAccounts(flaky, { OPERATOR_EMAIL: email }, () => clock);
  const recording = { down: false };
  const guarded: Accounts = {
    ...accounts,
    async revokeSession(sid) {
      if (recording.down) throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED' });
      await accounts.revokeSession(sid);
    },
  };
  const base = await serve(t, pool, guarded, { operatorEmail: email });
  const endWait = (): void => void (clock += PREPARE_RETRY_MS);
  db.down = true;
  const pending = await signIn(base, { password: 'pw' });
  assert.equal(payloadOf(pending).operatorPending, true);
  db.down = false;
  endWait();
  errors.length = 0;
  return { pool, id, email, reader, accounts, base, pending, recording, errors, db, held, endWait };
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

/**
 * A pending operator session is completed on the server, with no cookie sent (NEWS-535): a late
 * cookie would replace the one a newer sign-in had set.
 */

/** The pool, with its next query (that matches) held until `release` once `hold` was called. */
function holdable(pool: Pool) {
  let holding: RegExp | null = null;
  let isHeld = (): void => undefined;
  let release = (): void => undefined;
  const wrapped = {
    query: async (...args: unknown[]) => {
      if (holding?.test(sqlOf(args[0]))) {
        holding = null;
        await new Promise<void>((resolve) => {
          release = resolve;
          isHeld();
        });
      }
      return (pool.query as (...a: unknown[]) => unknown).apply(pool, args);
    },
    connect: () => pool.connect(),
  } as unknown as Pool;
  return {
    pool: wrapped,
    /** Resolves when a query is held. */
    hold(which = /./): Promise<void> {
      holding = which;
      return new Promise((resolve) => (isHeld = resolve));
    },
    release: () => release(),
  };
}

test('a late answer to a pending operator session leaves the cookie of a newer email sign-in (NEWS-535)', async (t) => {
  const { email, reader, base, pending, held } = await pendingOperator(t);
  const tab = browser();
  const isHeld = held.hold();
  const late = fetch(`${base}/api/topics`, { headers: { cookie: pending } });
  await isHeld;
  tab.take(await postJson(base, '/api/login', pending, { email: reader.email, password: PASSWORD }));
  const newer = tab.cookie();
  held.release();
  const answer = await late;
  assert.equal(answer.status, 200);
  tab.take(answer);
  assert.equal(tab.cookie(), newer, 'the browser still has the email session');
  const me = await fetch(`${base}/api/me`, { headers: { cookie: tab.cookie() } });
  assert.equal(((await me.json()) as { user: { email: string } }).user.email, reader.email);
  assert.notEqual(reader.email, email);
});

type CompletedRow = { sid: string; user_id: string; stamp: string };

async function completedRows(pool: Pool): Promise<CompletedRow[]> {
  return (await pool.query<CompletedRow>('SELECT sid, user_id, stamp FROM completed_sessions ORDER BY sid')).rows;
}

test('a pending session is the operator\'s from its next request on, with no cookie sent, and is still a password-only sign-in (NEWS-535)', async (t) => {
  const { pool, id, email, base, pending } = await pendingOperator(t);
  const byEmail = await signIn(base, { email, password: PASSWORD });
  const mine = await postJson(base, '/api/my-stories', byEmail, { title: 'Zebra crossing', status: 'developing' });
  assert.equal(mine.status, 201);

  const get = async (path: string): Promise<Record<string, unknown>> => {
    const resp = await fetch(`${base}${path}`, { headers: { cookie: pending } });
    assert.equal(resp.status, 200, path);
    assert.deepEqual(resp.headers.getSetCookie(), [], path);
    return (await resp.json()) as Record<string, unknown>;
  };
  for (let read = 0; read < 2; read += 1) {
    const me = await get('/api/me');
    assert.equal((me.user as { id: string }).id, id);
    assert.equal(me.admin, true);
    assert.equal(me.passwordOnly, true);
  }
  const rowsNow = await completedRows(pool);
  assert.deepEqual(rowsNow.map((row) => [row.sid, row.user_id]), [[payloadOf(pending).sid, id]]);

  // Each part that reads the account sees the operator's: a private story, search, follows, settings, the admin check.
  assert.match(JSON.stringify(await get('/api/stories')), /Zebra crossing/);
  assert.match(JSON.stringify(await get('/api/dashboard')), /Zebra crossing/);
  assert.match(JSON.stringify(await get('/api/search?q=zebra')), /Zebra crossing/);
  await get('/api/me/settings');
  await get('/api/admin/users');
  await get('/api/admin/stories');
  assert.equal(await status(base, '/api/stream', pending), 200);
  const followed = await send(base, pending, { method: 'PUT', path: '/api/topics/space/follow-state', body: { state: 'follow' } });
  assert.equal(followed.status, 200);
  assert.deepEqual(followed.headers.getSetCookie(), []);
  assert.match(JSON.stringify(await get('/api/topic-states')), /follow/);

  for (const [path, body] of [
    ['/api/my-stories', { title: 'Mine', status: 'developing' }],
    ['/api/me/password', changeBody],
    ['/api/admin/users', { email: 'new@example.com', displayName: 'New' }],
  ] as const) {
    const refused = await postJson(base, path, pending, body);
    assert.equal(refused.status, 403, path);
    assert.deepEqual(refused.headers.getSetCookie(), [], path);
  }
  assert.deepEqual(await completedRows(pool), rowsNow, 'one row, never changed');

  // A cookie completed by a server from before this change carries the account itself.
  const { operatorPending: _pending, ...rest } = payloadOf(pending);
  const older = signed({ ...rest, sid: randomUUID(), userId: id, stamp: rowsNow[0]?.stamp });
  assert.equal(await status(base, '/api/me/settings', older), 200);
  await disableUser(pool, id);
  assert.equal(await status(base, '/api/me/settings', older), 401);
});

test('every route answers a completed session as it answers a password-only sign-in made with the database up (NEWS-535)', async (t) => {
  const { base, pending } = await pendingOperator(t);
  const normal = await signIn(base, { password: 'pw' });
  assert.equal(await status(base, '/api/me', pending), 200);
  // Not the Brief's file routes, which read no account, sign-in and sign-out, or the stream, which stays open.
  const elsewhere = /^\/(batches|categories|chaos|brief)(\/|$)|^\/(login|logout|stream)$/;
  const routes = routesInRouters(appDeps(null)).filter(({ path }) => !elsewhere.test(path));
  assert.ok(routes.length >= 40, `found ${routes.length} routes`);
  // A time or an id made for one answer is not a difference.
  const same = (text: string) => text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'time');
  for (const { method, path } of routes) {
    const url = `/api${path.replace(/:\w+(\([^)]*\))?/g, 'x')}`;
    const [expected, actual] = [
      await send(base, normal, { method, path: url }),
      await send(base, pending, { method, path: url }),
    ];
    assert.equal(actual.status, expected.status, `${method} ${path}`);
    assert.equal(same(await actual.text()), same(await expected.text()), `${method} ${path}`);
    assert.deepEqual(actual.headers.getSetCookie(), [], `${method} ${path}`);
  }
});

for (const [how, end] of [
  ['a password change', async ({ pool, id }) => void (await setUserPasswordHash(pool, id, await hashPassword(NEW_PASSWORD)))],
  ['a disable', async ({ pool, id }) => void (await disableUser(pool, id))],
  [
    'a disable and re-enable',
    async ({ pool, id }) => {
      await disableUser(pool, id);
      await enableUser(pool, id);
    },
  ],
  ['a sign-out', async ({ base, pending }) => void (await signOut(base, pending))],
] as [string, (operator: Awaited<ReturnType<typeof pendingOperator>>) => Promise<void>][]) {
  test(`a completed session is refused after ${how}, and so is a copy of its cookie (NEWS-535)`, async (t) => {
    const operator = await pendingOperator(t);
    const { pool, id, base, pending } = operator;
    const copy = pending;
    assert.equal(await status(base, '/api/me', pending), 200);
    const before = await completedRows(pool);
    await end(operator);
    for (const cookie of [pending, copy]) {
      for (const path of ['/api/me', '/api/topics', '/api/stories']) {
        const refused = await fetch(`${base}${path}`, { headers: { cookie } });
        assert.equal(refused.status, 401, path);
        assert.deepEqual(refused.headers.getSetCookie(), [], path);
      }
      assert.equal(await overviewSignedIn(base, cookie), false);
    }
    assert.deepEqual(await completedRows(pool), before, 'the row stays as it was');
    await enableUser(pool, id);
    assert.equal(await status(base, '/api/me', copy), 401, 'and an enable does not bring it back');
  });
}

test('many first requests at once all succeed and leave one row (NEWS-535)', async (t) => {
  const { pool, base, pending } = await pendingOperator(t);
  // More than there are turns and connections.
  const statuses = await Promise.all(Array.from({ length: 25 }, () => status(base, '/api/me', pending)));
  assert.deepEqual(new Set(statuses), new Set([200]));
  assert.equal((await completedRows(pool)).length, 1);
});

/** A pending session whose first request is held just before it stores its row. */
async function heldBeforeStoring(t: TestContext) {
  const operator = await pendingOperator(t);
  const isHeld = operator.held.hold(/INSERT INTO completed_sessions/);
  const first = fetch(`${operator.base}/api/me`, { headers: { cookie: operator.pending } });
  await isHeld;
  return { ...operator, first };
}

test('a first request that stores its row late uses the row that is stored (NEWS-535)', async (t) => {
  const { pool, id, base, pending, held, first } = await heldBeforeStoring(t);
  await setUserPasswordHash(pool, id, await hashPassword(NEW_PASSWORD));
  assert.equal(await status(base, '/api/me', pending), 200, 'another request completes the session with the new stamp');
  const stored = await completedRows(pool);
  held.release();
  assert.equal((await first).status, 200);
  assert.deepEqual(await completedRows(pool), stored);
  assert.equal(await status(base, '/api/me', pending), 200);
});

for (const [how, end] of [
  ['the account is disabled', async (pool, id) => void (await disableUser(pool, id))],
  ['the password changes', async (pool, id) => void (await setUserPasswordHash(pool, id, await hashPassword(NEW_PASSWORD)))],
  ['the session signs out', async (_pool, _id, base, pending) => void (await signOut(base, pending))],
] as [string, (pool: Pool, id: string, base: string, pending: string) => Promise<void>][]) {
  test(`a session is refused when ${how} while it is being completed (NEWS-535)`, async (t) => {
    const { pool, id, base, pending, held, first } = await heldBeforeStoring(t);
    await end(pool, id, base, pending);
    held.release();
    assert.equal((await first).status, 401);
    await enableUser(pool, id);
    assert.equal(await status(base, '/api/me', pending), 401, 'and stays refused');
  });
}

test('a pending session signed out before it was completed is refused and never completed (NEWS-535)', async (t) => {
  const { pool, base, pending } = await pendingOperator(t);
  await signOut(base, pending);
  assert.equal(await status(base, '/api/me', pending), 401);
  assert.deepEqual(await completedRows(pool), []);
});

test('the public overview completes nothing and ends nothing (NEWS-535)', async (t) => {
  const { pool, id, base, pending } = await pendingOperator(t);
  assert.equal(await overviewSignedIn(base, pending), true);
  assert.deepEqual(await completedRows(pool), []);
  await disableUser(pool, id);
  assert.equal(await overviewSignedIn(base, pending), false);
  assert.deepEqual(await rows(pool), []);
});

for (const broken of ['read', 'written'] as const) {
  test(`when the row cannot be ${broken}, a pending session is unchecked; the next good check completes it (NEWS-535)`, async (t) => {
    const { pool, id, reader, base, pending, db, endWait } = await pendingOperator(t);
    const other = await signIn(base, { email: reader.email, password: PASSWORD });
    db.failing = broken === 'read' ? /FROM completed_sessions|JOIN completed_sessions/ : /INSERT INTO completed_sessions/;
    for (const path of FILE_PATHS) assert.equal(await status(base, path, pending), 200, path);
    for (const call of DATABASE_CALLS) await assertUnavailable(await send(base, pending, call), `${call.method} ${call.path}`);
    const me = await fetch(`${base}/api/me`, { headers: { cookie: pending } });
    assert.equal(me.status, 503);
    assert.deepEqual(await me.json(), { ok: false, error: 'Accounts are unavailable' });
    assert.deepEqual(me.headers.getSetCookie(), []);
    for (const path of ['/api/admin/users', '/api/admin/stories']) assert.equal(await status(base, path, pending), 404, path);
    assert.equal((await postJson(base, '/api/topics', pending, { name: 'New' })).status, 404, 'an admin action');
    assert.deepEqual(await completedRows(pool), []);
    // A row that cannot be written says nothing about the other sessions: they are still checked.
    assert.equal(await status(base, '/api/me', other), broken === 'read' ? 503 : 200);

    db.failing = null;
    if (broken === 'read') endWait();
    assert.equal(await status(base, '/api/me/settings', pending), 200);
    assert.deepEqual((await completedRows(pool)).map((row) => row.user_id), [id]);
  });
}

test('a second read that fails while a session is being completed leaves the other sessions checked (NEWS-535)', async (t) => {
  const { reader, base, pending, db, held, first } = await heldBeforeStoring(t);
  const other = await signIn(base, { email: reader.email, password: PASSWORD });
  db.failing = /JOIN completed_sessions/;
  held.release();
  assert.equal((await first).status, 503);
  db.failing = null;
  assert.equal(await status(base, '/api/me', other), 200, 'no 10-second wait was started');
  assert.equal(await status(base, '/api/me', pending), 200);
});

test('a completed session keeps its account when OPERATOR_EMAIL names another one later (NEWS-535)', async (t) => {
  const { pool, id, reader, base, pending } = await pendingOperator(t);
  assert.equal(await status(base, '/api/me', pending), 200);
  const later = createAccounts(pool, { OPERATOR_EMAIL: reader.email });
  const user = await later.pendingUser(String(payloadOf(pending).sid), true);
  assert.equal(typeof user === 'string' ? user : user.id, id);
});

test('completing a session takes no longer than one check may, all its queries together (NEWS-535)', async (t) => {
  const pool = await scratch(t);
  const { email } = await newReader(pool);
  // One query answers within the limit; two of them do not.
  const slow = {
    query: async (...args: unknown[]) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      return (pool.query as (...a: unknown[]) => unknown).apply(pool, args);
    },
    connect: () => pool.connect(),
  } as unknown as Pool;
  const accounts = createAccounts(slow, { OPERATOR_EMAIL: email }, Date.now, 1_000);
  await accounts.prepare();
  const start = performance.now();
  await assert.rejects(accounts.pendingUser('sid', true), /account check/);
  const ms = performance.now() - start;
  assert.ok(ms < 1_600, `gave up in ${ms} ms`);
  // The write it gave up on still ends, without opening the breaker, and the row it left is the session's.
  for (let tries = 0; tries < 50 && (await completedRows(pool)).length === 0; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal((await completedRows(pool)).length, 1);
  assert.equal(typeof (await accounts.pendingUser('sid', true)), 'object');
});

test('completed rows older than 7 days are deleted when a new one is written; newer ones stay (NEWS-535)', async (t) => {
  const { pool, base, pending } = await pendingOperator(t);
  await pool.query(
    `INSERT INTO completed_sessions (sid, user_id, stamp, completed_at)
     VALUES ('old', 'u', 's', now() - interval '7 days 1 minute'), ('newer', 'u', 's', now() - interval '6 days 23 hours')`,
  );
  assert.equal(await status(base, '/api/me', pending), 200);
  assert.deepEqual(
    (await completedRows(pool)).map((row) => row.sid).sort(),
    ['newer', String(payloadOf(pending).sid)].sort(),
  );
});

/**
 * A session write that hangs keeps its turn until the pool is done with it. Those writes may hold
 * only 4 of the 8 turns, so the other sessions are still checked (NEWS-538).
 */

const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until(met: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!(await met())) {
    assert.ok(performance.now() < deadline, `timed out: ${what}`);
    await later(10);
  }
}

/** Blocks writes to the table, not reads, until the returned function is called. */
async function blockWrites(pool: Pool, ...tables: string[]): Promise<() => Promise<void>> {
  const client = await pool.connect();
  await client.query('BEGIN');
  await client.query(`LOCK TABLE ${tables.join(', ')} IN SHARE MODE`);
  let blocking = true;
  return async () => {
    if (!blocking) return;
    blocking = false;
    await client.query('ROLLBACK');
    client.release();
  };
}

async function blockedWrites(pool: Pool): Promise<number> {
  const result = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_locks
      WHERE NOT granted AND relation IN ('completed_sessions'::regclass, 'revoked_sessions'::regclass)`,
  );
  return result.rows[0]?.n ?? 0;
}

for (const kind of ['first requests of pending sessions', 'sign-outs'] as const) {
  test(`8 ${kind} whose writes hang leave another account's session checked (NEWS-538)`, async (t) => {
    const { pool, reader, base, pending, errors } = await pendingOperator(t);
    const signOuts = kind === 'sign-outs';
    const other = await signIn(base, { email: reader.email, password: PASSWORD });
    const cookies = Array.from({ length: 8 }, () => signed({ ...payloadOf(signOuts ? other : pending), sid: randomUUID() }));
    const unblock = await blockWrites(pool, signOuts ? 'revoked_sessions' : 'completed_sessions');

    const hanging = cookies.map(async (cookie) => {
      if (signOuts) assertCleared(await signOut(base, cookie));
      else assert.equal(await status(base, '/api/me', cookie), 503);
    });
    try {
      await until(async () => (await blockedWrites(pool)) >= 4, 'the writes hang');
      await later(100); // Time for more of them to take a turn, if they could.
      assert.equal(await status(base, '/api/me', other), 200, 'while they hang');
      await Promise.all(hanging);
      assert.equal(errors.length, 8, 'each one is logged');
      assert.equal(await status(base, '/api/me', other), 200, 'after they gave up');
      await unblock();
      assert.equal(await status(base, '/api/me', other), 200, 'just after the lock is gone');
    } finally {
      await unblock(); // Also when it failed: the lock would hold up the end of the test.
    }

    const sids = cookies.map((cookie) => String(payloadOf(cookie).sid)).sort();
    if (signOuts) {
      await Promise.all(cookies.map((cookie) => signOut(base, cookie)));
      assert.deepEqual((await rows(pool)).sort(), sids);
    } else {
      for (const code of await Promise.all(cookies.map((cookie) => status(base, '/api/me', cookie)))) assert.equal(code, 200);
      assert.deepEqual((await completedRows(pool)).map((row) => row.sid).sort(), sids);
    }
    assert.equal(errors.length, 8, 'nothing failed after the lock was gone');
  });
}

const WRITE = /INSERT INTO (completed|revoked)_sessions/;
const STORE = /INSERT INTO completed_sessions/;
const PENDING_READ = /JOIN completed_sessions/;
/** The limit of the accounts below. pg drops a hung query 500 ms after it. */
const LIMIT_MS = 1_000;

/** Accounts on a pool that counts its queries under way and can hold those that match until `letGo`. */
async function countedAccounts(t: TestContext, limitMs = LIMIT_MS) {
  const pool = await scratch(t);
  const { id, email } = await newReader(pool);
  const { db, pool: flaky } = switchable(pool);
  const running: string[] = [];
  const asked: string[] = [];
  let holding: Matcher | null = null;
  let answersItself = false;
  let letGo = (): void => undefined;
  let gate = Promise.resolve();
  const counted = {
    query: async (...args: unknown[]) => {
      const sql = sqlOf(args[0]);
      asked.push(sql);
      running.push(sql);
      try {
        if (holding?.test(sql)) {
          await gate;
          if (answersItself) return { rows: [] };
        }
        return await (flaky.query as (...a: unknown[]) => Promise<unknown>).apply(flaky, args);
      } finally {
        running.splice(running.indexOf(sql), 1);
      }
    },
    connect: () => flaky.connect(),
  } as unknown as Pool;
  const clock = { now: 1_000_000 };
  const accounts = createAccounts(counted, { OPERATOR_EMAIL: email }, () => clock.now, limitMs);
  const account = await accounts.signIn(email, PASSWORD);
  assert.ok(account);
  /** With `answered`, a held query is answered at once when it is let go, without Postgres. */
  const hold = (which: Matcher, answered = false): void => {
    holding = which;
    answersItself = answered;
    gate = new Promise((resolve) => (letGo = resolve));
  };
  const release = (): void => {
    holding = null;
    letGo();
  };
  const count = (which: RegExp): number => running.filter((sql) => which.test(sql)).length;
  const check = () => accounts.activeUser(id, account.stamp, randomUUID());
  return {
    pool,
    id,
    db,
    clock,
    accounts,
    asked,
    hold,
    release,
    count,
    check,
    /** 8 checks still run at once and no more, and 4 writes of them: no turn or place was lost or made. */
    async assertAllTurns(): Promise<void> {
      hold(/./);
      const checks = Array.from({ length: 20 }, check);
      await until(() => count(/./) >= 8, '8 turns');
      await later(50);
      assert.equal(count(/./), 8, 'turns');
      release();
      for (const user of await Promise.all(checks)) assert.equal(user?.id, id);
      hold(WRITE);
      const writes = Array.from({ length: 20 }, () => accounts.revokeSession(randomUUID()));
      await until(() => count(WRITE) >= 4, '4 places');
      await later(50);
      assert.equal(count(WRITE), 4, 'places');
      release();
      await Promise.all(writes);
    },
  };
}

test('hanging writes of both kinds hold 4 turns together, and no turn is lost after them (NEWS-538)', async (t) => {
  const { pool, accounts, count, check, assertAllTurns } = await countedAccounts(t);
  const unblock = await blockWrites(pool, 'completed_sessions', 'revoked_sessions');
  let most = 0;
  const sampling = setInterval(() => (most = Math.max(most, count(WRITE))), 5);
  const mixed = Array.from({ length: 16 }, (_, at) => {
    const start = performance.now();
    const work: Promise<unknown> = at % 2 === 0 ? accounts.pendingUser(randomUUID(), true) : accounts.revokeSession(randomUUID());
    return assert.rejects(work, /account check/).then(() => performance.now() - start);
  });
  try {
    await until(() => count(WRITE) === 4, '4 writes hang');
    assert.ok(await check(), 'an ordinary check still has a turn');
    for (const ms of await Promise.all(mixed)) assert.ok(ms < LIMIT_MS + 700, `gave up in ${ms} ms`);
    // The turns last until the pool dropped the hung writes. Those that gave up in the queue never start.
    await until(() => count(/./) === 0, 'the pool is done with the writes');
  } finally {
    clearInterval(sampling);
    await unblock();
  }
  assert.equal(most, 4);
  assert.ok(await check(), 'the 10-second wait was not started');
  assert.equal(typeof (await accounts.pendingUser(randomUUID(), true)), 'object');
  await assertAllTurns();
});

test('a pending session that got its place late does not start the 10-second wait when its read runs out of time (NEWS-538)', async (t) => {
  const { accounts, count, hold, release, check, assertAllTurns } = await countedAccounts(t);
  hold(WRITE);
  const writes = Array.from({ length: 4 }, () => accounts.revokeSession(randomUUID()));
  await until(() => count(WRITE) === 4, '4 writes hang');
  const waiting = accounts.pendingUser(randomUUID(), true);
  await later(LIMIT_MS / 2);
  assert.equal(count(PENDING_READ), 0, 'it waits for its place');
  release();
  hold(PENDING_READ);
  await Promise.all(writes);
  await assert.rejects(waiting, /account check/);
  assert.equal(count(PENDING_READ), 1, 'it had its place, and gave up on its read');
  assert.ok(await check(), 'the other sessions are still checked');
  release();
  await until(() => count(/./) === 0, 'the read ends');
  await assertAllTurns();
});

test('a pending session that gets its place during the 10-second wait asks nothing more and frees the place (NEWS-538)', async (t) => {
  const { db, clock, accounts, asked, count, hold, release, check, assertAllTurns } = await countedAccounts(t);
  hold(WRITE);
  const writes = Array.from({ length: 4 }, () => accounts.revokeSession(randomUUID()));
  await until(() => count(WRITE) === 4, '4 writes hang');
  const waiting = assert.rejects(accounts.pendingUser(randomUUID(), true), /ECONNREFUSED/);
  // Its first read needs no place (NEWS-549).
  await until(() => asked.some((sql) => PENDING_READ.test(sql)) && count(PENDING_READ) === 0, 'it was read once');
  await later(20);
  db.down = true;
  await assert.rejects(check(), /ECONNREFUSED/);
  db.down = false;
  release();
  await Promise.all([...writes, waiting]);
  assert.equal(asked.filter((sql) => PENDING_READ.test(sql)).length, 1, 'nothing was read again');
  assert.ok(!asked.some((sql) => STORE.test(sql)), 'nothing was stored');
  clock.now += PREPARE_RETRY_MS;
  await assertAllTurns();
});

test('session writes that give up waiting for a turn free their places (NEWS-538)', async (t) => {
  const { clock, accounts, count, hold, release, check, assertAllTurns } = await countedAccounts(t);
  hold(/ FROM users WHERE id = /);
  const checks = Array.from({ length: 8 }, () => assert.rejects(check(), /account check/));
  await until(() => count(/./) === 8, 'every turn is taken');
  const writes = Array.from({ length: 6 }, () => assert.rejects(accounts.revokeSession(randomUUID()), /account check/));
  await Promise.all([...checks, ...writes]);
  release();
  await until(() => count(/./) === 0, 'the checks end');
  clock.now += PREPARE_RETRY_MS;
  await assertAllTurns();
});

test('a place that comes just as the time runs out is passed on (NEWS-538)', async (t) => {
  const { accounts, count, hold, release, assertAllTurns } = await countedAccounts(t, 400);
  // The 5th to give up is the one that waits for a place. The writes before it are let go in the same
  // moment, 0 to 7 microtasks ahead of it: in one of these rounds its place comes after its time ran out.
  const real = globalThis.setImmediate;
  let gaveUp = 0;
  let ahead = 0;
  t.mock.method(globalThis, 'setImmediate', (run: (...a: unknown[]) => void, ...args: unknown[]) =>
    real(async () => {
      if (run.name === 'giveUp' && (gaveUp += 1) === 5) {
        release();
        for (let step = 0; step < ahead; step += 1) await undefined;
      }
      run(...args);
    }),
  );
  for (; ahead < 8; ahead += 1) {
    gaveUp = 0;
    hold(WRITE, true);
    const start = () => accounts.revokeSession(randomUUID()).catch(() => undefined);
    const writes = Array.from({ length: 4 }, start);
    await until(() => count(WRITE) === 4, '4 writes hang');
    await Promise.all([...writes, start()]);
    assert.equal(gaveUp, 5);
    await until(() => count(/./) === 0, 'the writes end');
  }
  t.mock.restoreAll();
  await assertAllTurns();
});

/**
 * A pending session is first read like any other session, with no write place. It takes a place, and
 * a second turn, only when it has to be stored (NEWS-549).
 */

for (const kind of ['first requests', 'sign-outs', 'both']) {
  test(`pending sessions that only need a read are checked while session writes hang: ${kind} (NEWS-549)`, async (t) => {
    const { pool, email, reader, base, pending, errors } = await pendingOperator(t);
    const newSession = (cookie = pending) => signed({ ...payloadOf(cookie), sid: randomUUID() });
    const other = await signIn(base, { email: reader.email, password: PASSWORD });
    const [completed, signedOut, fresh] = [newSession(), newSession(), newSession()];
    assert.equal(await status(base, '/api/me', completed), 200);
    await signOut(base, signedOut);

    const tables = [
      ...(kind === 'sign-outs' ? [] : ['completed_sessions']),
      ...(kind === 'first requests' ? [] : ['revoked_sessions']),
    ];
    const unblock = await blockWrites(pool, ...tables);
    try {
      const hanging = tables.flatMap((table) =>
        Array.from({ length: 8 }, () =>
          table === 'revoked_sessions' ? signOut(base, newSession(other)) : status(base, '/api/me', newSession()),
        ),
      );
      await until(async () => (await blockedWrites(pool)) >= 4, 'the writes hang');
      await later(100); // Time for more of them to take a turn, if they could.
      assert.equal(await blockedWrites(pool), 4, 'they hold 4 turns');
      const me = await fetch(`${base}/api/me`, { headers: { cookie: completed } });
      assert.equal(me.status, 200, 'the completed session');
      assert.equal(((await me.json()) as { user: { email: string } }).user.email, email);
      assert.equal(await status(base, '/api/topics', signedOut), 401, 'the signed-out session');
      assert.equal(await overviewSignedIn(base, signedOut), false);
      assert.equal(await overviewSignedIn(base, fresh), true, 'the public overview');
      assert.equal(await status(base, '/api/me', other), 200, 'another account');
      assert.equal(await blockedWrites(pool), 4, 'all that while the writes hung');
      assert.deepEqual(errors, [], 'no session was unchecked');
      await Promise.all(hanging);
    } finally {
      await unblock();
    }
  });
}

for (const [how, end] of [
  ['the session signs out', (pool, _id, sid) => pool.query('INSERT INTO revoked_sessions (sid, revoked_at) VALUES ($1, now())', [sid])],
  ['the account is disabled', (pool, id) => disableUser(pool, id)],
] as [string, (pool: Pool, id: string, sid: string) => Promise<unknown>][]) {
  test(`a pending session is refused when ${how} while it waits for a place (NEWS-549)`, async (t) => {
    const { pool, id, accounts, asked, count } = await countedAccounts(t);
    const unblock = await blockWrites(pool, 'completed_sessions');
    const sid = randomUUID();
    const calls: Promise<unknown>[] = [];
    try {
      for (let at = 0; at < 4; at += 1) calls.push(accounts.pendingUser(randomUUID(), true));
      await until(() => count(STORE) === 4, '4 writes hang');
      calls.push(accounts.pendingUser(sid, true));
      await until(() => asked.filter((sql) => PENDING_READ.test(sql)).length === 5 && count(PENDING_READ) === 0, 'it was read');
      await end(pool, id, sid);
      assert.equal(count(STORE), 4, 'it still waits');
    } finally {
      await unblock();
    }
    assert.equal((await Promise.all(calls)).at(-1), 'ended');
    assert.equal(await accounts.pendingUser(sid, true), 'ended', 'and stays refused');
  });
}

test('two first requests of one pending session at once get the same account and leave one row (NEWS-549)', async (t) => {
  const { pool, id, accounts, count, assertAllTurns } = await countedAccounts(t);
  const unblock = await blockWrites(pool, 'completed_sessions');
  const sid = randomUUID();
  const both = [accounts.pendingUser(sid, true), accounts.pendingUser(sid, true)];
  try {
    await until(() => count(STORE) === 2, 'both were read as not completed, and store');
  } finally {
    await unblock();
  }
  for (const user of await Promise.all(both)) assert.equal(typeof user === 'string' ? user : user.id, id);
  assert.deepEqual((await completedRows(pool)).map((row) => row.sid), [sid]);
  await assertAllTurns();
});

for (const how of ['fails', 'runs out of time'] as const) {
  test(`a pending session's first read that ${how} starts the 10-second wait, also while session writes hang (NEWS-549)`, async (t) => {
    const { pool, db, clock, accounts, count, hold, release, check, assertAllTurns } = await countedAccounts(t);
    const unblock = await blockWrites(pool, 'revoked_sessions');
    try {
      const writes = Array.from({ length: 4 }, () => assert.rejects(accounts.revokeSession(randomUUID())));
      await until(() => count(WRITE) === 4, '4 writes hang');
      if (how === 'fails') db.failing = PENDING_READ;
      else hold(PENDING_READ);
      const error = how === 'fails' ? /ECONNREFUSED/ : /account check/;
      await assert.rejects(accounts.pendingUser(randomUUID(), true), error);
      await assert.rejects(check(), error, 'the wait has begun');
      db.failing = null;
      release();
      await Promise.all(writes);
      await until(() => count(/./) === 0, 'the pool is done');
    } finally {
      await unblock();
    }
    clock.now += PREPARE_RETRY_MS;
    assert.ok(await check());
    await assertAllTurns();
  });
}

/** The read of a pending session after its write. */
const secondRead = (asked: string[]): Matcher => ({
  test: (sql) => PENDING_READ.test(sql) && asked.some((one) => STORE.test(one)),
});

for (const [step, stop] of [
  ['its write fails', ({ db }) => void (db.failing = STORE)],
  ['its write runs out of time', ({ hold }) => hold(STORE)],
  ['its second read fails', ({ db, asked }) => void (db.failing = secondRead(asked))],
  ['its second read runs out of time', ({ hold, asked }) => hold(secondRead(asked))],
] as [string, (on: Awaited<ReturnType<typeof countedAccounts>>) => void][]) {
  test(`a pending session is unchecked and starts no 10-second wait when ${step} (NEWS-549)`, async (t) => {
    const on = await countedAccounts(t);
    stop(on);
    await assert.rejects(on.accounts.pendingUser(randomUUID(), true), /ECONNREFUSED|account check/);
    assert.ok(on.asked.some((sql) => STORE.test(sql)), 'it got as far as its write');
    assert.ok(await on.check(), 'the other sessions are still checked');
    on.db.failing = null;
    on.release();
    await until(() => on.count(/./) === 0, 'the pool is done');
    await on.assertAllTurns();
  });
}

/** A pending session that was read once and has its place, while 8 checks hold every turn. */
async function waitingForItsSecondTurn(t: TestContext) {
  const on = await countedAccounts(t);
  const { pool, accounts, asked, count, hold, check } = on;
  const unblock = await blockWrites(pool, 'revoked_sessions');
  try {
    const writes = Array.from({ length: 4 }, () => accounts.revokeSession(randomUUID()));
    await until(() => count(WRITE) === 4, '4 writes hang');
    const pending = accounts.pendingUser(randomUUID(), true);
    pending.catch(() => undefined);
    await until(() => asked.some((sql) => PENDING_READ.test(sql)) && count(PENDING_READ) === 0, 'it was read once');
    await later(LIMIT_MS / 3); // The checks below still have time left when it gives up.
    hold(/ FROM users WHERE id = /);
    const checks = Array.from({ length: 8 }, check);
    await until(() => count(/ FROM users WHERE id = /) === 4, '4 checks have a turn, and 4 wait');
    await unblock();
    await Promise.all(writes);
    await until(() => count(/ FROM users WHERE id = /) === 8, 'every turn is taken');
    return { ...on, pending, checks };
  } finally {
    await unblock();
  }
}

test('a pending session that gives up waiting for its second turn starts no 10-second wait and frees its place (NEWS-549)', async (t) => {
  const { pending, checks, asked, release, check, assertAllTurns } = await waitingForItsSecondTurn(t);
  await assert.rejects(pending, /account check/);
  release();
  await Promise.all(checks);
  assert.ok(await check());
  assert.ok(!asked.some((sql) => STORE.test(sql)));
  await assertAllTurns();
});

test('a pending session that gets its second turn during the 10-second wait stores nothing (NEWS-549)', async (t) => {
  const { pending, checks, db, clock, accounts, asked, release, assertAllTurns } = await waitingForItsSecondTurn(t);
  db.down = true;
  await assert.rejects(accounts.signIn('someone@example.com', PASSWORD), /ECONNREFUSED/);
  db.down = false;
  release();
  await Promise.all(checks);
  await assert.rejects(pending, /ECONNREFUSED/);
  assert.ok(!asked.some((sql) => STORE.test(sql)));
  clock.now += PREPARE_RETRY_MS;
  await assertAllTurns();
});

test('the first read and the wait for a place share one limit, and giving up there starts no 10-second wait (NEWS-549)', async (t) => {
  const { pool, accounts, asked, count, hold, release, check, assertAllTurns } = await countedAccounts(t);
  const unblock = await blockWrites(pool, 'revoked_sessions');
  try {
    hold(PENDING_READ);
    const start = performance.now();
    const pending = accounts.pendingUser(randomUUID(), true).then(
      () => assert.fail('it was checked'),
      (error: Error) => ({ error, ms: performance.now() - start }),
    );
    const writes = Array.from({ length: 4 }, () => assert.rejects(accounts.revokeSession(randomUUID()), /account check/));
    await until(() => count(WRITE) === 4 && count(PENDING_READ) === 1, '4 writes hang, and so does the read');
    await later(LIMIT_MS * 0.6);
    release();
    const { error, ms } = await pending;
    assert.match(error.message, /account check/);
    assert.ok(ms < LIMIT_MS * 1.5, `gave up in ${ms} ms`);
    assert.ok(!asked.some((sql) => STORE.test(sql)), 'it never had a place');
    assert.ok(await check(), 'the other sessions are still checked');
    await Promise.all(writes);
    await until(() => count(/./) === 0, 'the pool is done with the writes');
  } finally {
    await unblock();
  }
  await assertAllTurns();
});

test('a pending session signed out during its write is refused, also when the 10-second wait has begun (NEWS-549)', async (t) => {
  const { pool, db, accounts, count, hold, release } = await countedAccounts(t);
  hold(STORE);
  const sid = randomUUID();
  const pending = accounts.pendingUser(sid, true);
  await until(() => count(STORE) === 1, 'the write is under way');
  await pool.query('INSERT INTO revoked_sessions (sid, revoked_at) VALUES ($1, now())', [sid]);
  db.down = true;
  await assert.rejects(accounts.signIn('someone@example.com', PASSWORD), /ECONNREFUSED/);
  db.down = false;
  release();
  assert.equal(await pending, 'ended', 'unchecked would let it read topics');
});

test('a pending session whose row is missing after its write is unchecked, not refused (NEWS-549)', async (t) => {
  const { accounts, count, hold, release } = await countedAccounts(t);
  hold(STORE, true);
  const pending = accounts.pendingUser(randomUUID(), true);
  await until(() => count(STORE) === 1, 'the write is under way');
  release();
  await assert.rejects(pending, /was not stored/);
});

test('a schema step that fails for a pending session starts the 10-second wait (NEWS-549)', async () => {
  let asked = 0;
  const refuse = (): Promise<never> => {
    asked += 1;
    return Promise.reject(new Error('connect ECONNREFUSED'));
  };
  const accounts = createAccounts({ query: refuse, connect: refuse } as unknown as Pool, { OPERATOR_EMAIL: 'phil@example.com' }, () => 1_000_000);
  await assert.rejects(accounts.pendingUser('sid', true), /ECONNREFUSED/);
  const before = asked;
  assert.ok(before > 0);
  await assert.rejects(accounts.pendingUser('sid', true), /ECONNREFUSED/);
  assert.equal(asked, before, 'the second call asked nothing');
});
