import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { pgErrorCode } from './storeSupport.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V13_MARKER = '-- Schema v13 (NEWS-486';
const UNIQUE_VIOLATION = '23505';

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

test('v13 adds stories.featured_at (null) over a v12 database with its stories kept, and applying it again is safe (NEWS-486)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v12Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (12)');
  await pool.query(`INSERT INTO stories (id, role, hub_id, title, status) VALUES ('s1', 'hub', NULL, 'Hub', 'active')`);

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.equal(DASHBOARD_SCHEMA_VERSION, 13);
  const row = await pool.query(`SELECT featured_at, title, status FROM stories WHERE id = 's1'`);
  assert.deepEqual(row.rows, [{ featured_at: null, title: 'Hub', status: 'active' }]);

  await pool.query(`UPDATE stories SET featured_at = '2026-12-20T12:00:00Z' WHERE id = 's1'`);
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const kept = await pool.query<{ featured_at: Date }>(`SELECT featured_at FROM stories WHERE id = 's1'`);
  assert.equal(kept.rows[0]?.featured_at.toISOString(), '2026-12-20T12:00:00.000Z');
});

test('v13 holds at most one featured story', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  await pool.query(
    `INSERT INTO stories (id, role, hub_id, title, status, featured_at)
     VALUES ('a', 'hub', NULL, 'A', 'active', now()), ('b', 'hub', NULL, 'B', 'active', NULL), ('c', 'hub', NULL, 'C', 'active', NULL)`,
  );
  await assert.rejects(
    pool.query(`UPDATE stories SET featured_at = now() WHERE id = 'b'`),
    (error: unknown) => pgErrorCode(error) === UNIQUE_VIOLATION,
  );
  await pool.query(`UPDATE stories SET featured_at = NULL WHERE id = 'a'`);
  await pool.query(`UPDATE stories SET featured_at = now() WHERE id = 'b'`);
  const featured = await pool.query(`SELECT id FROM stories WHERE featured_at IS NOT NULL`);
  assert.deepEqual(featured.rows, [{ id: 'b' }]);
});
