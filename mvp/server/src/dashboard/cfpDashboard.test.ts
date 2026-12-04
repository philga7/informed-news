import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import {
  createCfpRoundupItem,
  ensureDashboardSchema,
  setCfpDayNote,
} from '../store/postgres/dashboardStore.js';
import { readCfp } from '../store/postgres/cfpRead.js';
import { markRead, readMarker } from '../store/postgres/readMarkerStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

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

function ingest(pool: Pool | null, ready: () => Promise<void> = async () => undefined): IngestConfig {
  return { pool, ready };
}

async function login(base: string, body: { password: string; email?: string }): Promise<string> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await resp.text();
  assert.equal(resp.status, 200, text);
  return resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; ');
}

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, { email: `${name}-${randomUUID()}@example.com`, displayName: name, passwordHash });
}

type Cfp = {
  items: { id: string; roundupAt: string; title: string; url: string | null; topic: string | null; sourceName: string | null; status: string | null }[];
  newCount: number;
  readUpTo: string | null;
  footer: { day: string; stillWorking: string | null; dropped: string | null } | null;
};

async function getDashboard(base: string, cookie = ''): Promise<{ status: number; body: Record<string, unknown>; cfp: Cfp }> {
  const resp = await fetch(`${base}/api/dashboard`, { headers: cookie ? { cookie } : {} });
  const body = (await resp.json()) as Record<string, unknown>;
  return { status: resp.status, body, cfp: body.cfp as Cfp };
}

async function putCfpMarker(
  base: string,
  cookie: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const resp = await fetch(`${base}/api/cfp/read-marker`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  });
  return { status: resp.status, body: (await resp.json()) as Record<string, unknown> };
}

async function item(pool: Pool, id: string, roundupAt: string, extra: Record<string, unknown> = {}) {
  return createCfpRoundupItem(pool, TEST_WRITER, { id, roundupAt, title: `Title ${id}`, url: null, ...extra });
}

const T1 = '2026-11-30T12:00:00.000Z';
const T2 = '2026-12-01T12:00:00.000Z';

test('empty state: no items, no count, no footer', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const dash = await getDashboard(base, cookie);
  assert.equal(dash.status, 200);
  assert.deepEqual(dash.cfp, { items: [], newCount: 0, readUpTo: null, footer: null });
});

test('items: newest roundup first, in-roundup order by id length then id, nulls kept', async (t) => {
  const pool = await scratch(t);
  await item(pool, 'r2:10', T2);
  await item(pool, 'r2:2', T2, { url: 'https://example.com/a', topic: 'ai', sourceName: 'Src', status: 'working' });
  await item(pool, 'r2:1', T2);
  await item(pool, 'r1:1', T1);
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const { cfp } = await getDashboard(base, cookie);
  assert.deepEqual(cfp.items.map((i) => i.id), ['r2:1', 'r2:2', 'r2:10', 'r1:1']);
  assert.deepEqual(cfp.items[1], {
    id: 'r2:2',
    roundupAt: T2,
    title: 'Title r2:2',
    url: 'https://example.com/a',
    topic: 'ai',
    sourceName: 'Src',
    status: 'working',
  });
  assert.deepEqual(cfp.items[0], {
    id: 'r2:1',
    roundupAt: T2,
    title: 'Title r2:1',
    url: null,
    topic: null,
    sourceName: null,
    status: null,
  });
});

test('the list is capped at 100 and newCount counts all items', async (t) => {
  const pool = await scratch(t);
  const start = Date.parse(T1);
  for (let i = 0; i < 105; i += 1) {
    await item(pool, `cap:${i}`, new Date(start + i * 60_000).toISOString());
  }
  const accountBase = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const reader = await user(pool, 'reader');
  const cookie = await login(accountBase, { email: reader.email, password: 'secret' });
  const { cfp } = await getDashboard(accountBase, cookie);
  assert.equal(cfp.items.length, 100);
  assert.equal(cfp.items[0]?.id, 'cap:104');
  assert.equal(cfp.items[99]?.id, 'cap:5');
  assert.equal(cfp.newCount, 105);
  assert.equal(cfp.readUpTo, null);
});

test('footer is the note with the latest day, or null', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  assert.equal((await getDashboard(base, cookie)).cfp.footer, null);
  await setCfpDayNote(pool, TEST_WRITER, { day: '2026-12-01', stillWorking: 'old', dropped: null });
  await setCfpDayNote(pool, TEST_WRITER, { day: '2026-12-02', stillWorking: 'a', dropped: 'b' });
  await setCfpDayNote(pool, TEST_WRITER, { day: '2026-11-15', stillWorking: 'older', dropped: null });
  assert.deepEqual((await getDashboard(base, cookie)).cfp.footer, {
    day: '2026-12-02',
    stillWorking: 'a',
    dropped: 'b',
  });
});

test('newCount and readUpTo are per user; a null read_up_to counts everything', async (t) => {
  const pool = await scratch(t);
  await item(pool, 'a:1', T1);
  await item(pool, 'b:1', T2);
  await item(pool, 'b:2', T2);
  const one = await user(pool, 'one');
  const two = await user(pool, 'two');
  const three = await user(pool, 'three');
  await markRead(pool, one.id, { kind: 'cfp' }, T1);
  await pool.query(
    `INSERT INTO read_markers (user_id, tracker_kind, tracker_id, last_opened_at) VALUES ($1, 'cfp', NULL, now())`,
    [three.id],
  );
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const asOne = (await getDashboard(base, await login(base, { email: one.email, password: 'secret' }))).cfp;
  const asTwo = (await getDashboard(base, await login(base, { email: two.email, password: 'secret' }))).cfp;
  const asThree = (await getDashboard(base, await login(base, { email: three.email, password: 'secret' }))).cfp;
  assert.equal(asOne.newCount, 2);
  assert.equal(asOne.readUpTo, T1);
  assert.equal(asTwo.newCount, 3);
  assert.equal(asTwo.readUpTo, null);
  assert.equal(asThree.newCount, 3);
  assert.equal(asThree.readUpTo, null);
});

test('a session with no account still sees the list and footer, with no +N', async (t) => {
  const pool = await scratch(t);
  await item(pool, 'a:1', T1);
  await setCfpDayNote(pool, TEST_WRITER, { day: '2026-12-02', stillWorking: 'x', dropped: null });
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const { cfp } = await getDashboard(base, cookie);
  assert.equal(cfp.items.length, 1);
  assert.equal(cfp.newCount, 0);
  assert.equal(cfp.readUpTo, null);
  assert.equal(cfp.footer?.day, '2026-12-02');
});

test('CFP items do not change trackers', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const reader = await user(pool, 'reader');
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const before = (await getDashboard(base, cookie)).body.trackers;
  await item(pool, 'a:1', T1);
  const after = await getDashboard(base, cookie);
  assert.equal(after.cfp.newCount, 1);
  assert.deepEqual(after.body.trackers, before);
});

test('PUT /api/cfp/read-marker: forward-only, one marker per user, others unaffected', async (t) => {
  const pool = await scratch(t);
  await item(pool, 'a:1', T1);
  await item(pool, 'b:1', T2);
  const one = await user(pool, 'one');
  const two = await user(pool, 'two');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const oneCookie = await login(base, { email: one.email, password: 'secret' });
  const twoCookie = await login(base, { email: two.email, password: 'secret' });

  const first = await putCfpMarker(base, oneCookie, { readUpTo: T2 });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { ok: true, readUpTo: T2, lastOpenedAt: null });
  const back = await putCfpMarker(base, oneCookie, { readUpTo: T1 });
  assert.equal(back.status, 200);
  assert.equal(back.body.readUpTo, T2);

  const rows = await pool.query(`SELECT 1 FROM read_markers WHERE user_id = $1 AND tracker_kind = 'cfp'`, [one.id]);
  assert.equal(rows.rowCount, 1);
  assert.equal(await readMarker(pool, two.id, { kind: 'cfp' }), null);

  const dash = await getDashboard(base, oneCookie);
  assert.equal(dash.cfp.newCount, 0);
  assert.equal(dash.cfp.readUpTo, T2);
  assert.equal((await getDashboard(base, twoCookie)).cfp.newCount, 2);
});

test('PUT /api/cfp/read-marker: 403, 400s, and no change on refusal', async (t) => {
  const pool = await scratch(t);
  const one = await user(pool, 'one');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const noAccount = await login(base, { password: 'pw' });
  const cookie = await login(base, { email: one.email, password: 'secret' });

  const denied = await putCfpMarker(base, noAccount, { readUpTo: T1 });
  assert.equal(denied.status, 403);
  assert.deepEqual(denied.body, { ok: false, error: 'needs an account' });

  const empty = await putCfpMarker(base, cookie, { readUpTo: T1 });
  assert.equal(empty.status, 400);
  assert.deepEqual(empty.body, { ok: false, error: 'readUpTo is after the newest roundup' });

  await item(pool, 'a:1', T1);
  const bad = { ok: false, error: 'readUpTo must be a time' };
  for (const body of [{}, { readUpTo: 5 }, { readUpTo: 'not a time' }, { openedAt: T1 }]) {
    const resp = await putCfpMarker(base, cookie, body);
    assert.equal(resp.status, 400);
    assert.deepEqual(resp.body, bad);
  }
  const later = await putCfpMarker(base, cookie, { readUpTo: T2 });
  assert.equal(later.status, 400);
  assert.deepEqual(later.body, { ok: false, error: 'readUpTo is after the newest roundup' });
  assert.equal(await readMarker(pool, one.id, { kind: 'cfp' }), null);
});

test('CFP routes: 503 with no database, a rejected ready(), or a failed query', async (t) => {
  const none = await serve(t, { ingest: ingest(null) });
  const noneCookie = await login(none, { password: 'pw' });
  const put = await putCfpMarker(none, noneCookie, { readUpTo: T1 });
  assert.equal(put.status, 503);
  assert.deepEqual(put.body, { ok: false, error: 'data unavailable' });

  const failing = {
    query: () => Promise.reject(new Error('SELECT secret_table FROM nowhere')),
  } as unknown as Pool;
  const broken = await serve(t, { ingest: ingest(failing) });
  const cookie = await login(broken, { password: 'pw' });
  const dash = await getDashboard(broken, cookie);
  assert.equal(dash.status, 503);
  assert.equal(JSON.stringify(dash.body).includes('secret_table'), false);
});

test('a removed CFP item is a stub in place and a removed footer day is skipped', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  await item(pool, 'live:1', T1);
  await item(pool, 'gone:1', T2);
  await setCfpDayNote(pool, TEST_WRITER, { day: '2026-12-01', stillWorking: 'older', dropped: null });
  await setCfpDayNote(pool, TEST_WRITER, { day: '2026-12-02', stillWorking: 'latest', dropped: 'x' });
  const at = new Date('2026-12-03T03:30:00.000Z');
  await softRemove(pool, TEST_WRITER, 'cfp_item', 'gone:1', 'duplicate', at);
  await softRemove(pool, TEST_WRITER, 'cfp_day_note', '2026-12-02', 'wrong day', at);

  const cfp = await readCfp(pool, reader.id);
  assert.deepEqual(
    cfp.items.map((row) => row.id),
    ['gone:1', 'live:1'],
  );
  assert.deepEqual(cfp.items[0], { id: 'gone:1', removed: true, text: 'Removed on 2026-12-02: duplicate' });
  assert.equal(JSON.stringify(cfp.items[0]).includes('Title gone:1'), false);
  assert.equal(cfp.items[1] && 'title' in cfp.items[1] ? cfp.items[1].title : undefined, 'Title live:1');
  assert.deepEqual(cfp.footer, { day: '2026-12-01', stillWorking: 'older', dropped: null });
  // NEWS-336: a removed row is not new for anyone.
  assert.equal(cfp.newCount, 1);

  await softRemove(pool, TEST_WRITER, 'cfp_day_note', '2026-12-01', 'also wrong', at);
  assert.equal((await readCfp(pool, null)).footer, null);
});

