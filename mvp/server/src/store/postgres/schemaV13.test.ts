import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V13_MARKER = '-- Schema v13 (NEWS-442';

/** Everything up to schema v12: the file above the v13 marker. */
function v12Sql(): string {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V13_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v13 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

test('v13 adds cfp_roundup_items.story_id (null) over a v12 database with its items kept, and applying it again is safe (NEWS-442)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v12Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (12)');
  await pool.query(
    `INSERT INTO cfp_roundup_items (id, roundup_at, title) VALUES ('c1', '2026-12-18T12:00:00Z', 'Old item')`,
  );

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 13);
  const row = await pool.query(`SELECT story_id, title FROM cfp_roundup_items WHERE id = 'c1'`);
  assert.deepEqual(row.rows, [{ story_id: null, title: 'Old item' }]);

  // The column is a foreign key to stories.
  await assert.rejects(
    pool.query(`UPDATE cfp_roundup_items SET story_id = 'nope' WHERE id = 'c1'`),
    (error: unknown) => (error as { code?: string }).code === '23503',
  );

  await pool.query(`INSERT INTO stories (id, role, hub_id, title, status) VALUES ('s1', 'hub', NULL, 'Hub', 'active')`);
  await pool.query(`UPDATE cfp_roundup_items SET story_id = 's1' WHERE id = 'c1'`);
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const kept = await pool.query(`SELECT story_id FROM cfp_roundup_items WHERE id = 'c1'`);
  assert.deepEqual(kept.rows, [{ story_id: 's1' }]);
});
