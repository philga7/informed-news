import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V19_MARKER = '-- Schema v19 (NEWS-535';

test('v19 adds completed_sessions over a v18 database with its rows kept, and applying it again is safe (NEWS-535)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V19_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v19 starts');
  await pool.query(sql.slice(0, marker));
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (18)');
  await pool.query(
    `INSERT INTO users (id, email, password_hash, display_name, created_at, session_epoch)
     VALUES ('u1', 'a@example.com', 'hash', 'A', '2026-11-20T00:00:00Z', 3)`,
  );
  await pool.query(`INSERT INTO revoked_sessions (sid, revoked_at) VALUES ('ended', '2026-12-28T00:00:00Z')`);

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 19);
  const users = await pool.query('SELECT id, password_hash, session_epoch FROM users');
  assert.deepEqual(users.rows, [{ id: 'u1', password_hash: 'hash', session_epoch: 3 }]);
  const ended = await pool.query('SELECT sid FROM revoked_sessions');
  assert.deepEqual(ended.rows, [{ sid: 'ended' }]);
  const empty = await pool.query('SELECT sid FROM completed_sessions');
  assert.equal(empty.rowCount, 0);

  await pool.query(
    `INSERT INTO completed_sessions (sid, user_id, stamp, completed_at) VALUES ('s1', 'u1', 'stamp', now())`,
  );
  await pool.query(sql);
  const kept = await pool.query('SELECT sid, user_id, stamp FROM completed_sessions');
  assert.deepEqual(kept.rows, [{ sid: 's1', user_id: 'u1', stamp: 'stamp' }]);
});
