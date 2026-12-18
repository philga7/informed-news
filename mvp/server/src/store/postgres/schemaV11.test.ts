import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';
import { createUser, disableUser, enableUser, readUserWithPasswordHash } from './userStore.js';

const V11_MARKER = '-- Schema v11 (NEWS-466';

/** Everything up to schema v10: the file above the v11 marker. */
function v10Sql(): string {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V11_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v11 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

test('v11 adds users.session_epoch (0) over a v10 database with its users kept, and applying it again is safe (NEWS-466)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v10Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (10)');
  await pool.query(
    `INSERT INTO users (id, email, password_hash, display_name, created_at) VALUES ('u1', 'a@example.com', 'h', 'A', now())`,
  );

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 11);
  const row = await pool.query<{ session_epoch: number }>(`SELECT session_epoch FROM users WHERE id = 'u1'`);
  assert.deepEqual(row.rows, [{ session_epoch: 0 }]);

  await pool.query(`UPDATE users SET session_epoch = 3 WHERE id = 'u1'`);
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const kept = await pool.query<{ session_epoch: number }>(`SELECT session_epoch FROM users WHERE id = 'u1'`);
  assert.deepEqual(kept.rows, [{ session_epoch: 3 }]);
  await assert.rejects(pool.query(`UPDATE users SET session_epoch = -1 WHERE id = 'u1'`));
});

test('disable bumps the session epoch once; disabling again and enabling leave it (NEWS-466)', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  const user = await createUser(pool, { email: 'e@example.com', displayName: 'E', passwordHash: 'h' });
  const epoch = async () => (await readUserWithPasswordHash(pool, user.id))?.sessionEpoch;
  assert.equal(await epoch(), 0);
  await disableUser(pool, user.id);
  assert.equal(await epoch(), 1);
  await disableUser(pool, user.id);
  assert.equal(await epoch(), 1);
  await enableUser(pool, user.id);
  assert.equal(await epoch(), 1);
  await disableUser(pool, user.id);
  assert.equal(await epoch(), 2);
});
