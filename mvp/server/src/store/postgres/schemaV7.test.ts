import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';

const V7_MARKER = '-- Schema v7 (NEWS-265)';
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';

/** Everything up to schema v6 (NEWS-270): the file above the v7 marker. */
function v6Sql(): string {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const marker = sql.indexOf(V7_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v7 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

async function columnExists(pool: Pool, table: string, column: string): Promise<boolean> {
  const result = await pool.query<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2
     ) AS present`,
    [table, column],
  );
  return result.rows[0]?.present === true;
}

const HASH = 'a'.repeat(64);
const AGENT = (id: string) =>
  `INSERT INTO agents (id, name, token_hash, created_at) VALUES ('${id}', '${id}', '${HASH}', now())`;
const USER = `INSERT INTO users (id, email, password_hash, display_name, created_at)
              VALUES ('u1', 'a@example.com', 'hash', 'A', now())`;
const HUB = `INSERT INTO stories (id, role, hub_id, title, status) VALUES ('s1', 'hub', NULL, 'Hub', 'active')`;
const ENTRY = `INSERT INTO story_entries (id, story_id, occurred_at, body, headline, label, occurred_precision)
                 VALUES ('e1', 's1', now(), 'body', 'Head', 'reported', 'time')`;

async function rejectsWith(code: string, run: () => Promise<unknown>): Promise<void> {
  await assert.rejects(run, (error: unknown) => {
    assert.equal((error as { code?: string }).code, code);
    return true;
  });
}

test('v7 adds soft-remove columns and entry corrections over a v6 database', async (t) => {
  const pool = await scratch(t);
  await pool.query(v6Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (6)');
  await pool.query(HUB);
  await pool.query(ENTRY);
  assert.equal(await columnExists(pool, 'stories', 'removed_at'), false);
  assert.equal(await columnExists(pool, 'story_entries', 'corrects'), false);

  await ensureDashboardSchema(pool);

  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.equal(await columnExists(pool, 'stories', 'removed_at'), true);
  assert.equal(await columnExists(pool, 'story_entries', 'removed_at'), true);
  assert.equal(await columnExists(pool, 'story_entries', 'corrects'), true);

  await pool.query(AGENT('a1'));
  await pool.query(USER);
  await pool.query(
    `INSERT INTO stories (id, role, hub_id, title, status) VALUES ('s2', 'hub', NULL, 'Hub2', 'active')`,
  );
  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query(`UPDATE stories SET removed_at = now(), removed_by_agent_id = 'a1' WHERE id = 's2'`),
  );
  await pool.query(
    `UPDATE stories SET removed_at = now(), removed_by_agent_id = 'a1', removed_reason = 'duplicate'
     WHERE id = 's1'`,
  );

  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query(
      `UPDATE stories SET removed_at = now(), removed_by_agent_id = 'a1', removed_by_user_id = 'u1'
       WHERE id = 's1'`,
    ),
  );
  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query(
      `UPDATE stories SET removed_at = NULL, removed_by_agent_id = NULL, removed_reason = 'no timestamp' WHERE id = 's1'`,
    ),
  );

  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query(`UPDATE story_entries SET corrects = 'e1' WHERE id = 'e1'`),
  );

  await pool.query(
    `INSERT INTO story_entries (id, story_id, occurred_at, body, headline, label, occurred_precision, corrects)
     VALUES ('e2', 's1', now(), 'fix', 'Fix', 'reported', 'time', 'e1')`,
  );
  await rejectsWith(UNIQUE_VIOLATION, () =>
    pool.query(
      `INSERT INTO story_entries (id, story_id, occurred_at, body, headline, label, occurred_precision, corrects)
       VALUES ('e3', 's1', now(), 'fix2', 'Fix2', 'reported', 'time', 'e1')`,
    ),
  );

  await pool.query('UPDATE dashboard_schema_version SET version = 6');
  await ensureDashboardSchema(pool);
  assert.deepEqual(
    (await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version')).rows,
    [{ version: DASHBOARD_SCHEMA_VERSION }],
  );
});
