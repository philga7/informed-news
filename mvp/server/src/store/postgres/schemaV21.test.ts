import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V21_MARKER = '-- Schema v21 (NEWS-545';

test('v21 adds the connections of the Claude apps and keeps the access keys (NEWS-545)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V21_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v21 starts');
  await pool.query(sql.slice(0, marker));
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (20)');
  await pool.query(
    `INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES ('u1', 'a@example.com', 'A', 'x', now())`,
  );
  await pool.query(
    `INSERT INTO assistant_keys (id, user_id, name, key_hash, stamp) VALUES ('k1', 'u1', 'Laptop', $1, 's')`,
    ['a'.repeat(64)],
  );

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 21);
  assert.equal((await pool.query('SELECT id FROM assistant_keys')).rowCount, 1);

  await pool.query(`INSERT INTO assistant_connections (id, user_id, stamp, created_at) VALUES ('c1', 'u1', 's', now())`);
  await pool.query(
    `INSERT INTO assistant_tokens (token_hash, connection_id, kind, expires_at) VALUES ($1, 'c1', 'access', now())`,
    ['b'.repeat(64)],
  );
  await pool.query(sql);
  assert.equal((await pool.query('SELECT id FROM assistant_connections')).rowCount, 1);
  await pool.query(`DELETE FROM assistant_connections WHERE id = 'c1'`);
  assert.equal((await pool.query('SELECT 1 FROM assistant_tokens')).rowCount, 0, 'its tokens go with it');
});
