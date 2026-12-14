import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import express from 'express';
import type { Pool } from 'pg';
import { addAgent } from '../store/postgres/agentStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { reassignStory } from '../store/postgres/dueChecks.js';
import { createUser } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_ID, TEST_AGENT_TOKEN } from '../testing/dashboardTestDb.js';
import { generateAgentToken, hashAgentToken } from './agentToken.js';
import { createIngestRouter } from './ingestRoutes.js';

/**
 * Handing a tracked story to another agent (NEWS-411): the store and what the
 * ingest contract does after it. Fixed ids and a fixed clock; each test gets a
 * schema of its own. "Old" is the test agent; "new" is Claude Desk.
 */

const NOW = new Date('2026-12-13T12:00:00Z');
const MIN = 60 * 1000;
const at = (msFromNow: number) => new Date(NOW.getTime() + msFromNow).toISOString();

type Api = (path: string, init?: { json?: unknown; token?: string | null }) => Promise<Response>;
type Agent = { id: string; name: string; token: string };

async function setup(t: TestContext): Promise<{ pool: Pool; api: Api; next: Agent; third: Agent }> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  const agent = async (name: string): Promise<Agent> => {
    const token = generateAgentToken();
    const { agent: added } = await addAgent(pool, { name, tokenHash: hashAgentToken(token) });
    return { id: added.id, name, token };
  };
  const next = await agent('Claude Desk');
  const third = await agent('Third agent');
  const app = express().use(
    '/api/ingest',
    createIngestRouter({ pool, ready: () => Promise.resolve() }, { warn: () => {}, log: () => {}, now: () => NOW }),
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
  return { pool, api, next, third };
}

const story = (id: string, over: object = {}) => ({
  kind: 'story',
  id,
  role: 'hub',
  title: `Title ${id}`,
  status: 'developing',
  ...over,
});
const branch = (id: string, hubId: string) => story(id, { role: 'branch', hubId });
const entry = (id: string, storyId: string) => ({
  kind: 'entry',
  id,
  storyId,
  precision: 'time',
  occurredAt: '2026-12-12T08:00:00Z',
  headline: `Entry ${id}`,
  label: 'reported',
});

async function post(api: Api, json: unknown, token?: string): Promise<void> {
  const res = await api('/api/ingest', { json, ...(token === undefined ? {} : { token }) });
  assert.ok(res.status === 200 || res.status === 201, `post ${JSON.stringify(json)} answered ${res.status}`);
}

const dueIds = async (api: Api, token?: string): Promise<string[]> => {
  const res = await api('/api/ingest/due', token === undefined ? {} : { token });
  assert.equal(res.status, 200);
  return ((await res.json()) as { items: { id: string }[] }).items.map((item) => item.id);
};

type Row = Record<string, unknown>;
async function snapshot(pool: Pool, id: string): Promise<{ story: Row; entries: Row[] }> {
  const s = await pool.query(
    `SELECT created_by_agent_id, created_by_user_id, written_by_agent_id, written_by_user_id,
            next_check_at, status, title, now_summary
     FROM stories WHERE id = $1`,
    [id],
  );
  const e = await pool.query(
    `SELECT id, written_by_agent_id, written_by_user_id FROM story_entries WHERE story_id = $1 ORDER BY id`,
    [id],
  );
  return { story: s.rows[0] as Row, entries: e.rows as Row[] };
}

async function ownerChanges(pool: Pool): Promise<Row[]> {
  const result = await pool.query(
    `SELECT story_id, from_agent_id, to_agent_id, reason, changed_at IS NOT NULL AS dated
     FROM story_owner_changes ORDER BY story_id`,
  );
  return result.rows as Row[];
}

test('the creator moves to the new agent; who wrote the story and its entries, its next check and its status stay as they were', async (t) => {
  const { pool, api, next } = await setup(t);
  await post(api, story('s1', { nextCheckAt: at(-MIN), nowSummary: 'Talks go on.' }));
  await post(api, entry('e1', 's1'));
  await post(api, entry('e2', 's1'), next.token); // a shared story: any agent may add an entry
  const before = await snapshot(pool, 's1');

  const outcome = await reassignStory(pool, { storyId: 's1', toAgent: 'Claude Desk', reason: 'move to Claude' });
  assert.equal(outcome.result, 'reassigned');
  assert.ok(outcome.result === 'reassigned');
  assert.deepEqual(outcome.from, { id: TEST_AGENT_ID, name: 'Test agent' });
  assert.deepEqual(outcome.to, { id: next.id, name: 'Claude Desk' });
  assert.deepEqual(
    outcome.moved.map((m) => [m.id, m.nextCheckAt, m.entries]),
    [['s1', at(-MIN), [{ writer: 'Claude Desk', count: 1 }, { writer: 'Test agent', count: 1 }]]],
  );
  assert.deepEqual(outcome.skipped, []);

  const after = await snapshot(pool, 's1');
  assert.equal(after.story.created_by_agent_id, next.id);
  assert.deepEqual({ ...after.story, created_by_agent_id: before.story.created_by_agent_id }, before.story);
  assert.deepEqual(after.entries, before.entries);

  // Read-back: createdBy names the new agent; writtenBy is unchanged.
  const res = await api('/api/ingest/story/s1', { token: next.token });
  assert.equal(res.status, 200);
  const read = ((await res.json()) as { item: { createdBy: unknown; writtenBy: unknown } }).item;
  assert.deepEqual(read.createdBy, { agent: next.id, name: 'Claude Desk' });
  assert.deepEqual(read.writtenBy, { agent: TEST_AGENT_ID, name: 'Test agent' });

  assert.deepEqual(await ownerChanges(pool), [
    { story_id: 's1', from_agent_id: TEST_AGENT_ID, to_agent_id: next.id, reason: 'move to Claude', dated: true },
  ]);
});

test('the due read follows the new creator, and only the new creator may soft-remove the story', async (t) => {
  const { pool, api, next } = await setup(t);
  await post(api, story('s1', { nextCheckAt: at(-MIN) }));
  assert.deepEqual(await dueIds(api), ['s1']);
  assert.deepEqual(await dueIds(api, next.token), []);

  await reassignStory(pool, { storyId: 's1', toAgent: 'claude desk' }); // names match in any case
  assert.deepEqual(await dueIds(api), []);
  assert.deepEqual(await dueIds(api, next.token), ['s1']);

  // The old agent may still re-post a shared story (DECISIONS); that does not move it back.
  await post(api, story('s1', { nextCheckAt: at(-2 * MIN) }));
  assert.deepEqual(await dueIds(api, next.token), ['s1']);

  const old = await api('/api/ingest/story/s1/remove', { json: { reason: 'done' } });
  assert.equal(old.status, 403);
  const mine = await api('/api/ingest/story/s1/remove', { json: { reason: 'done' }, token: next.token });
  assert.equal(mine.status, 200);
});

test('a private story reads back, and takes posts, only for the new creator', async (t) => {
  const { pool, api, next } = await setup(t);
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  await post(api, story('p1', { ownerUserId: owner.id }));
  assert.equal((await api('/api/ingest/story/p1', { token: next.token })).status, 404);

  await reassignStory(pool, { storyId: 'p1', toAgent: 'Claude Desk' });
  assert.equal((await api('/api/ingest/story/p1')).status, 404);
  assert.equal((await api('/api/ingest/story/p1', { token: next.token })).status, 200);

  const oldPost = await api('/api/ingest', { json: entry('e-old', 'p1') });
  assert.equal(oldPost.status, 422);
  await post(api, entry('e-new', 'p1'), next.token);
});

test("a hub's branches move with it when its old creator made them; others are skipped (Phil, Dec 14)", async (t) => {
  const { pool, api, next, third } = await setup(t);
  await post(api, story('hub'));
  await post(api, branch('b-old', 'hub'));
  await post(api, branch('b-gone', 'hub'));
  await post(api, branch('b-third', 'hub'), third.token);
  await post(api, branch('b-user', 'hub'));
  await post(api, branch('b-none', 'hub'));
  await post(api, branch('b-new', 'hub'), next.token);
  await api('/api/ingest/story/b-gone/remove', { json: { reason: 'merged' } });
  const user = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'U' });
  await pool.query(
    `UPDATE stories SET created_by_agent_id = NULL, written_by_agent_id = NULL,
       created_by_user_id = $1, written_by_user_id = $1 WHERE id = 'b-user'`,
    [user.id],
  );
  await pool.query(
    "UPDATE stories SET created_by_agent_id = NULL, written_by_agent_id = NULL WHERE id = 'b-none'",
  );

  const outcome = await reassignStory(pool, { storyId: 'hub', toAgent: 'Claude Desk' });
  assert.ok(outcome.result === 'reassigned');
  assert.deepEqual(outcome.moved.map((m) => m.id), ['hub', 'b-old']);
  assert.deepEqual(outcome.skipped, [
    { id: 'b-gone', why: 'removed' },
    { id: 'b-new', why: 'already owned by Claude Desk' },
    { id: 'b-none', why: 'has no creator' },
    { id: 'b-third', why: 'created by Third agent' },
    { id: 'b-user', why: 'created by a user' },
  ]);
  const creators = await pool.query<{ id: string; creator: string | null }>(
    `SELECT id, created_by_agent_id AS creator FROM stories ORDER BY id`,
  );
  assert.deepEqual(Object.fromEntries(creators.rows.map((r) => [r.id, r.creator])), {
    'b-gone': TEST_AGENT_ID,
    'b-new': next.id,
    'b-none': null,
    'b-old': next.id,
    'b-third': third.id,
    'b-user': null,
    hub: next.id,
  });
  assert.deepEqual(
    (await ownerChanges(pool)).map((r) => [r.story_id, r.from_agent_id, r.to_agent_id, r.reason]),
    [
      ['b-old', TEST_AGENT_ID, next.id, null],
      ['hub', TEST_AGENT_ID, next.id, null],
    ],
  );
});

test('refusals change nothing; the same agent is already owned; a dry run changes nothing', async (t) => {
  const { pool, api, next, third } = await setup(t);
  const user = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'U' });
  await post(api, story('s1', { nextCheckAt: at(-MIN) }));
  await post(api, branch('b1', 's1'));
  await post(api, story('gone'));
  await api('/api/ingest/story/gone/remove', { json: { reason: 'dup' } });
  await post(api, story('by-user'));
  await pool.query(
    `UPDATE stories SET created_by_agent_id = NULL, written_by_agent_id = NULL,
       created_by_user_id = $1, written_by_user_id = $1 WHERE id = 'by-user'`,
    [user.id],
  );
  await post(api, story('orphan'));
  await pool.query("UPDATE stories SET created_by_agent_id = NULL, written_by_agent_id = NULL WHERE id = 'orphan'");
  await pool.query('UPDATE agents SET enabled = false WHERE id = $1', [third.id]);

  const creators = async () =>
    (await pool.query('SELECT id, created_by_agent_id, created_by_user_id FROM stories ORDER BY id')).rows;
  const before = await creators();

  for (const [storyId, toAgent, result] of [
    ['nope', 'Claude Desk', 'missing'],
    ['gone', 'Claude Desk', 'removed'],
    ['s1', 'Nobody', 'unknown-agent'],
    ['s1', 'Third agent', 'disabled-agent'],
    ['by-user', 'Claude Desk', 'user-created'],
    ['orphan', 'Claude Desk', 'no-creator'],
  ] as const) {
    const outcome = await reassignStory(pool, { storyId, toAgent });
    assert.equal(outcome.result, result, `${storyId} → ${toAgent}`);
  }
  const same = await reassignStory(pool, { storyId: 's1', toAgent: 'Test agent' });
  assert.deepEqual(same, { result: 'already-owned', id: 's1', owner: { id: TEST_AGENT_ID, name: 'Test agent' } });

  const dry = await reassignStory(pool, { storyId: 's1', toAgent: 'Claude Desk', dryRun: true });
  assert.ok(dry.result === 'reassigned');
  assert.equal(dry.dryRun, true);
  assert.deepEqual(dry.moved.map((m) => m.id), ['s1', 'b1']);

  assert.deepEqual(await creators(), before);
  assert.deepEqual(await ownerChanges(pool), []);
  assert.deepEqual(await dueIds(api, next.token), []);
});
