import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V23_MARKER = '-- Schema v23 (NEWS-552';

test('v23 leaves a stored Breaking item visible, and can be applied again (NEWS-552)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V23_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v23 starts');
  await pool.query(sql.slice(0, marker));
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (22)');
  await pool.query(`INSERT INTO breaking_items (id, occurred_at, headline, label) VALUES ('old', now(), 'Old', 'reported')`);

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 23);
  await pool.query(sql);
  const stored = await pool.query('SELECT via_url, admin_only FROM breaking_items');
  assert.deepEqual(stored.rows, [{ via_url: null, admin_only: false }]);
});
