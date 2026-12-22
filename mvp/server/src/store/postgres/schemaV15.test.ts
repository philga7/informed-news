import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V15_MARKER = '-- Schema v15 (NEWS-277';

/** Everything up to schema v14: the file above the v15 marker. */
function v14Sql(): string {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V15_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v15 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

test('v15 adds agents.last_used_at (null) over a v14 database with its agents kept, and applying it again is safe (NEWS-277)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v14Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (14)');
  await pool.query(
    `INSERT INTO agents (id, name, token_hash, created_at) VALUES ('a1', 'Old agent', repeat('a', 64), '2026-12-01T00:00:00Z')`,
  );

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 15);
  const row = await pool.query(`SELECT name, enabled, last_used_at FROM agents WHERE id = 'a1'`);
  assert.deepEqual(row.rows, [{ name: 'Old agent', enabled: true, last_used_at: null }]);

  // A rolled-back v14 server adds agents without naming the column.
  await pool.query(
    `INSERT INTO agents (id, name, token_hash, enabled, created_at) VALUES ('a2', 'Added by v14', repeat('b', 64), true, now())`,
  );

  await pool.query(`UPDATE agents SET last_used_at = '2026-12-22T03:00:00Z' WHERE id = 'a1'`);
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const kept = await pool.query('SELECT id, last_used_at FROM agents ORDER BY id');
  assert.deepEqual(kept.rows, [
    { id: 'a1', last_used_at: new Date('2026-12-22T03:00:00Z') },
    { id: 'a2', last_used_at: null },
  ]);
});
