import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import express from 'express';
import type { Pool } from 'pg';
import { addAgent, disableAgent } from '../store/postgres/agentStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { listFeedReports, readStoryChecks } from '../store/postgres/feedReports.js';
import { scratchSchemaPool } from '../testing/dashboardTestDb.js';
import { generateAgentToken, hashAgentToken } from './agentToken.js';
import { createIngestRouter } from './ingestRoutes.js';

/** NEWS-551: a feed's run report, and the one row it keeps. */

type World = {
  pool: Pool;
  clock: { now: string };
  agent: (name: string) => Promise<{ id: string; token: string }>;
  report: (token: string, body: unknown) => Promise<{ status: number; body: any }>;
};

async function world(t: TestContext): Promise<World> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  const clock = { now: '2026-12-30T18:30:00.000Z' };
  const router = createIngestRouter(
    { pool, ready: () => Promise.resolve() },
    { warn: () => undefined, log: () => undefined, now: () => new Date(clock.now) },
  );
  const server = express().use('/api/ingest', router).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ingest/feed-report`;
  return {
    pool,
    clock,
    async agent(name) {
      const token = generateAgentToken();
      const { agent } = await addAgent(pool, { name, tokenHash: hashAgentToken(token) });
      return { id: agent.id, token };
    },
    async report(token, body) {
      const res = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    },
  };
}

const READING = { rows: 35, atLeast: 13, coversTo: '2026-11-30' };
const worked = { feed: 'bls', outcome: 'worked', ...READING };
const at = (iso: string): Date => new Date(iso);

test('each report replaces the last: failures keep their start, a skip changes neither, a good run clears it', async (t) => {
  const w = await world(t);
  const { token } = await w.agent('BLS feeder');
  const send = async (now: string, body: unknown) => {
    w.clock.now = now;
    assert.deepEqual(await w.report(token, body), { status: 200, body: { ok: true } });
    const rows = await listFeedReports(w.pool);
    assert.equal(rows.length, 1);
    return rows[0];
  };
  const good = { lastGoodAt: at('2026-12-28T18:30:00Z'), ...READING };
  const clear = { failingSince: null, failureReason: null };

  assert.deepEqual(await send('2026-12-28T18:30:00Z', worked), { feed: 'bls', reportedAt: at('2026-12-28T18:30:00Z'), ...clear, ...good });
  assert.deepEqual(await send('2026-12-29T18:30:00Z', { feed: 'bls', outcome: 'failed', reason: 'no answer' }), {
    feed: 'bls', reportedAt: at('2026-12-29T18:30:00Z'), failingSince: at('2026-12-29T18:30:00Z'), failureReason: 'no answer', ...good,
  });
  // It read its source this time and failed to post: still failing, with a newer reading.
  const newer = { rows: 36, atLeast: 13, coversTo: '2026-12-31' };
  const failing = { failingSince: at('2026-12-29T18:30:00Z'), failureReason: 'the site refused it' };
  assert.deepEqual(await send('2026-12-30T18:30:00Z', { feed: 'bls', outcome: 'failed', reason: ' the site refused it ', ...newer }), {
    feed: 'bls', reportedAt: at('2026-12-30T18:30:00Z'), ...failing, lastGoodAt: at('2026-12-30T18:30:00Z'), ...newer,
  });
  assert.deepEqual(await send('2026-12-31T18:30:00Z', { feed: 'bls', outcome: 'skipped' }), {
    feed: 'bls', reportedAt: at('2026-12-31T18:30:00Z'), ...failing, lastGoodAt: at('2026-12-30T18:30:00Z'), ...newer,
  });
  assert.deepEqual(await send('2027-01-04T18:30:00Z', worked), {
    feed: 'bls', reportedAt: at('2027-01-04T18:30:00Z'), ...clear, lastGoodAt: at('2027-01-04T18:30:00Z'), ...READING,
  });
});

test('a first report may be a failure or a skip', async (t) => {
  const w = await world(t);
  const eia = await w.agent('eia feeder'); // agent names are matched as the site matches them, whatever their case
  const market = await w.agent('Market feeder');
  assert.equal((await w.report(eia.token, { feed: 'eia', outcome: 'failed', reason: 'cut off' })).status, 200);
  assert.equal((await w.report(market.token, { feed: 'market', outcome: 'skipped' })).status, 200);
  const rows = await listFeedReports(w.pool);
  assert.equal(rows.find((r) => r.feed === 'eia')?.failureReason, 'cut off');
  assert.equal(rows.find((r) => r.feed === 'market')?.lastGoodAt, null);
});

test('only the agent named in the record reports for a feed, and only for a feed there is', async (t) => {
  const w = await world(t);
  const bls = await w.agent('BLS feeder');
  const other = await w.agent('Grok Bot');
  assert.equal((await w.report(other.token, worked)).status, 403);
  assert.equal((await w.report(bls.token, { ...worked, feed: 'eia' })).status, 403);
  assert.equal((await w.report(bls.token, { ...worked, feed: 'nope' })).status, 422);
  assert.equal((await w.report('nope', worked)).status, 401);
  await disableAgent(w.pool, bls.id);
  assert.equal((await w.report(bls.token, worked)).status, 401);
  assert.deepEqual(await listFeedReports(w.pool), []);
});

test('a report that is not whole is refused, and nothing is stored', async (t) => {
  const w = await world(t);
  const { token } = await w.agent('BLS feeder');
  for (const body of [
    [],
    { feed: 'bls' },
    { feed: 'bls', outcome: 'fine' },
    { feed: 'bls', outcome: 'worked' },
    { ...worked, rows: -1 },
    { ...worked, rows: 1.5 },
    { ...worked, coversTo: '2026-02-30' },
    { ...worked, extra: 1 },
    { feed: 'bls', outcome: 'skipped', reason: 'x' },
    { feed: 'bls', outcome: 'failed' },
    { feed: 'bls', outcome: 'failed', reason: ' ' },
    { feed: 'bls', outcome: 'failed', reason: 'x'.repeat(501) },
    { feed: 'bls', outcome: 'failed', reason: 'x', rows: 3 },
  ]) {
    const res = await w.report(token, body);
    assert.equal(res.status, 422, JSON.stringify(body));
    assert.equal(res.body.reason, 'invalid');
  }
  assert.deepEqual(await listFeedReports(w.pool), []);
});

const places = { feed: 'places', outcome: 'worked', ...READING };
const ONE = 'test:story:one';
const TWO = 'test:story:two';

test('each listed story keeps the time of its own last check (NEWS-562)', async (t) => {
  const w = await world(t);
  const { token } = await w.agent('Places feeder');
  const send = async (now: string, body: unknown) => {
    w.clock.now = now;
    assert.deepEqual(await w.report(token, body), { status: 200, body: { ok: true } });
    return (await readStoryChecks(w.pool, 'places'))?.storiesChecked;
  };
  const first = '2026-12-30T18:00:00.000Z';
  const second = '2026-12-30T18:30:00.000Z';
  const third = '2026-12-30T19:00:00.000Z';

  // The older feeder sends no list.
  assert.equal(await send(first, places), null);
  assert.deepEqual(await send(first, { ...places, stories: [ONE, TWO] }), { [ONE]: first, [TWO]: first });
  // A failed run with a reading moves only the stories it lists.
  const failed = { ...places, outcome: 'failed', reason: 'one is gone' };
  assert.deepEqual(await send(second, { ...failed, stories: [TWO] }), { [ONE]: first, [TWO]: second });
  // No reading: nothing moves.
  assert.deepEqual(await send(third, { feed: 'places', outcome: 'failed', reason: 'x' }), { [ONE]: first, [TWO]: second });
  assert.deepEqual(await send(third, { feed: 'places', outcome: 'skipped' }), { [ONE]: first, [TWO]: second });
  assert.deepEqual(await send(third, { ...places, stories: [] }), { [ONE]: first, [TWO]: second });
  // The same report twice, then one stamped earlier than what is stored: no time goes back.
  assert.deepEqual(await send(third, { ...places, stories: [ONE, ONE] }), { [ONE]: third, [TWO]: second });
  assert.deepEqual(await send(third, { ...places, stories: [ONE] }), { [ONE]: third, [TWO]: second });
  assert.deepEqual(await send(first, { ...places, stories: [ONE, TWO, 'test:story:late'] }), { [ONE]: third, [TWO]: second, 'test:story:late': first });
  // A reading without a list clears it, and the next list starts again.
  assert.equal(await send(third, places), null);
  assert.deepEqual(await send(third, { ...places, stories: [] }), {});
});

test('a story list without a reading, or with an id that is none, is refused (NEWS-562)', async (t) => {
  const w = await world(t);
  const { token } = await w.agent('Places feeder');
  const many = (n: number) => Array.from({ length: n }, (_, i) => `test:story:${i}`);
  for (const body of [
    { feed: 'places', outcome: 'failed', reason: 'x', stories: [ONE] },
    { feed: 'places', outcome: 'failed', reason: 'x', stories: [] },
    { feed: 'places', outcome: 'skipped', stories: [ONE] },
    { ...places, stories: ONE },
    { ...places, stories: [''] },
    { ...places, stories: ['two words'] },
    { ...places, stories: ['x'.repeat(201)] },
    { ...places, stories: [1] },
    { ...places, stories: many(101) },
  ]) {
    const res = await w.report(token, body);
    assert.equal(res.status, 422, JSON.stringify(body).slice(0, 200));
    assert.equal(res.body.reason, 'invalid');
  }
  assert.deepEqual(await listFeedReports(w.pool), []);
  assert.equal((await w.report(token, { ...places, stories: many(100) })).status, 200);
});
