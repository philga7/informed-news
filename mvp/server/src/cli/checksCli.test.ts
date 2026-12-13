import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { addAgent } from '../store/postgres/agentStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { scratchSchemaPool } from '../testing/dashboardTestDb.js';
import { runChecksCli, type ChecksCliIo } from './checksCli.js';

/** npm run checks (NEWS-400): fixed ids and a fixed clock. */

const NOW = new Date('2026-12-13T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

async function scratch(t: TestContext): Promise<{ pool: Pool; agentId: string }> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  const { agent } = await addAgent(pool, { name: 'Story Desk', tokenHash: 'a'.repeat(64) });
  return { pool, agentId: agent.id };
}

function io(): ChecksCliIo & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, out: (line) => lines.push(line), err: (line) => errors.push(line), now: () => NOW };
}

async function story(pool: Pool, id: string, nextCheckAt: string | null, agentId: string | null, removed = false) {
  await pool.query(
    `INSERT INTO stories (id, role, title, status, next_check_at, last_checked_at,
       created_by_agent_id, written_by_agent_id, removed_at, removed_by_agent_id, removed_reason)
     VALUES ($1, 'hub', $2, 'developing', $3, $4, $5, $5, $6, $7, $8)`,
    [
      id,
      `Title ${id}`,
      nextCheckAt,
      id === 'late' ? at(-26 * HOUR) : null,
      agentId,
      removed ? NOW : null,
      removed ? agentId : null,
      removed ? 'gone' : null,
    ],
  );
}

test('list prints every story with a next check, oldest first, with its agent and state', async (t) => {
  const { pool, agentId } = await scratch(t);
  await story(pool, 'upcoming', at(HOUR), agentId);
  await story(pool, 'late', at(-2 * HOUR), agentId);
  await story(pool, 'missed', at(-30 * HOUR), null);
  await story(pool, 'none', null, agentId);
  await story(pool, 'gone', at(-HOUR), agentId, true);

  const out = io();
  assert.equal(await runChecksCli(['list'], pool, out), 0);
  assert.deepEqual(out.lines, [
    `missed\t${at(-30 * HOUR)}\tlast never\tno agent\tmissed\tTitle missed`,
    `late\t${at(-2 * HOUR)}\tlast ${at(-26 * HOUR)}\tStory Desk\tlate\tTitle late`,
    `upcoming\t${at(HOUR)}\tlast never\tStory Desk\tupcoming\tTitle upcoming`,
  ]);
});

test('now on a story with no agent says no agent will check it; list puts a title on one line', async (t) => {
  const { pool } = await scratch(t);
  await story(pool, 'orphan', at(HOUR), null);
  await pool.query("UPDATE stories SET title = 'Two\tline\ntitle' WHERE id = 'orphan'");
  const out = io();
  assert.equal(await runChecksCli(['now', 'orphan'], pool, out), 0);
  assert.deepEqual(out.lines, ['orphan is due now', 'orphan has no agent, so no agent will check it']);
  const listed = io();
  assert.equal(await runChecksCli(['list'], pool, listed), 0);
  assert.match(listed.lines[0] ?? '', /\tTwo line title$/);
});

test('list with no scheduled checks says so', async (t) => {
  const { pool } = await scratch(t);
  const out = io();
  assert.equal(await runChecksCli(['list'], pool, out), 0);
  assert.deepEqual(out.lines, ['No stories have a next check.']);
});

test('now makes a story due at once and skip clears its next check; neither changes the writer', async (t) => {
  const { pool, agentId } = await scratch(t);
  await story(pool, 's1', at(6 * HOUR), agentId);

  const now = io();
  assert.equal(await runChecksCli(['now', 's1'], pool, now), 0);
  assert.deepEqual(now.lines, ['s1 is due now']);
  let row = await pool.query('SELECT next_check_at, written_by_agent_id, written_by_user_id FROM stories');
  assert.deepEqual(row.rows, [{ next_check_at: NOW, written_by_agent_id: agentId, written_by_user_id: null }]);

  const skip = io();
  assert.equal(await runChecksCli(['skip', 's1'], pool, skip), 0);
  assert.deepEqual(skip.lines, ['s1 has no next check; it is not checked until an agent sets one']);
  row = await pool.query('SELECT next_check_at, written_by_agent_id FROM stories');
  assert.deepEqual(row.rows, [{ next_check_at: null, written_by_agent_id: agentId }]);
});

test('now or skip on an unknown or removed story exits 1 and changes nothing', async (t) => {
  const { pool, agentId } = await scratch(t);
  await story(pool, 'gone', at(HOUR), agentId, true);
  for (const command of ['now', 'skip']) {
    const missing = io();
    assert.equal(await runChecksCli([command, 'nope'], pool, missing), 1);
    assert.deepEqual(missing.errors, ['No story nope']);
    const removed = io();
    assert.equal(await runChecksCli([command, 'gone'], pool, removed), 1);
    assert.deepEqual(removed.errors, ['Story gone was removed']);
  }
  const row = await pool.query('SELECT next_check_at FROM stories');
  assert.deepEqual(row.rows, [{ next_check_at: new Date(at(HOUR)) }]);
});

test('a missing or unknown command, or a missing or extra argument, prints usage and exits 2', async (t) => {
  const { pool } = await scratch(t);
  for (const argv of [[], ['run'], ['now'], ['skip'], ['list', 'x'], ['now', 'a', 'b'], ['now', '--all']]) {
    const out = io();
    assert.equal(await runChecksCli(argv, pool, out), 2, JSON.stringify(argv));
    assert.match(out.errors.at(-1) ?? '', /^Usage: npm run checks/);
  }
});
