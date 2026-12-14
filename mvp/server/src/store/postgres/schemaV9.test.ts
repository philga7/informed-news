import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V9_MARKER = '-- Schema v9 (NEWS-411';
const CHECK_VIOLATION = '23514';

/** Everything up to schema v8 (NEWS-402, NEWS-404): the file above the v9 marker. */
function v8Sql(): string {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V9_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v9 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

async function tableExists(pool: Pool, table: string): Promise<boolean> {
  const result = await pool.query<{ present: boolean }>('SELECT to_regclass($1) IS NOT NULL AS present', [table]);
  return result.rows[0]?.present === true;
}

test('v9 adds story_owner_changes over a v8 database with its stories kept, and applying it again is safe (NEWS-411)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v8Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (8)');
  await pool.query(`INSERT INTO stories (id, role, title, status) VALUES ('s1', 'hub', 'Kept', 'active')`);
  assert.equal(await tableExists(pool, 'story_owner_changes'), false);

  await ensureDashboardSchema(pool);
  assert.equal(await tableExists(pool, 'story_owner_changes'), true);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 9);
  const kept = await pool.query<{ title: string }>(`SELECT title FROM stories WHERE id = 's1'`);
  assert.deepEqual(kept.rows, [{ title: 'Kept' }]);

  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  assert.equal(await tableExists(pool, 'story_owner_changes'), true);
});

test('v9: an owner change names a story and two different agents, is dated, and has no blank reason (NEWS-411)', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  await pool.query(
    `INSERT INTO agents (id, name, token_hash, created_at)
     VALUES ('a1', 'A1', repeat('a', 64), now()), ('a2', 'A2', repeat('b', 64), now())`,
  );
  await pool.query(`INSERT INTO stories (id, role, title, status) VALUES ('s1', 'hub', 'S', 'active')`);

  await pool.query(
    `INSERT INTO story_owner_changes (story_id, from_agent_id, to_agent_id, reason) VALUES ('s1', 'a1', 'a2', 'handover')`,
  );
  const row = await pool.query<{ changed_at: Date }>('SELECT changed_at FROM story_owner_changes');
  assert.ok(row.rows[0]?.changed_at instanceof Date, 'changed_at defaults to now');

  for (const [values, code] of [
    [`('s1', 'a1', 'a1', NULL)`, CHECK_VIOLATION],
    [`('s1', 'a1', 'a2', '  ')`, CHECK_VIOLATION],
    [`('nope', 'a1', 'a2', NULL)`, '23503'],
    [`('s1', 'zz', 'a2', NULL)`, '23503'],
  ] as const) {
    await assert.rejects(
      pool.query(`INSERT INTO story_owner_changes (story_id, from_agent_id, to_agent_id, reason) VALUES ${values}`),
      (error: unknown) => (error as { code?: string }).code === code,
      values,
    );
  }
});
