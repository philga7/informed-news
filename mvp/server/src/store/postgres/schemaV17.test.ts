import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_ID, TEST_WRITER } from '../../testing/dashboardTestDb.js';
import { putArtifact } from './artifactStore.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema } from './dashboardStore.js';
import { putStory } from './ingestStore.js';
import { ARTIFACT_TYPES } from './vocabulary.js';

const V17_MARKER = '-- Schema v17 (NEWS-515';

function schemaSql(): string {
  return readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
}

/** Everything up to schema v16: the file above the v17 marker. */
function v16Sql(): string {
  const sql = schemaSql();
  const marker = sql.indexOf(V17_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v17 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

async function breaks(code: string, run: Promise<unknown>): Promise<void> {
  await assert.rejects(run, (error: unknown) => (error as { code?: string }).code === code);
}

test('v17 adds the artifact tables over a v16 database with its rows kept, and applying it again is safe (NEWS-515)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v16Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (16)');
  await ensureTestAgent(pool);
  await pool.query(
    `INSERT INTO stories (id, role, title, status, created_by_agent_id, written_by_agent_id)
     VALUES ('s1', 'hub', 'Kept', 'active', $1, $1)`,
    [TEST_AGENT_ID],
  );
  await pool.query(
    `INSERT INTO story_entries (id, story_id, occurred_at, occurred_precision, headline, label)
     VALUES ('e1', 's1', '2026-12-01T00:00:00Z', 'time', 'Kept entry', 'official')`,
  );
  await pool.query(
    `INSERT INTO story_entry_sources (id, entry_id, url, label) VALUES ('c1', 'e1', 'https://example.gov/order', 'DHS')`,
  );

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 17);

  // No old primary-record link is converted.
  const kept = await pool.query('SELECT entry_id, url, label FROM story_entry_sources');
  assert.deepEqual(kept.rows, [{ entry_id: 'e1', url: 'https://example.gov/order', label: 'DHS' }]);
  assert.equal((await pool.query('SELECT 1 FROM artifacts')).rowCount, 0);

  // An existing story takes an artifact without a change to its entries.
  await putArtifact(pool, TEST_WRITER, {
    id: 'a1', type: 'document', title: 'Order', issuer: 'DHS', url: 'https://example.gov/order',
  });
  await putStory(pool, TEST_WRITER, { id: 's1', role: 'hub', title: 'Kept', status: 'active', artifactIds: ['a1'] });
  await pool.query(schemaSql());
  assert.deepEqual((await pool.query('SELECT story_id, artifact_id FROM story_artifacts')).rows, [
    { story_id: 's1', artifact_id: 'a1' },
  ]);
});

test('the artifacts table takes the fixed types, one writer, a whole removal, and one live row per link (NEWS-515)', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  const insert = (id: string, type: string, key = id, agent: string | null = TEST_AGENT_ID) =>
    pool.query(
      `INSERT INTO artifacts (id, type, title, issuer, url, url_key, written_by_agent_id)
       VALUES ($1, $2, 'T', 'I', 'https://example.gov', $3, $4)`,
      [id, type, key, agent],
    );
  for (const type of ARTIFACT_TYPES) await insert(type, type);
  await breaks('23514', insert('bad', 'press_release'));
  await breaks('23514', insert('no-writer', 'report', 'no-writer', null));
  await breaks('23505', insert('same-link', 'report', 'ruling'));
  await breaks('23514', pool.query(`UPDATE artifacts SET removed_at = now() WHERE id = 'ruling'`));
  await pool.query(
    `UPDATE artifacts SET removed_at = now(), removed_reason = 'Wrong', removed_by_agent_id = $1 WHERE id = 'ruling'`,
    [TEST_AGENT_ID],
  );
  await insert('same-link', 'report', 'ruling');
});
