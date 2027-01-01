import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { FOLLOW_STATES, TRACKER_KINDS } from './vocabulary.js';

const V3_MARKER = '-- Schema v3 (NEWS-254)';
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';

/**
 * The hash of schema.sql at each version since the version row (NEWS-254).
 * When schema.sql changes, bump DASHBOARD_SCHEMA_VERSION and add a line here.
 * Never edit an earlier line: each version has its own hash.
 */
const SCHEMA_HASHES: Record<number, string> = {
  3: 'a778c356de493885838be3361ba9f8c6dd9a2d096f87f707deb453166413dbe6',
  4: 'af7544be5666dc9d8c82f7e03d9c5793e11ae23199d25ae01677d49403868eb9',
  5: 'ab9149a21f70fa037abd92d0bac8643058c73f46885352a7a935f7f27c079eb9',
  6: '69e301de305762c2486c58734060e6aabfea26a6934fa684d33c90354a82fa13',
  7: '8fa61e5a91644add89d52d2d8a467871306d58877013d49580c9761b7d4c3253',
  8: 'c934ab04f0a1578e843e2f6855c080c2e13179359329d05f965a4da6d377a35b',
  9: 'd5fc8114536eb82b094a8f503eaec5230d56cbc0068ba2772ba613487ed200ba',
  10: '843632ff5e75ee1e7966dd90c6a098f52a308d6a7c33ed092ecef6a97588ce9d',
  11: '4b691c5ab4c1233fcceeaa5ce34fd11e0b8b905906b386fe814dc35453f61657',
  12: 'adb630feb1b65b1abe1fb8018b50842c11904222e33ec7e0fddbb7c1cf909623',
  13: '9c1a74bd3c26a9c10e5e84f4c873ad9b5c77efc193793b7c25600fe7ecca6ac9',
  14: '6a2b6d623e23ee4c9ec34077f0290a93c283418d6f03face95ed95bb45ef8e07',
  15: '01c70be2d417d98cf09dcd094f1e30939bb739255ff0287691da196709b41c40',
  16: 'ad2748f609ac28ac43031d452b21807cb39b85bc20f4abb0b15236b55db12ab5',
  17: '9cfa28cdd084b213745aa501cd5f019d1a988360d2d493c5d799f2814589fe55',
  18: '9c7a7b461077a39cfd9d4f15a3605c706c91838acbfac8aa3fcc02dd8d2921f6',
  19: 'd966a6173f0e1103c100d8bb3769ce06de340e28edfaa9dc34e38023d2132567',
  20: 'e8f862da879eb4807d7e8acaaa555312eb290e154ef29373c1a529a55f6ae69b',
  21: 'a766d6e63e526cca4a7fc17e93473e4bd31b6c52b09e83bd63b683bd06e4338c',
  22: '96d82768a843c0f010fb8b2f187b6a41d01423bbd96c792c82668d84de79fe5f',
  23: '92dd282113f26fb6a45969ffaec850b38c637c247ed344fe1582c1842a7be15c',
  24: '72a8bd99ada67af697691c658d98901b930f282062e49b76f1772b110c2daa4a',
  25: 'c7569503c2d02de1651c3d49a2f7ec986e2b8d19eb801498b9374ad1a009bf78',
  26: '2e9cf479d3256a49815e967f3be1a07bb74e670ddf482b9e095c4a48ceb05d9f',
};

function schemaSql(): string {
  return readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
}

/** Everything schema v2 (NEWS-240) shipped: the file above the v3 marker. */
function v2Sql(): string {
  const sql = schemaSql();
  const marker = sql.indexOf(V3_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v3 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

async function tableExists(pool: Pool, table: string): Promise<boolean> {
  const result = await pool.query<{ present: boolean }>(
    'SELECT to_regclass($1) IS NOT NULL AS present',
    [table],
  );
  return result.rows[0]?.present === true;
}

async function recordedVersion(pool: Pool): Promise<number[]> {
  const result = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  return result.rows.map((row) => row.version);
}

async function rejectsWith(code: string, run: () => Promise<unknown>): Promise<void> {
  await assert.rejects(run, (error: unknown) => {
    assert.equal((error as { code?: string }).code, code);
    return true;
  });
}

const USER = `INSERT INTO users (id, email, password_hash, display_name, created_at)
              VALUES ('u1', 'a@example.com', 'hash', 'A', '2026-11-20T00:00:00Z')`;
const HUB = `INSERT INTO stories (id, role, hub_id, title, status) VALUES ('s1', 'hub', NULL, 'Hub', 'active')`;

test('schema.sql is pinned to the schema version: an edit needs a version bump', () => {
  // Line endings are normalised so a CRLF checkout hashes the same.
  const sha256 = createHash('sha256').update(schemaSql().replaceAll('\r\n', '\n')).digest('hex');
  const versions = Object.keys(SCHEMA_HASHES).map(Number);
  assert.equal(
    Math.max(...versions),
    DASHBOARD_SCHEMA_VERSION,
    'SCHEMA_HASHES has a line for DASHBOARD_SCHEMA_VERSION and none past it',
  );
  assert.equal(
    new Set(Object.values(SCHEMA_HASHES)).size,
    versions.length,
    'each version has a hash of its own',
  );
  assert.equal(
    sha256,
    SCHEMA_HASHES[DASHBOARD_SCHEMA_VERSION],
    'schema.sql changed: bump DASHBOARD_SCHEMA_VERSION and add its hash to SCHEMA_HASHES',
  );
});

test('a fresh database records the current schema version in one row', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  assert.deepEqual(await recordedVersion(pool), [DASHBOARD_SCHEMA_VERSION]);
  await ensureDashboardSchema(pool);
  assert.deepEqual(await recordedVersion(pool), [DASHBOARD_SCHEMA_VERSION]);
  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query('INSERT INTO dashboard_schema_version (id, version) VALUES (false, 1)'),
  );
});

test('v3 applies over a schema v2 database with rows and keeps them', async (t) => {
  const pool = await scratch(t);
  await pool.query(v2Sql());
  await pool.query(HUB);
  assert.equal(await tableExists(pool, 'users'), false);

  await ensureDashboardSchema(pool);

  assert.equal(await tableExists(pool, 'users'), true);
  assert.equal(await tableExists(pool, 'read_markers'), true);
  assert.equal(await tableExists(pool, 'user_follows'), true);
  const kept = await pool.query<{ id: string; owner_user_id: string | null }>(
    'SELECT id, owner_user_id FROM stories',
  );
  assert.deepEqual(kept.rows, [{ id: 's1', owner_user_id: null }]);
  assert.deepEqual(await recordedVersion(pool), [DASHBOARD_SCHEMA_VERSION]);
});

test('a database whose version row is current runs nothing', async (t) => {
  const pool = await scratch(t);
  await pool.query(v2Sql());
  await pool.query(
    'CREATE TABLE dashboard_schema_version (id boolean PRIMARY KEY DEFAULT true CHECK (id), version integer NOT NULL)',
  );
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES ($1)', [
    DASHBOARD_SCHEMA_VERSION,
  ]);
  await ensureDashboardSchema(pool);
  assert.equal(await tableExists(pool, 'users'), false, 'nothing was applied');
});

test('an older version row is brought up to date', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  await pool.query('UPDATE dashboard_schema_version SET version = 2');
  await ensureDashboardSchema(pool);
  assert.deepEqual(await recordedVersion(pool), [DASHBOARD_SCHEMA_VERSION]);
});

/** The values a column's CHECK allows, read from the catalog. */
async function checkedValues(pool: Pool, table: string, column: string): Promise<string[]> {
  const result = await pool.query<{ def: string }>(
    `SELECT pg_get_constraintdef(c.oid) AS def
     FROM pg_constraint c
     JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
     WHERE c.contype = 'c' AND c.conrelid = $1::regclass AND a.attname = $2
       AND array_length(c.conkey, 1) = 1`,
    [table, column],
  );
  assert.equal(result.rowCount, 1, `${table}.${column} has one CHECK of its own`);
  return [...(result.rows[0]?.def ?? '').matchAll(/'([^']+)'::text/g)].map((match) => match[1] ?? '');
}

test('the tracker kinds and follow states in the schema are the lists in the code', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  assert.deepEqual(await checkedValues(pool, 'read_markers', 'tracker_kind'), [...TRACKER_KINDS]);
  assert.deepEqual(await checkedValues(pool, 'user_follows', 'state'), [...FOLLOW_STATES]);
});

test('the database refuses a private branch, a mis-keyed marker, and a second CFP marker', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  await pool.query(USER);
  await pool.query(HUB);

  await pool.query(
    `INSERT INTO stories (id, role, hub_id, title, status, owner_user_id) VALUES ('p1', 'hub', NULL, 'Mine', 'active', 'u1')`,
  );
  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query(
      `INSERT INTO stories (id, role, hub_id, title, status, owner_user_id) VALUES ('b1', 'branch', 's1', 'B', 'active', 'u1')`,
    ),
  );

  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query(`INSERT INTO read_markers (user_id, tracker_kind, tracker_id) VALUES ('u1', 'story', NULL)`),
  );
  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query(`INSERT INTO read_markers (user_id, tracker_kind, tracker_id) VALUES ('u1', 'cfp', 's1')`),
  );
  await pool.query(`INSERT INTO read_markers (user_id, tracker_kind) VALUES ('u1', 'cfp')`);
  await rejectsWith(UNIQUE_VIOLATION, () =>
    pool.query(`INSERT INTO read_markers (user_id, tracker_kind) VALUES ('u1', 'cfp')`),
  );

  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query(
      `INSERT INTO user_follows (user_id, story_id, topic_id, state, updated_at) VALUES ('u1', 's1', 'topic', 'follow', now())`,
    ),
  );
  await rejectsWith(CHECK_VIOLATION, () =>
    pool.query(
      `INSERT INTO user_follows (user_id, story_id, topic_id, state, updated_at) VALUES ('u1', NULL, NULL, 'follow', now())`,
    ),
  );
  await rejectsWith(UNIQUE_VIOLATION, () =>
    pool.query(
      `INSERT INTO users (id, email, password_hash, display_name, created_at)
       VALUES ('u2', 'A@Example.com', 'hash', 'A2', now())`,
    ),
  );
});
