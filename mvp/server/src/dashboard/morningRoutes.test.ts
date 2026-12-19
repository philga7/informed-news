import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { createMorningItem, ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { etDateOf } from '../store/postgres/morningRead.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

/** GET /api/morning/:card/:date, the Morning detail read (NEWS-367). */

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

/**
 * ET calendar dates relative to today's ET date, since the route reads the server's own
 * clock. Whole calendar days are counted in UTC from today's ET date, so DST does not
 * shift or repeat a day.
 */
const TODAY = etDateOf(new Date());
function etDaysAgo(n: number): string {
  const day = new Date(`${TODAY}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - n);
  return day.toISOString().slice(0, 10);
}

test('signed out is 401, as /api/dashboard is', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  assert.equal((await get(base, `/api/morning/osint/${etDaysAgo(0)}`)).status, 401);
  assert.equal((await get(base, '/api/dashboard')).status, 401);
});

test('a post that day is 200; a gap is the latest earlier post with asOf; prev, next and sameDay come along', async (t) => {
  const pool = await scratch(t);
  const [d5, d3, d1] = [etDaysAgo(5), etDaysAgo(3), etDaysAgo(1)];
  const sections = [{ heading: 'Intel', body: 'Talks and force protection.' }];
  for (const day of [d5, d3, d1]) {
    await createMorningItem(pool, TEST_WRITER, {
      id: `osint:${day}`, kind: 'osint', body: `OSINT ${day}`, link: null, postedAt: `${day}T12:00:00Z`, data: day === d3 ? { sections } : null,
    });
  }
  await createMorningItem(pool, TEST_WRITER, { id: `bluf:${d3}`, kind: 'bluf', body: 'BLUF', link: null, postedAt: `${d3}T11:34:00Z`, data: null });
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base);

  const exact = await get(base, `/api/morning/osint/${d3}`, cookie);
  assert.equal(exact.status, 200);
  assert.deepEqual(exact.body, {
    ok: true,
    card: 'osint',
    requestedDate: d3,
    date: d3,
    asOf: false,
    item: { id: `osint:${d3}`, body: `OSINT ${d3}`, link: null, postedAt: `${d3}T12:00:00.000Z`, data: { sections } },
    writtenBy: { name: 'Test agent' },
    prevDate: d5,
    nextDate: d1,
    sameDay: { bluf: d3, weather: null, market: null },
    recentDays: [d5, d3],
  });

  const gap = await get(base, `/api/morning/osint/${etDaysAgo(4)}`, cookie);
  assert.equal(gap.status, 200);
  assert.equal(gap.body.date, d5);
  assert.equal(gap.body.asOf, true);
  assert.equal(gap.body.requestedDate, etDaysAgo(4));

  const bluf = await get(base, `/api/morning/bluf/${d1}`, cookie);
  assert.equal(bluf.status, 200);
  assert.equal(bluf.body.date, d3);
  assert.deepEqual(bluf.body.breaking, []);
});

test('unknown card and future or pre-first dates are 404; a malformed date is 400; no database is 503', async (t) => {
  const pool = await scratch(t);
  const d2 = etDaysAgo(2);
  await createMorningItem(pool, TEST_WRITER, { id: `market:${d2}`, kind: 'market', body: 'M', link: null, postedAt: `${d2}T12:30:00Z`, data: null });
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base);
  const cases: Array<[string, number]> = [
    [`/api/morning/sports/${d2}`, 404],
    [`/api/morning/market/${etDaysAgo(-2)}`, 404],
    [`/api/morning/market/${etDaysAgo(3)}`, 404],
    ['/api/morning/market/2026-02-30', 400],
    ['/api/morning/market/yesterday', 400],
  ];
  for (const [path, status] of cases) {
    const res = await get(base, path, cookie);
    assert.equal(res.status, status, path);
    assert.equal(res.body.ok, false);
    assert.equal(typeof res.body.error, 'string');
  }
  const none = await serve(t, { ingest: ingest(null) });
  const noneCookie = await login(none);
  assert.equal((await get(none, `/api/morning/market/${d2}`, noneCookie)).status, 503);
  // Who may read Morning is checked first (NEWS-446), and that needs the database.
  assert.equal((await get(none, '/api/morning/market/2026-02-30', noneCookie)).status, 503);
});

test('the read writes nothing', async (t) => {
  const pool = await scratch(t);
  const d1 = etDaysAgo(1);
  await createMorningItem(pool, TEST_WRITER, { id: `weather:${d1}`, kind: 'weather', body: 'W', link: null, postedAt: `${d1}T11:32:00Z`, data: null });
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base);
  const count = async () => (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM read_markers')).rows[0]?.n;
  const before = await count();
  assert.equal((await get(base, `/api/morning/weather/${d1}`, cookie)).status, 200);
  assert.equal(await count(), before);
});
