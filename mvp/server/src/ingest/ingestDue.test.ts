import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import express from 'express';
import type { Pool } from 'pg';
import { addAgent } from '../store/postgres/agentStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { checkState } from '../store/postgres/dueChecks.js';
import { createUser } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_TOKEN } from '../testing/dashboardTestDb.js';
import { generateAgentToken, hashAgentToken } from './agentToken.js';
import { createIngestRouter } from './ingestRoutes.js';

/** The due read (NEWS-378): fixed ids and a fixed clock, so each test gets a schema of its own. */

const NOW = new Date('2026-12-13T12:00:00Z');

type Api = (path: string, init?: { json?: unknown; token?: string | null }) => Promise<Response>;

async function setup(
  t: TestContext,
): Promise<{ pool: Pool; api: Api; other: { id: string; token: string }; logs: string[] }> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  const token = generateAgentToken();
  const { agent } = await addAgent(pool, { name: 'Other agent', tokenHash: hashAgentToken(token) });
  const logs: string[] = [];
  const app = express().use(
    '/api/ingest',
    createIngestRouter(
      { pool, ready: () => Promise.resolve() },
      { warn: () => {}, log: (line) => logs.push(line), now: () => NOW },
    ),
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const api: Api = (path, { json, token: given = TEST_AGENT_TOKEN } = {}) =>
    fetch(`${base}${path}`, {
      method: json === undefined ? 'GET' : 'POST',
      headers: {
        ...(given === null ? {} : { authorization: `Bearer ${given}` }),
        ...(json === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: json === undefined ? null : JSON.stringify(json),
    });
  return { pool, api, other: { id: agent.id, token }, logs };
}

const story = (id: string, over: object = {}) => ({
  kind: 'story',
  id,
  role: 'hub',
  title: `Title ${id}`,
  status: 'developing',
  ...over,
});

async function post(api: Api, json: unknown, token?: string): Promise<void> {
  const res = await api('/api/ingest', { json, ...(token === undefined ? {} : { token }) });
  assert.ok(res.status === 200 || res.status === 201, `post ${JSON.stringify(json)} answered ${res.status}`);
}

type DueItem = { id: string; state: string; nextCheckAt: string };
type DuePage = { items: DueItem[]; more: boolean };
const due = async (api: Api, query = '', token?: string): Promise<DuePage> => {
  const res = await api(`/api/ingest/due${query}`, token === undefined ? {} : { token });
  assert.equal(res.status, 200);
  return (await res.json()) as DuePage;
};

const at = (msFromNow: number) => new Date(NOW.getTime() + msFromNow).toISOString();
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

test('checkState: due at the next check, late after an hour, missed after a day', () => {
  assert.equal(checkState(new Date(NOW.getTime() + 1), NOW), 'upcoming');
  assert.equal(checkState(NOW, NOW), 'due');
  assert.equal(checkState(new Date(NOW.getTime() - HOUR + 1), NOW), 'due');
  assert.equal(checkState(new Date(NOW.getTime() - HOUR), NOW), 'late');
  assert.equal(checkState(new Date(NOW.getTime() - 24 * HOUR + 1), NOW), 'late');
  assert.equal(checkState(new Date(NOW.getTime() - 24 * HOUR), NOW), 'missed');
});

test('the due read lists this agent’s due stories, oldest first, with their state and fields', async (t) => {
  const { api, logs } = await setup(t);
  await post(api, story('s-upcoming', { nextCheckAt: at(MIN) }));
  await post(api, story('s-due', { nextCheckAt: at(-5 * MIN), cadence: 'hourly', lastCheckedAt: at(-65 * MIN) }));
  await post(api, story('s-late', { nextCheckAt: at(-2 * HOUR) }));
  await post(api, story('s-missed', { nextCheckAt: at(-30 * HOUR), status: 'stalled' }));
  await post(api, story('s-none'));

  const page = await due(api);
  assert.equal(page.more, false);
  assert.deepEqual(page.items.map((i) => [i.id, i.state]), [
    ['s-missed', 'missed'],
    ['s-late', 'late'],
    ['s-due', 'due'],
  ]);
  assert.deepEqual(page.items[2], {
    id: 's-due',
    role: 'hub',
    hubId: null,
    title: 'Title s-due',
    status: 'developing',
    cadence: 'hourly',
    lastCheckedAt: at(-65 * MIN),
    nextCheckAt: at(-5 * MIN),
    state: 'due',
  });
  assert.equal(logs.length, 1);
  assert.match(logs[0] ?? '', /^Ingest: due read by agent test-agent: 3 due \(1 late, 1 missed\)$/);
});

test('a due story belongs to its creator agent only, shared or private; one with no creator is due to no agent', async (t) => {
  const { pool, api, other } = await setup(t);
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  await post(api, story('mine', { nextCheckAt: at(-MIN) }));
  await post(api, story('mine-private', { nextCheckAt: at(-MIN), ownerUserId: owner.id }));
  await post(api, story('theirs', { nextCheckAt: at(-MIN) }), other.token);
  await post(api, story('orphan', { nextCheckAt: at(-MIN) }));
  await pool.query("UPDATE stories SET created_by_agent_id = NULL, written_by_agent_id = NULL WHERE id = 'orphan'");

  assert.deepEqual((await due(api)).items.map((i) => i.id), ['mine', 'mine-private']);
  assert.deepEqual((await due(api, '', other.token)).items.map((i) => i.id), ['theirs']);
});

test('re-posting the story with a later next check, or none, marks the check done', async (t) => {
  const { api } = await setup(t);
  await post(api, story('s1', { nextCheckAt: at(-MIN) }));
  await post(api, story('s2', { nextCheckAt: at(-MIN) }));
  assert.equal((await due(api)).items.length, 2);

  await post(api, story('s1', { lastCheckedAt: at(0), nextCheckAt: at(6 * HOUR) }));
  await post(api, story('s2', { lastCheckedAt: at(0) }));
  assert.deepEqual((await due(api)).items, []);
});

test('a removed story is never due', async (t) => {
  const { api } = await setup(t);
  await post(api, story('s1', { nextCheckAt: at(-MIN) }));
  const res = await api('/api/ingest/story/s1/remove', { json: { reason: 'merged' } });
  assert.equal(res.status, 200);
  assert.deepEqual((await due(api)).items, []);
});

test('limit caps the list and says there is more; a bad limit or any other parameter answers 422', async (t) => {
  const { api, logs } = await setup(t);
  for (const n of [1, 2, 3]) await post(api, story(`s${n}`, { nextCheckAt: at(-n * MIN) }));
  const page = await due(api, '?limit=2');
  assert.deepEqual(page.items.map((i) => i.id), ['s3', 's2']);
  assert.equal(page.more, true);
  assert.match(logs.at(-1) ?? '', /: 2\+ due \(0 late, 0 missed\)$/);
  assert.equal((await due(api, '?limit=3')).more, false);

  for (const query of ['?limit=0', '?limit=201', '?limit=abc', '?limit=1&limit=2', '?cursor=x']) {
    const res = await api(`/api/ingest/due${query}`);
    assert.equal(res.status, 422, query);
    assert.equal(((await res.json()) as { reason: string }).reason, 'invalid');
  }
});

test('stories due at the same moment come in id order', async (t) => {
  const { api } = await setup(t);
  for (const id of ['b', 'a', 'c']) await post(api, story(id, { nextCheckAt: at(-MIN) }));
  assert.deepEqual((await due(api)).items.map((i) => i.id), ['a', 'b', 'c']);
});

test('the due read needs an agent token', async (t) => {
  const { api } = await setup(t);
  assert.equal((await api('/api/ingest/due', { token: null })).status, 401);
});

test('closing: a closed post needs a final summary and no next check; a closed story is never due; re-posting it open reopens it (NEWS-404)', async (t) => {
  const { api, pool } = await setup(t);
  await post(api, story('s1', { nextCheckAt: at(-MIN), nowSummary: 'Talks go on.' }));
  assert.deepEqual((await due(api)).items.map((item) => item.id), ['s1']);

  for (const [over, reason] of [
    [{ status: 'closed' }, /final summary/],
    [{ status: 'closed', nowSummary: '   ' }, /final summary/],
    [{ status: 'closed', nowSummary: 'Over.', nextCheckAt: at(HOUR) }, /next check/],
  ] as const) {
    const res = await api('/api/ingest', { json: story('s1', over) });
    assert.equal(res.status, 422);
    assert.match(((await res.json()) as { error: string }).error, reason);
  }

  await post(api, story('s1', { status: 'closed', nowSummary: 'Talks ended without a text.' }));
  assert.deepEqual((await due(api)).items, []);
  const closed = await pool.query<{ status: string; closed_at: Date | null; next_check_at: Date | null }>(
    `SELECT status, closed_at, next_check_at FROM stories WHERE id = 's1'`,
  );
  assert.equal(closed.rows[0]?.status, 'closed');
  assert.ok(closed.rows[0]?.closed_at instanceof Date, 'closed_at is set');
  assert.equal(closed.rows[0]?.next_check_at, null);
  const firstClosedAt = closed.rows[0]?.closed_at?.toISOString();

  // A closed re-post (a corrected final summary) keeps the first close date.
  await post(api, story('s1', { status: 'closed', nowSummary: 'Talks ended without a signed text.' }));
  const again = await pool.query<{ closed_at: Date }>(`SELECT closed_at FROM stories WHERE id = 's1'`);
  assert.equal(again.rows[0]?.closed_at.toISOString(), firstClosedAt);

  await post(api, story('s1', { status: 'active', nowSummary: 'Talks resume.', nextCheckAt: at(-MIN) }));
  const reopened = await pool.query<{ status: string; closed_at: Date | null }>(
    `SELECT status, closed_at FROM stories WHERE id = 's1'`,
  );
  assert.deepEqual(reopened.rows, [{ status: 'active', closed_at: null }]);
  assert.deepEqual((await due(api)).items.map((item) => item.id), ['s1']);
});
