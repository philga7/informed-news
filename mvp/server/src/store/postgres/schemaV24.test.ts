import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V24_MARKER = '-- Schema v24 (NEWS-522';

test('v24 leaves a stored story as it was, and can be applied again (NEWS-522)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V24_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v24 starts');
  await pool.query(sql.slice(0, marker));
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (23)');
  await pool.query(`INSERT INTO stories (id, role, title, status) VALUES ('old', 'hub', 'Old', 'active')`);

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 24);
  await pool.query(sql);
  const stored = await pool.query('SELECT title, draft, draft_hub_id, admin_kept, watch_instructions FROM stories');
  assert.deepEqual(stored.rows, [
    { title: 'Old', draft: false, draft_hub_id: null, admin_kept: [], watch_instructions: null },
  ]);
});
