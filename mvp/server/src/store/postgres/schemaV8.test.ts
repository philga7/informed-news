import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V8_MARKER = '-- Schema v8 (NEWS-402';

/** Everything up to schema v7 (NEWS-265): the file above the v8 marker. */
function v7Sql(): string {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V8_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v8 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

async function indexDef(pool: Pool, name: string): Promise<string | null> {
  const result = await pool.query<{ indexdef: string }>(
    `SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() AND indexname = $1`,
    [name],
  );
  return result.rows[0]?.indexdef ?? null;
}

test('v8 adds the due-read partial index over a v7 database, and applying it again is safe (NEWS-402)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v7Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (7)');
  assert.equal(await indexDef(pool, 'stories_due_idx'), null);

  await ensureDashboardSchema(pool);
  const def = await indexDef(pool, 'stories_due_idx');
  assert.ok(def, 'stories_due_idx exists');
  assert.match(def, /\(created_by_agent_id, next_check_at\)/);
  assert.match(def, /removed_at IS NULL/);
  assert.match(def, /next_check_at IS NOT NULL/);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 8);

  // Running the whole file again (as a fresh v8 database would) changes nothing.
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  assert.equal(await indexDef(pool, 'stories_due_idx'), def);
});

test('the due read uses stories_due_idx on a seeded table (NEWS-402)', async (t) => {
  // The case the index is for: most of an agent's stories have no next check (done or closed).
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  await pool.query(
    `INSERT INTO agents (id, name, token_hash, created_at)
     SELECT 'agent-' || g, 'Agent ' || g, md5(g::text) || md5(g::text), now() FROM generate_series(1, 40) AS g`,
  );
  await pool.query(
    `INSERT INTO stories (id, role, title, status, created_by_agent_id, written_by_agent_id, next_check_at)
     SELECT 's' || g, 'hub', 'Story ' || g, 'active', 'agent-' || (g % 40 + 1), 'agent-' || (g % 40 + 1),
            CASE WHEN g % 20 = 0 THEN now() - (g || ' minutes')::interval ELSE NULL END
     FROM generate_series(1, 20000) AS g`,
  );
  await pool.query('ANALYZE stories');
  const plan = await pool.query<{ 'QUERY PLAN': string }>(
    `EXPLAIN SELECT id, role, hub_id, title, status, cadence, last_checked_at, next_check_at
     FROM stories
     WHERE created_by_agent_id = 'agent-7' AND removed_at IS NULL
       AND next_check_at IS NOT NULL AND next_check_at <= now()
     ORDER BY next_check_at, id COLLATE "C"
     LIMIT 51`,
  );
  const text = plan.rows.map((row) => row['QUERY PLAN']).join('\n');
  assert.match(text, /stories_due_idx/, text);
});
