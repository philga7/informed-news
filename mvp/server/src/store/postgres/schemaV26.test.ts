import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V26_MARKER = '-- Schema v26 (NEWS-562';

test('v26 leaves a stored feed report as it was, and can be applied again (NEWS-562)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V26_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v26 starts');
  await pool.query(sql.slice(0, marker));
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (25)');
  await pool.query(
    `INSERT INTO feed_reports (feed, reported_at, last_good_at, rows_read, rows_expected, covers_to)
     VALUES ('places', '2026-12-30T18:30:00Z', '2026-12-30T18:30:00Z', 490, 200, '2026-12-30')`,
  );
  const read = async () => (await pool.query('SELECT * FROM feed_reports')).rows;
  const before = await read();

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 26);
  const after = await read();
  assert.deepEqual(after, [{ ...before[0], stories_checked: null }]);
  await pool.query(sql);
  assert.deepEqual(await read(), after);
});
