import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V10_MARKER = '-- Schema v10 (NEWS-447';

/** Everything up to schema v9: the file above the v10 marker. */
function v9Sql(): string {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V10_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v10 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

test('v10 adds user_panel_settings over a v9 database with its users kept, and applying it again is safe (NEWS-447)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v9Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (9)');
  await pool.query(
    `INSERT INTO users (id, email, password_hash, display_name, created_at) VALUES ('u1', 'a@example.com', 'h', 'A', now())`,
  );
  const before = await pool.query<{ present: boolean }>(`SELECT to_regclass('user_panel_settings') IS NOT NULL AS present`);
  assert.equal(before.rows[0]?.present, false);

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 10);
  assert.equal((await pool.query(`SELECT 1 FROM users WHERE id = 'u1'`)).rowCount, 1);

  await pool.query(
    `INSERT INTO user_panel_settings (user_id, kind, visible, updated_at) VALUES ('u1', 'cfp', false, now())`,
  );
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  assert.equal((await pool.query('SELECT 1 FROM user_panel_settings')).rowCount, 1);
});

test('v10: one row per account and kind, a real account, and no blank kind (NEWS-447)', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  await pool.query(
    `INSERT INTO users (id, email, password_hash, display_name, created_at) VALUES ('u1', 'a@example.com', 'h', 'A', now())`,
  );
  const insert = (user: string, kind: string) =>
    pool.query(`INSERT INTO user_panel_settings (user_id, kind, visible, updated_at) VALUES ($1, $2, true, now())`, [
      user,
      kind,
    ]);
  await insert('u1', 'cfp');
  await assert.rejects(insert('u1', 'cfp'), { code: '23505' });
  await assert.rejects(insert('nobody', 'cfp'), { code: '23503' });
  await assert.rejects(insert('u1', ' '), { code: '23514' });
});
