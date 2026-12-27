import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V18_MARKER = '-- Schema v18 (NEWS-371';

test('v18 adds revoked_sessions over a v17 database with its rows kept, and applying it again is safe (NEWS-371)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V18_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v18 starts');
  await pool.query(sql.slice(0, marker));
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (17)');
  await pool.query(
    `INSERT INTO users (id, email, password_hash, display_name, created_at, session_epoch)
     VALUES ('u1', 'a@example.com', 'hash', 'A', '2026-11-20T00:00:00Z', 3)`,
  );

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 18);
  const users = await pool.query('SELECT id, password_hash, session_epoch FROM users');
  assert.deepEqual(users.rows, [{ id: 'u1', password_hash: 'hash', session_epoch: 3 }]);

  await pool.query(`INSERT INTO revoked_sessions (sid, revoked_at) VALUES ('s1', now())`);
  await pool.query(sql);
  const listed = await pool.query('SELECT sid FROM revoked_sessions');
  assert.deepEqual(listed.rows, [{ sid: 's1' }]);
});
