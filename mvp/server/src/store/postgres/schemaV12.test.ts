import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V12_MARKER = '-- Schema v12 (NEWS-452';

/** Everything up to schema v11: the file above the v12 marker. */
function v11Sql(): string {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V12_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v12 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

test('v12 adds stories.visibility_set_at (null) over a v11 database with its stories kept, and applying it again is safe (NEWS-452)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v11Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (11)');
  await pool.query(`INSERT INTO stories (id, role, hub_id, title, status) VALUES ('s1', 'hub', NULL, 'Hub', 'active')`);

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.equal(DASHBOARD_SCHEMA_VERSION, 12);
  const row = await pool.query(`SELECT visibility_set_at, title, status FROM stories WHERE id = 's1'`);
  assert.deepEqual(row.rows, [{ visibility_set_at: null, title: 'Hub', status: 'active' }]);

  await pool.query(`UPDATE stories SET visibility_set_at = '2026-12-18T12:00:00Z' WHERE id = 's1'`);
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const kept = await pool.query<{ visibility_set_at: Date }>(`SELECT visibility_set_at FROM stories WHERE id = 's1'`);
  assert.equal(kept.rows[0]?.visibility_set_at.toISOString(), '2026-12-18T12:00:00.000Z');
});
