import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V6_MARKER = '-- Schema v6 (NEWS-270)';
const CHECK_VIOLATION = '23514';

/** Everything up to schema v5 (NEWS-263): the file above the v6 marker. */
function v5Sql(): string {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V6_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v6 starts');
  return sql.slice(0, marker);
}

const item = (id: string, status: string) =>
  `INSERT INTO cfp_roundup_items (id, roundup_at, title, status) VALUES ('${id}', now(), 'T', '${status}')`;

test('v6 widens the CFP status check on a v5 database that already has rows', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await pool.query(v5Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (5)');
  await pool.query(item('old', 'working'));
  await assert.rejects(pool.query(item('early', 'confirmed')), { code: CHECK_VIOLATION });

  await ensureDashboardSchema(pool);

  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  await pool.query(item('new', 'confirmed'));
  await assert.rejects(pool.query(item('bad', 'verified')), { code: CHECK_VIOLATION });
  const rows = await pool.query('SELECT id, status FROM cfp_roundup_items ORDER BY id');
  assert.deepEqual(rows.rows, [
    { id: 'new', status: 'confirmed' },
    { id: 'old', status: 'working' },
  ]);

  // The whole file applies again over a v6 database.
  await pool.query('UPDATE dashboard_schema_version SET version = 5');
  await ensureDashboardSchema(pool);
});
