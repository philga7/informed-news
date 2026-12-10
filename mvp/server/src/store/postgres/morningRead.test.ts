import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createBreakingItem, createMorningItem, ensureDashboardSchema } from './dashboardStore.js';
import { etDateOf, morningDayOfId, readMorningDay } from './morningRead.js';
import { softRemove } from './softRemove.js';
import { createUser } from './userStore.js';
import type { JsonObject } from './storeSupport.js';
import type { MorningKind } from './vocabulary.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER } from '../../testing/dashboardTestDb.js';

/**
 * The Morning detail read (NEWS-367): one card's post for one ET day, the day
 * fallback, the nearest posted days, and the other cards' days.
 */

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

const VIEWER = { userId: null, admin: false };
/** Thu Nov 12, 2026, 10:26 PM ET: the mockup's clock. */
const NOW = new Date('2026-11-13T03:26:00Z');

async function post(pool: Pool, kind: MorningKind, id: string, postedAt: string, data: JsonObject | null = null) {
  return createMorningItem(pool, TEST_WRITER, { id, kind, body: `${kind} ${id}`, link: null, postedAt, data });
}

test('etDateOf is the America/New_York calendar date', () => {
  assert.equal(etDateOf(new Date('2026-11-13T03:26:00Z')), '2026-11-12');
  assert.equal(etDateOf(new Date('2026-11-13T05:00:00Z')), '2026-11-13');
  assert.equal(etDateOf(new Date('2026-07-01T03:59:00Z')), '2026-06-30');
});

test('the day comes from an id ending <card>:<YYYY-MM-DD>, after any prefix, with an optional :c<n>', () => {
  assert.equal(morningDayOfId('osint', 'osint:2026-11-12'), '2026-11-12');
  assert.equal(morningDayOfId('osint', 'grok:morning:osint:2026-11-12'), '2026-11-12');
  assert.equal(morningDayOfId('osint', 'grok:morning:osint:2026-11-12:c1'), '2026-11-12');
  assert.equal(morningDayOfId('osint', 'grok:morning:osint:2026-11-12:c12'), '2026-11-12');
  for (const id of [
    'grok:morning:weather:2026-11-12',
    'xosint:2026-11-12',
    'grok:morning:osint:2026-11-12:intel',
    'grok:morning:osint:2026-11-12:c0',
    'grok:morning:osint:2026-11-12:c',
    'grok:morning:osint:2026-02-30',
    'grok:morning:osint:2026-11-123',
    'qa-osint-1',
  ]) {
    assert.equal(morningDayOfId('osint', id), null, id);
  }
});

test("Grok Bot's ids are reachable, and a later correction for the same day is the one shown", async (t) => {
  const pool = await scratch(t);
  await post(pool, 'osint', 'grok:morning:osint:2026-11-11', '2026-11-11T12:00:00Z');
  await post(pool, 'osint', 'grok:morning:osint:2026-11-12', '2026-11-12T12:00:00Z');
  await post(pool, 'osint', 'grok:morning:osint:2026-11-12:c1', '2026-11-12T13:00:00Z');
  const day = await readMorningDay(pool, VIEWER, 'osint', '2026-11-12', NOW);
  assert.equal(day.status, 'ok');
  if (day.status !== 'ok') return;
  assert.equal(day.answer.item.id, 'grok:morning:osint:2026-11-12:c1');
  assert.equal(day.answer.prevDate, '2026-11-11');

  await softRemove(pool, TEST_WRITER, 'morning', 'grok:morning:osint:2026-11-12:c1', 'Wrong');
  const back = await readMorningDay(pool, VIEWER, 'osint', '2026-11-12', NOW);
  assert.equal(back.status === 'ok' && back.answer.item.id, 'grok:morning:osint:2026-11-12');
});

test('a post whose id is dated after today is not reachable and is not a next or same day', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'osint', 'osint:2026-11-12', '2026-11-12T12:00:00Z');
  await post(pool, 'osint', 'osint:2026-11-13', '2026-11-12T23:00:00Z');
  await post(pool, 'bluf', 'bluf:2026-11-12', '2026-11-12T11:34:00Z');
  const day = await readMorningDay(pool, VIEWER, 'osint', '2026-11-12', NOW);
  assert.equal(day.status === 'ok' && day.answer.nextDate, null);
  assert.equal((await readMorningDay(pool, VIEWER, 'osint', '2026-11-13', NOW)).status, 'not_found');
  const bluf = await readMorningDay(pool, VIEWER, 'bluf', '2026-11-12', NOW);
  assert.equal(bluf.status === 'ok' && bluf.answer.sameDay.osint, '2026-11-12');
});

test('a post on the day reads back with its writer and nearest days; a gap falls back with asOf', async (t) => {
  const pool = await scratch(t);
  const sections = [{ heading: 'Intel', body: 'Talks and force protection.', sources: [{ label: 'Reuters', url: 'https://e.com' }] }];
  await post(pool, 'osint', 'osint:2026-11-06', '2026-11-06T12:00:00Z');
  await post(pool, 'osint', 'osint:2026-11-10', '2026-11-10T12:00:00Z', { watch: 'UK bases.', sections });
  await post(pool, 'osint', 'osint:2026-11-12', '2026-11-12T12:00:00Z');

  const day = await readMorningDay(pool, VIEWER, 'osint', '2026-11-10', NOW);
  assert.equal(day.status, 'ok');
  if (day.status !== 'ok') return;
  assert.equal(day.answer.card, 'osint');
  assert.equal(day.answer.requestedDate, '2026-11-10');
  assert.equal(day.answer.date, '2026-11-10');
  assert.equal(day.answer.asOf, false);
  assert.equal(day.answer.item.id, 'osint:2026-11-10');
  assert.equal(day.answer.item.postedAt, '2026-11-10T12:00:00.000Z');
  assert.deepEqual(day.answer.item.data, { watch: 'UK bases.', sections });
  assert.deepEqual(day.answer.writtenBy, { name: 'Test agent' });
  assert.equal(day.answer.prevDate, '2026-11-06');
  assert.equal(day.answer.nextDate, '2026-11-12');
  assert.equal('breaking' in day.answer, false, 'only BLUF carries Breaking');

  // Sat Nov 7 to Mon Nov 9 have no post: the weekend gap opens Fri Nov 6.
  const gap = await readMorningDay(pool, VIEWER, 'osint', '2026-11-08', NOW);
  assert.equal(gap.status, 'ok');
  if (gap.status !== 'ok') return;
  assert.equal(gap.answer.requestedDate, '2026-11-08');
  assert.equal(gap.answer.date, '2026-11-06');
  assert.equal(gap.answer.asOf, true);
  assert.equal(gap.answer.prevDate, null);
  assert.equal(gap.answer.nextDate, '2026-11-10');

  const latest = await readMorningDay(pool, VIEWER, 'osint', '2026-11-12', NOW);
  assert.equal(latest.status === 'ok' && latest.answer.nextDate, null);
});

test('a future date, a date before the first post, and a bad date are refused', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'market', 'market:2026-11-10', '2026-11-10T12:30:00Z');
  assert.equal((await readMorningDay(pool, VIEWER, 'market', '2026-11-13', NOW)).status, 'not_found', 'after today in ET');
  assert.equal((await readMorningDay(pool, VIEWER, 'market', '2026-11-12', NOW)).status, 'ok', 'today in ET');
  assert.equal((await readMorningDay(pool, VIEWER, 'market', '2026-11-09', NOW)).status, 'not_found');
  assert.equal((await readMorningDay(pool, VIEWER, 'bluf', '2026-11-12', NOW)).status, 'not_found', 'a card with no posts');
  for (const bad of ['2026-11-1', '2026-02-30', 'today', '2026-11-12T00:00']) {
    assert.equal((await readMorningDay(pool, VIEWER, 'market', bad, NOW)).status, 'bad_date', bad);
  }
});

test('removed posts are skipped, ids not shaped <card>:<date> are not reachable, and the latest post of a day wins', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'weather', 'weather:2026-11-09', '2026-11-09T11:30:00Z');
  await post(pool, 'weather', 'weather:2026-11-10', '2026-11-10T11:30:00Z');
  await post(pool, 'weather', 'qa-weather-1', '2026-11-11T11:30:00Z');
  await post(pool, 'weather', 'osint:2026-11-11', '2026-11-11T11:30:00Z');
  await post(pool, 'weather', 'weather:2026-02-30', '2026-11-11T11:30:00Z');
  await softRemove(pool, TEST_WRITER, 'morning', 'weather:2026-11-10', 'Wrong grid');

  const day = await readMorningDay(pool, VIEWER, 'weather', '2026-11-11', NOW);
  assert.equal(day.status, 'ok');
  if (day.status !== 'ok') return;
  assert.equal(day.answer.date, '2026-11-09');
  assert.equal(day.answer.asOf, true);
  assert.equal(day.answer.nextDate, null);

  await softRemove(pool, TEST_WRITER, 'morning', 'weather:2026-11-09', 'Wrong grid');
  assert.equal((await readMorningDay(pool, VIEWER, 'weather', '2026-11-11', NOW)).status, 'not_found');
});

test('sameDay gives each other card its own day for the requested date', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'bluf', 'bluf:2026-11-12', '2026-11-12T11:34:00Z');
  await post(pool, 'weather', 'weather:2026-11-12', '2026-11-12T11:32:00Z');
  await post(pool, 'market', 'market:2026-11-11', '2026-11-11T12:30:00Z');
  const day = await readMorningDay(pool, VIEWER, 'bluf', '2026-11-12', NOW);
  assert.equal(day.status, 'ok');
  if (day.status !== 'ok') return;
  assert.deepEqual(day.answer.sameDay, { weather: '2026-11-12', market: '2026-11-11', osint: null });
});

test('writtenBy names a user by display name, and is null with no recorded writer', async (t) => {
  const pool = await scratch(t);
  const user = await createUser(pool, { email: `u-${randomUUID()}@example.com`, displayName: 'Phil', passwordHash: 'x'.repeat(60) });
  await createMorningItem(pool, { userId: user.id }, { id: 'osint:2026-11-11', kind: 'osint', body: 'b', link: null, postedAt: '2026-11-11T12:00:00Z', data: null });
  await pool.query(
    `INSERT INTO morning_items (id, kind, body, link, posted_at, data) VALUES ('osint:2026-11-12', 'osint', 'b', null, '2026-11-12T12:00:00Z', null)`,
  );
  const byUser = await readMorningDay(pool, VIEWER, 'osint', '2026-11-11', NOW);
  assert.deepEqual(byUser.status === 'ok' && byUser.answer.writtenBy, { name: 'Phil' });
  const unclaimed = await readMorningDay(pool, VIEWER, 'osint', '2026-11-12', NOW);
  assert.equal(unclaimed.status === 'ok' && unclaimed.answer.writtenBy, null);
});

test("BLUF carries the shown day's Breaking, newest first, under the dashboard's rules and never after now", async (t) => {
  const pool = await scratch(t);
  await post(pool, 'bluf', 'bluf:2026-11-11', '2026-11-11T11:34:00Z');
  const ping = (id: string, occurredAt: string) =>
    createBreakingItem(pool, TEST_WRITER, { id, occurredAt, headline: `H ${id}`, label: 'reported', sourceName: null, via: null, url: null, storyId: null, entryId: null });
  await ping('b-before', '2026-11-11T04:59:00Z'); // 11:59 PM ET Nov 10
  await ping('b-start', '2026-11-11T05:00:00Z'); // 12:00 AM ET Nov 11
  await ping('b-noon', '2026-11-11T17:00:00Z');
  await ping('b-late', '2026-11-12T04:59:00Z'); // 11:59 PM ET Nov 11
  await ping('b-next', '2026-11-12T05:00:00Z');
  await ping('b-removed', '2026-11-11T18:00:00Z');
  await softRemove(pool, TEST_WRITER, 'breaking', 'b-removed', 'Wrong');

  // Asked for Nov 12 (no BLUF): the shown day is Nov 11, and its Breaking is Nov 11's.
  const day = await readMorningDay(pool, VIEWER, 'bluf', '2026-11-12', NOW);
  assert.equal(day.status, 'ok');
  if (day.status !== 'ok') return;
  assert.equal(day.answer.date, '2026-11-11');
  assert.deepEqual(day.answer.breaking?.map((b) => b.id), ['b-late', 'b-noon', 'b-start']);

  const admin = await readMorningDay(pool, { userId: null, admin: true }, 'bluf', '2026-11-11', NOW);
  assert.deepEqual(admin.status === 'ok' && admin.answer.breaking?.map((b) => b.id), ['b-late', 'b-removed', 'b-noon', 'b-start']);

  const early = await readMorningDay(pool, VIEWER, 'bluf', '2026-11-11', new Date('2026-11-11T17:30:00Z'));
  assert.deepEqual(early.status === 'ok' && early.answer.breaking?.map((b) => b.id), ['b-noon', 'b-start']);
});

test('the read writes nothing', async (t) => {
  const pool = await scratch(t);
  await post(pool, 'osint', 'osint:2026-11-12', '2026-11-12T12:00:00Z');
  const before = await pool.query('SELECT count(*)::int AS n FROM read_markers');
  await readMorningDay(pool, VIEWER, 'osint', '2026-11-12', NOW);
  const after = await pool.query('SELECT count(*)::int AS n FROM read_markers');
  assert.equal(after.rows[0].n, before.rows[0].n);
});

test('the read returns a handful of rows however many posts are stored (NEWS-370)', async (t) => {
  const pool = await scratch(t);
  // 300 earlier OSINT days plus an id with an impossible date, then one post on the day.
  const values: string[] = [];
  const params: unknown[] = [];
  for (let i = 1; i <= 300; i++) {
    const day = new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
    params.push(`grok:morning:osint:${day}`, `${day}T12:00:00Z`);
    values.push(`($${params.length - 1}, 'osint', 'b', null, $${params.length}::timestamptz, null, 'test-agent')`);
  }
  await pool.query(
    `INSERT INTO morning_items (id, kind, body, link, posted_at, data, written_by_agent_id) VALUES ${values.join(', ')}`,
    params,
  );
  await post(pool, 'osint', 'grok:morning:osint:2026-11-11', '2026-11-11T12:00:00Z');
  await post(pool, 'osint', 'osint:2026-02-30', '2026-11-12T12:00:00Z');
  await post(pool, 'weather', 'weather:2026-11-12', '2026-11-12T11:32:00Z');

  const seen: number[] = [];
  const counting = new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop !== 'query') return Reflect.get(target, prop, receiver);
      return async (...args: unknown[]) => {
        const result = await (target.query as (...a: unknown[]) => Promise<{ rows: unknown[] }>)(...args);
        seen.push(result.rows.length);
        return result;
      };
    },
  }) as Pool;

  const day = await readMorningDay(counting, VIEWER, 'osint', '2026-11-12', NOW);
  assert.equal(day.status, 'ok');
  if (day.status !== 'ok') return;
  assert.equal(day.answer.date, '2026-11-11', 'the impossible date is skipped');
  assert.equal(day.answer.asOf, true);
  assert.equal(day.answer.prevDate, '2026-10-28');
  assert.equal(day.answer.nextDate, null);
  assert.deepEqual(day.answer.sameDay, { bluf: null, weather: '2026-11-12', market: null });
  const total = seen.reduce((a, b) => a + b, 0);
  assert.ok(total <= 8, `read ${total} rows over ${seen.length} queries`);
});

test('recentDays lists the card posted days in the 7 days ending at the requested date (NEWS-368)', async (t) => {
  const pool = await scratch(t);
  for (const day of ['2026-11-04', '2026-11-06', '2026-11-09', '2026-11-10', '2026-11-12']) {
    await post(pool, 'osint', `grok:morning:osint:${day}`, `${day}T12:00:00Z`);
  }
  await post(pool, 'weather', 'weather:2026-11-11', '2026-11-11T11:32:00Z');
  await softRemove(pool, TEST_WRITER, 'morning', 'grok:morning:osint:2026-11-10', 'Wrong');

  const day = await readMorningDay(pool, VIEWER, 'osint', '2026-11-12', NOW);
  assert.equal(day.status === 'ok' && day.answer.recentDays.join(), '2026-11-06,2026-11-09,2026-11-12');

  // Asked for a day with no post: the 7 days still end at the requested date.
  const asOf = await readMorningDay(pool, VIEWER, 'osint', '2026-11-11', NOW);
  assert.equal(asOf.status === 'ok' && asOf.answer.date, '2026-11-09');
  assert.equal(asOf.status === 'ok' && asOf.answer.recentDays.join(), '2026-11-06,2026-11-09');
});

