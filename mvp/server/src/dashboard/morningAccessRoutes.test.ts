import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { ChangeFeed, ChangeListener } from '../stream/changeFeed.js';
import { createMorningItem, ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { etDateOf } from '../store/postgres/morningRead.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

/**
 * NEWS-446: Morning is read only by an account whose Morning setting is on (NEWS-447:
 * on by default for the OPERATOR_EMAIL account, and not a setting for anyone else).
 * For everyone else `/api/dashboard` leaves `.morning` out (and the weather tracker and
 * weather-alerts time, which come from the Morning weather card), `/api/morning/*`, the
 * Market series and the weather read marker answer 404, and the live stream does not
 * name `morning`.
 */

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

const OPERATOR = 'operator@example.com';
const TODAY = etDateOf(new Date());
const POSTED = new Date(Date.now() - 60 * 60_000).toISOString();
const ALERTS_AT = new Date(Date.now() - 30 * 60_000).toISOString();

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

/** One post of every Morning card, today in ET, the weather card with an alerts time. */
async function seedMorning(pool: Pool): Promise<void> {
  for (const kind of ['bluf', 'weather', 'market', 'osint'] as const) {
    await createMorningItem(pool, TEST_WRITER, {
      id: `${kind}:${TODAY}`,
      kind,
      body: `Private ${kind} body`,
      link: null,
      postedAt: POSTED,
      data:
        kind === 'weather'
          ? {
              unit: 'F',
              issuedAt: POSTED,
              alertsAt: ALERTS_AT,
              days: [TODAY],
              locations: [{ name: 'Private place', days: [{ high: 50, low: 40 }] }],
            }
          : null,
    });
  }
}

async function serve(t: TestContext, deps: CreateAppDeps): Promise<string> {
  const app = createApp(deps);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function withAccounts(pool: Pool, env: NodeJS.ProcessEnv = {}, extra: Partial<CreateAppDeps> = {}): CreateAppDeps {
  return {
    ingest: { pool, ready: async () => undefined },
    accounts: createAccounts(pool, env),
    operatorEmail: OPERATOR,
    ...extra,
  };
}

function reader(pool: Pool, name = 'reader'): Promise<UserRecord> {
  return createUser(pool, { email: `${name}-${randomUUID()}@example.com`, displayName: name, passwordHash });
}

function operator(pool: Pool): Promise<UserRecord> {
  return createUser(pool, { email: OPERATOR, displayName: 'Operator', passwordHash });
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
  method: 'GET' | 'PUT',
  path: string,
  cookie: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown>; text: string }> {
  const headers: Record<string, string> = { cookie };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const resp = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await resp.text();
  return { status: resp.status, body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>, text };
}

/** Every Morning read for one session, as status plus the parts that carry Morning data. */
async function morningReads(base: string, cookie: string) {
  const dashboard = await call(base, 'GET', '/api/dashboard', cookie);
  const updates = await call(base, 'GET', '/api/dashboard/updates', cookie);
  const card = await call(base, 'GET', `/api/morning/osint/${TODAY}`, cookie);
  const series = await call(base, 'GET', '/api/morning/market/series?days=7', cookie);
  const marker = await call(base, 'PUT', '/api/weather/read-marker', cookie, { readUpTo: POSTED });
  return { dashboard, updates, card, series, marker };
}

/** `markerStatus`: a session with no account has no read place to keep (403, as before). */
function assertMorningOn(reads: Awaited<ReturnType<typeof morningReads>>, markerStatus = 200): void {
  assert.equal(reads.dashboard.status, 200);
  const morning = reads.dashboard.body.morning as Record<string, { body: string } | null>;
  assert.equal(morning.osint?.body, 'Private osint body');
  assert.equal(morning.weather?.body, 'Private weather body');
  assert.deepEqual((reads.dashboard.body.trackers as { weather: unknown }).weather, { newCount: 1 });
  assert.equal((reads.dashboard.body.updates as { alertsAt: unknown }).alertsAt, ALERTS_AT);
  assert.equal((reads.updates.body.updates as { alertsAt: unknown }).alertsAt, ALERTS_AT);
  assert.equal(reads.card.status, 200);
  assert.equal(reads.series.status, 200);
  assert.equal(reads.marker.status, markerStatus);
}

function assertMorningOff(reads: Awaited<ReturnType<typeof morningReads>>): void {
  assert.equal(reads.dashboard.status, 200);
  assert.equal('morning' in reads.dashboard.body, false, 'the dashboard leaves .morning out');
  assert.equal((reads.dashboard.body.trackers as { weather: unknown }).weather, null);
  assert.equal((reads.dashboard.body.updates as { alertsAt: unknown }).alertsAt, null);
  assert.doesNotMatch(reads.dashboard.text, /Private|alertsAt":"/);
  assert.equal(reads.updates.status, 200);
  assert.equal((reads.updates.body.updates as { alertsAt: unknown }).alertsAt, null);
  for (const [name, read] of [
    ['card', reads.card],
    ['series', reads.series],
    ['marker', reads.marker],
  ] as const) {
    assert.equal(read.status, 404, `${name} is 404`);
    assert.deepEqual(read.body, { ok: false, error: 'not found' }, `${name} says only not found`);
  }
}

test('the operator reads Morning: the dashboard cards, the detail page, the Market series and the weather marker', async (t) => {
  const pool = await scratch(t);
  await seedMorning(pool);
  await operator(pool);
  const base = await serve(t, withAccounts(pool));
  assertMorningOn(await morningReads(base, await login(base, { email: OPERATOR, password: 'secret' })));
});

test('another account gets no Morning: no .morning, no weather tracker or alerts time, and 404 from every Morning route', async (t) => {
  const pool = await scratch(t);
  await seedMorning(pool);
  await operator(pool);
  const other = await reader(pool);
  const base = await serve(t, withAccounts(pool));
  const cookie = await login(base, { email: other.email, password: 'secret' });
  assertMorningOff(await morningReads(base, cookie));
  // Even a malformed date or an unknown card says only not found.
  assert.equal((await call(base, 'GET', '/api/morning/osint/not-a-date', cookie)).status, 404);
  assert.equal((await call(base, 'GET', '/api/morning/market/series?days=x', cookie)).status, 404);
});

test('the operator who turns Morning off gets the same answers as another account, and back on again', async (t) => {
  const pool = await scratch(t);
  await seedMorning(pool);
  await operator(pool);
  const base = await serve(t, withAccounts(pool));
  const cookie = await login(base, { email: OPERATOR, password: 'secret' });
  assert.equal((await call(base, 'PUT', '/api/me/settings', cookie, { panels: { morning: false } })).status, 200);
  assertMorningOff(await morningReads(base, cookie));
  assert.equal((await call(base, 'PUT', '/api/me/settings', cookie, { panels: { morning: true } })).status, 200);
  assertMorningOn(await morningReads(base, cookie));
});

test('accounts on: the MVP password signs in as the operator account, which reads Morning', async (t) => {
  const pool = await scratch(t);
  await seedMorning(pool);
  await operator(pool);
  const base = await serve(t, withAccounts(pool, { OPERATOR_EMAIL: OPERATOR }));
  assertMorningOn(await morningReads(base, await login(base, { password: 'pw' })));
});

test('accounts on: an MVP-password session with no account is not the admin and gets no Morning', async (t) => {
  const pool = await scratch(t);
  await seedMorning(pool);
  // No OPERATOR_EMAIL for the accounts, so the password signs in with no account.
  const base = await serve(t, withAccounts(pool));
  assertMorningOff(await morningReads(base, await login(base, { password: 'pw' })));
});

test('accounts off: the MVP password is the operator, as the admin rule says (NEWS-445), and reads Morning', async (t) => {
  const pool = await scratch(t);
  await seedMorning(pool);
  const base = await serve(t, { ingest: { pool, ready: async () => undefined }, operatorEmail: OPERATOR });
  assertMorningOn(await morningReads(base, await login(base, { password: 'pw' })), 403);
});

/** A feed the test drives by hand. */
function manualFeed(): ChangeFeed & { emit: (kinds: Parameters<ChangeListener>[0]) => void } {
  const listeners = new Set<ChangeListener>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    size: () => listeners.size,
    close: async () => undefined,
    emit(kinds) {
      for (const listener of listeners) listener(kinds);
    },
  };
}

function openStream(t: TestContext, base: string, cookie: string): Promise<{ text: () => string }> {
  return new Promise((resolve, reject) => {
    const req = http.get(`${base}/api/stream`, { headers: { cookie } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      t.after(() => void req.destroy());
      resolve({ text: () => body });
    });
    req.on('error', (error) => {
      if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(error);
    });
  });
}

async function until(check: () => boolean, what: string): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > 3_000) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

test('the live stream names morning only to an account with Morning on', async (t) => {
  const pool = await scratch(t);
  await operator(pool);
  const other = await reader(pool);
  const feed = manualFeed();
  const base = await serve(t, withAccounts(pool, {}, { stream: { feed } }));
  const mine = await openStream(t, base, await login(base, { email: OPERATOR, password: 'secret' }));
  const theirs = await openStream(t, base, await login(base, { email: other.email, password: 'secret' }));
  await until(() => feed.size() === 2 && /connected/.test(mine.text()) && /connected/.test(theirs.text()), 'both streams');
  feed.emit(['morning']);
  feed.emit(['breaking', 'morning']);
  await until(() => (mine.text().match(/event: change/g)?.length ?? 0) === 2, 'the operator events');
  await until(() => /"kinds":\["breaking"\]/.test(theirs.text()), 'the other account event');
  assert.match(mine.text(), /data: \{"kinds":\["morning"\]\}/);
  assert.match(mine.text(), /data: \{"kinds":\["breaking","morning"\]\}/);
  // The Morning-only event is not sent at all; the mixed one goes out without morning.
  assert.equal(theirs.text().match(/event: change/g)?.length, 1);
  assert.doesNotMatch(theirs.text(), /morning/);
});

test('a change that lands while the stream reads the Morning setting is held and sent, filtered', async (t) => {
  const pool = await scratch(t);
  const other = await reader(pool);
  const feed = manualFeed();
  let gate: Promise<void> = Promise.resolve();
  const base = await serve(t, {
    ingest: { pool, ready: () => gate },
    accounts: createAccounts(pool, {}),
    operatorEmail: OPERATOR,
    stream: { feed },
  });
  const cookie = await login(base, { email: other.email, password: 'secret' });
  let release: () => void = () => {};
  gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stream = await new Promise<{ text: () => string }>((resolve, reject) => {
    let body = '';
    const req = http.get(`${base}/api/stream`, { headers: { cookie } }, (res) => {
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
    });
    req.on('error', (error) => {
      if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(error);
    });
    t.after(() => void req.destroy());
    resolve({ text: () => body });
  });
  // Subscribed while the setting read waits.
  await until(() => feed.size() === 1, 'the subscription');
  feed.emit(['breaking', 'morning']);
  feed.emit(['morning']);
  release();
  await until(() => /"kinds":\["breaking"\]/.test(stream.text()), 'the held event');
  assert.equal(stream.text().match(/event: change/g)?.length, 1);
  assert.doesNotMatch(stream.text(), /morning/);
});

test('accounts off: a stale cookie that still names an account gets no Morning', async (t) => {
  const pool = await scratch(t);
  await seedMorning(pool);
  await operator(pool);
  // Signed in as the operator account while accounts were on...
  const on = await serve(t, withAccounts(pool));
  const cookie = await login(on, { email: OPERATOR, password: 'secret' });
  // ...then the same cookie on a server with accounts off.
  const off = await serve(t, { ingest: { pool, ready: async () => undefined }, operatorEmail: OPERATOR });
  const dashboard = await call(off, 'GET', '/api/dashboard', cookie);
  assert.equal(dashboard.status, 200);
  assert.equal('morning' in dashboard.body, false);
  assert.equal((await call(off, 'GET', `/api/morning/osint/${TODAY}`, cookie)).status, 404);
  assert.equal((await call(off, 'GET', '/api/morning/market/series', cookie)).status, 404);
});

test('a failed Morning setting read fails closed: 503 from the routes, no morning on the stream', async (t) => {
  const pool = await scratch(t);
  await seedMorning(pool);
  await operator(pool);
  const feed = manualFeed();
  const base = await serve(t, withAccounts(pool, {}, { stream: { feed } }));
  const cookie = await login(base, { email: OPERATOR, password: 'secret' });
  // The settings table goes away, so every Morning setting read throws.
  await pool.query('DROP TABLE user_panel_settings');
  for (const path of ['/api/dashboard', '/api/dashboard/updates', `/api/morning/osint/${TODAY}`, '/api/morning/market/series']) {
    const read = await call(base, 'GET', path, cookie);
    assert.equal(read.status, 503, path);
    assert.doesNotMatch(read.text, /Private|alertsAt":"/, path);
  }
  assert.equal((await call(base, 'PUT', '/api/weather/read-marker', cookie, { readUpTo: POSTED })).status, 503);
  const stream = await openStream(t, base, cookie);
  await until(() => /connected/.test(stream.text()), 'the stream');
  feed.emit(['breaking', 'morning']);
  await until(() => /"kinds":\["breaking"\]/.test(stream.text()), 'the event');
  assert.doesNotMatch(stream.text(), /morning/);
});
