import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createMorningItem, ensureDashboardSchema } from './dashboardStore.js';
import { readMarketSeries } from './morningRead.js';
import { softRemove } from './softRemove.js';
import type { JsonObject } from './storeSupport.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER } from '../../testing/dashboardTestDb.js';

/** The Market quote series read (NEWS-380): each card quote's value on the last N posted Market days. */

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

/** Thu Nov 12, 2026, 10:26 PM ET. */
const NOW = new Date('2026-11-13T03:26:00Z');

function quotes(sp: number | null, nasdaq: number | null, vix: number | null): JsonObject {
  const list: JsonObject[] = [];
  if (sp !== null) list.push({ label: 'S&P', value: sp, changePct: 0.4 });
  if (nasdaq !== null) list.push({ label: 'Nasdaq', value: nasdaq, changePct: -0.2 });
  if (vix !== null) list.push({ label: 'VIX', value: vix });
  list.push({ label: 'Dow', value: 40000 });
  return { quotes: list };
}

async function post(pool: Pool, id: string, postedAt: string, data: JsonObject | null) {
  return createMorningItem(pool, TEST_WRITER, { id, kind: 'market', body: `market ${id}`, link: null, postedAt, data });
}

const valuesOf = (series: Awaited<ReturnType<typeof readMarketSeries>>, label: string) =>
  series.quotes.find((q) => q.label === label)?.values;

test('seven posted days with a gap come back oldest first, and unposted days are left out', async (t) => {
  const pool = await scratch(t);
  // Nov 4, 5, 6, 9, 10, 11, 12: the weekend of Nov 7 and 8 has no post.
  const days = ['04', '05', '06', '09', '10', '11', '12'];
  for (const [i, day] of days.entries()) {
    await post(pool, `grok:morning:market:2026-11-${day}`, `2026-11-${day}T12:30:00Z`, quotes(5000 + i, 18000 + i, 14 + i));
  }
  const series = await readMarketSeries(pool, 7, NOW);
  assert.deepEqual(series.days, days.map((d) => `2026-11-${d}`));
  assert.deepEqual(series.quotes.map((q) => q.label), ['S&P', 'Nasdaq', 'VIX']);
  assert.deepEqual(valuesOf(series, 'S&P'), [5000, 5001, 5002, 5003, 5004, 5005, 5006]);
  assert.deepEqual(valuesOf(series, 'VIX'), [14, 15, 16, 17, 18, 19, 20]);
  assert.equal(series.enough, true);
});

test('only the last N posted days are returned', async (t) => {
  const pool = await scratch(t);
  for (const day of ['05', '06', '09', '10', '11']) await post(pool, `market:2026-11-${day}`, `2026-11-${day}T12:00:00Z`, quotes(1, 2, 3));
  const series = await readMarketSeries(pool, 3, NOW);
  assert.deepEqual(series.days, ['2026-11-09', '2026-11-10', '2026-11-11']);
});

test('a correction (:c1) replaces its day, and the latest postedAt wins', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'market:2026-11-10', '2026-11-10T12:00:00Z', quotes(5000, 18000, 15));
  await post(pool, 'grok:morning:market:2026-11-11', '2026-11-11T12:00:00Z', quotes(5100, 18100, 16));
  await post(pool, 'grok:morning:market:2026-11-11:c1', '2026-11-11T13:00:00Z', quotes(5150, 18150, 17));
  const series = await readMarketSeries(pool, 7, NOW);
  assert.deepEqual(series.days, ['2026-11-10', '2026-11-11']);
  assert.deepEqual(valuesOf(series, 'S&P'), [5000, 5150]);
});

test('a removed post is left out, so its day falls back to the earlier post or is dropped', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'market:2026-11-10', '2026-11-10T12:00:00Z', quotes(5000, 18000, 15));
  await post(pool, 'market:2026-11-11', '2026-11-11T12:00:00Z', quotes(5100, 18100, 16));
  await post(pool, 'market:2026-11-11:c1', '2026-11-11T13:00:00Z', quotes(5150, 18150, 17));
  await softRemove(pool, TEST_WRITER, 'morning', 'market:2026-11-11:c1', 'Wrong');
  await softRemove(pool, TEST_WRITER, 'morning', 'market:2026-11-10', 'Wrong');
  const series = await readMarketSeries(pool, 7, NOW);
  assert.deepEqual(series.days, ['2026-11-11']);
  assert.deepEqual(valuesOf(series, 'S&P'), [5100]);
});

test('a post dated after today (ET) is left out', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'market:2026-11-11', '2026-11-11T12:00:00Z', quotes(1, 2, 3));
  await post(pool, 'market:2026-11-12', '2026-11-12T12:00:00Z', quotes(4, 5, 6));
  await post(pool, 'market:2026-11-13', '2026-11-12T23:00:00Z', quotes(7, 8, 9));
  const series = await readMarketSeries(pool, 7, NOW);
  assert.deepEqual(series.days, ['2026-11-11', '2026-11-12']);
});

test('a quote missing on a day is null for that day, and so is a post with no data', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'market:2026-11-10', '2026-11-10T12:00:00Z', quotes(5000, 18000, 15));
  await post(pool, 'market:2026-11-11', '2026-11-11T12:00:00Z', quotes(5100, null, 16));
  await post(pool, 'market:2026-11-12', '2026-11-12T12:00:00Z', null);
  const series = await readMarketSeries(pool, 7, NOW);
  assert.deepEqual(series.days, ['2026-11-10', '2026-11-11', '2026-11-12']);
  assert.deepEqual(valuesOf(series, 'S&P'), [5000, 5100, null]);
  assert.deepEqual(valuesOf(series, 'Nasdaq'), [18000, null, null]);
  assert.deepEqual(valuesOf(series, 'VIX'), [15, 16, null]);
});

test('other cards and non-dated ids are ignored', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'market:2026-11-11', '2026-11-11T12:00:00Z', quotes(5100, 18100, 16));
  await post(pool, 'qa-market-1', '2026-11-12T12:00:00Z', quotes(1, 1, 1));
  await createMorningItem(pool, TEST_WRITER, { id: 'weather:2026-11-12', kind: 'weather', body: 'W', link: null, postedAt: '2026-11-12T12:00:00Z', data: null });
  const series = await readMarketSeries(pool, 7, NOW);
  assert.deepEqual(series.days, ['2026-11-11']);
});

test('fewer than 2 points says so: enough is false, and an empty history is empty, not an error', async (t) => {
  const pool = await scratch(t);
  const none = await readMarketSeries(pool, 7, NOW);
  assert.deepEqual(none.days, []);
  assert.equal(none.enough, false);
  await post(pool, 'market:2026-11-11', '2026-11-11T12:00:00Z', quotes(5100, 18100, 16));
  const one = await readMarketSeries(pool, 7, NOW);
  assert.deepEqual(one.days, ['2026-11-11']);
  assert.equal(one.enough, false);
});
