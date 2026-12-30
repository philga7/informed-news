import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ensureTestAgent, scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V20_MARKER = '-- Schema v20 (NEWS-544';

test('v20 adds assistant_keys and a received time that old entries do not have (NEWS-544)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V20_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v20 starts');
  await pool.query(sql.slice(0, marker));
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (19)');
  await ensureTestAgent(pool);
  await pool.query(
    `INSERT INTO stories (id, role, title, status, created_by_agent_id, written_by_agent_id)
     VALUES ('s1', 'hub', 'S', 'active', 'test-agent', 'test-agent')`,
  );
  const entry = (id: string) =>
    pool.query(
      `INSERT INTO story_entries (id, story_id, occurred_at, occurred_precision, headline, label, written_by_agent_id)
       VALUES ($1, 's1', '2026-12-28T00:00:00Z', 'time', 'H', 'reported', 'test-agent')`,
      [id],
    );
  await entry('old');

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 20);
  assert.equal((await pool.query('SELECT id FROM assistant_keys')).rowCount, 0);
  await entry('new');
  await pool.query(sql);
  const received = await pool.query<{ id: string; known: boolean }>(
    `SELECT id, received_at IS NOT NULL AS known FROM story_entries ORDER BY id DESC`,
  );
  assert.deepEqual(received.rows, [
    { id: 'old', known: false },
    { id: 'new', known: true },
  ]);
});
