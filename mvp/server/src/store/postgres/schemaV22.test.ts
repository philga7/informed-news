import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V22_MARKER = '-- Schema v22 (NEWS-551';

test('v22 adds an empty feed_reports to a v21 database, and can be applied again (NEWS-551)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V22_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v22 starts');
  await pool.query(sql.slice(0, marker));
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (21)');

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 22);
  assert.equal((await pool.query('SELECT feed FROM feed_reports')).rowCount, 0);

  await pool.query(`INSERT INTO feed_reports (feed, reported_at) VALUES ('eia', now())`);
  await pool.query(sql);
  assert.equal((await pool.query('SELECT feed FROM feed_reports')).rowCount, 1);
  await assert.rejects(pool.query(`UPDATE feed_reports SET failing_since = now()`), /feed_reports_failure_complete/);
  await assert.rejects(pool.query(`UPDATE feed_reports SET last_good_at = now()`), /feed_reports_reading_complete/);
});
