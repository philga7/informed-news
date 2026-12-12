import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { createMorningItem, ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { etDateOf } from '../store/postgres/morningRead.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

/** GET /api/morning/market/series, the Market quote series read (NEWS-380). */

const saved = {
  SESSION_SECRET: process.env.SESSION_SECRET,
  MVP_PASSWORD: process.env.MVP_PASSWORD,
  MVP_PASSWORD_HASH: process.env.MVP_PASSWORD_HASH,
};

before(async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  const pool = testPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  await pool.end();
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

function ingest(pool: Pool | null): IngestConfig {
  return { pool, ready: async () => undefined };
}

async function login(base: string): Promise<string> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'pw' }),
  });
  assert.equal(resp.status, 200, await resp.text());
  return resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; ');
}

async function get(base: string, path: string, cookie = ''): Promise<{ status: number; body: Record<string, unknown> }> {
  const resp = await fetch(`${base}${path}`, { headers: cookie ? { cookie } : {} });
  return { status: resp.status, body: (await resp.json()) as Record<string, unknown> };
}

const TODAY = etDateOf(new Date());
function etDaysAgo(n: number): string {
  const day = new Date(`${TODAY}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - n);
  return day.toISOString().slice(0, 10);
}

async function postMarket(pool: Pool, day: string, sp: number, suffix = '') {
  await createMorningItem(pool, TEST_WRITER, {
    id: `grok:morning:market:${day}${suffix}`,
    kind: 'market',
    body: 'Market',
    link: null,
    postedAt: `${day}T14:00:00Z`,
    data: { quotes: [{ label: 'S&P', value: sp }, { label: 'Nasdaq', value: sp * 3 }, { label: 'VIX', value: 15 }] },
  });
}

test('signed out is 401', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  assert.equal((await get(base, '/api/morning/market/series')).status, 401);
});

test('a signed-in read returns the series, oldest first, and is not mistaken for a date', async (t) => {
  const pool = await scratch(t);
  for (const [i, n] of [5, 3, 1].entries()) await postMarket(pool, etDaysAgo(n), 5000 + i);
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base);
  const res = await get(base, '/api/morning/market/series?days=7', cookie);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    ok: true,
    limit: 7,
    days: [etDaysAgo(5), etDaysAgo(3), etDaysAgo(1)],
    quotes: [
      { label: 'S&P', values: [5000, 5001, 5002] },
      { label: 'Nasdaq', values: [15000, 15003, 15006] },
      { label: 'VIX', values: [15, 15, 15] },
    ],
    enough: true,
  });
  // The dated read still works beside it.
  assert.equal((await get(base, `/api/morning/market/${etDaysAgo(1)}`, cookie)).status, 200);
});

test('days defaults to 7, is clamped to 2-30, and anything else is 400', async (t) => {
  const pool = await scratch(t);
  await postMarket(pool, etDaysAgo(1), 5000);
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base);
  assert.equal((await get(base, '/api/morning/market/series', cookie)).body.limit, 7);
  assert.equal((await get(base, '/api/morning/market/series?days=1', cookie)).body.limit, 2);
  assert.equal((await get(base, '/api/morning/market/series?days=0', cookie)).body.limit, 2);
  assert.equal((await get(base, '/api/morning/market/series?days=99', cookie)).body.limit, 30);
  assert.equal((await get(base, '/api/morning/market/series?days=30', cookie)).body.limit, 30);
  assert.equal((await get(base, '/api/morning/market/series?days=99999999999', cookie)).body.limit, 30);
  for (const bad of ['abc', '', '3.5', '-4', '1e1', '7&days=8', ' 7', '0x10']) {
    const res = await get(base, `/api/morning/market/series?days=${encodeURIComponent(bad)}`, cookie);
    assert.equal(res.status, 400, bad);
    assert.equal(res.body.ok, false, bad);
  }
  assert.equal((await get(base, '/api/morning/market/series?days=3&days=4', cookie)).status, 400);
});

test('fewer than 2 posted days says so plainly', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base);
  const empty = await get(base, '/api/morning/market/series', cookie);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.days, []);
  assert.equal(empty.body.enough, false);
  await postMarket(pool, etDaysAgo(1), 5000);
  const one = await get(base, '/api/morning/market/series', cookie);
  assert.equal(one.body.enough, false);
  assert.deepEqual(one.body.days, [etDaysAgo(1)]);
});

test('no database is 503', async (t) => {
  const base = await serve(t, { ingest: ingest(null) });
  const cookie = await login(base);
  assert.equal((await get(base, '/api/morning/market/series', cookie)).status, 503);
});
