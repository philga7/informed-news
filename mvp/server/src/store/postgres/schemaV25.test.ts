import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V25_MARKER = '-- Schema v25 (NEWS-522';

test('v25 adds suggestions, leaves stored rows as they were, and can be applied again (NEWS-522)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V25_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v25 starts');
  await pool.query(sql.slice(0, marker));
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (24)');
  await pool.query(`INSERT INTO stories (id, role, title, status) VALUES ('old', 'hub', 'Old', 'active')`);

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 25);
  await pool.query(sql);
  assert.deepEqual((await pool.query('SELECT id, title FROM stories')).rows, [{ id: 'old', title: 'Old' }]);
  assert.equal((await pool.query('SELECT 1 FROM story_suggestions')).rowCount, 0);
});
