import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_ID } from '../../testing/dashboardTestDb.js';
import { DASHBOARD_SCHEMA_VERSION, ensureDashboardSchema, type StoryRecord } from './dashboardStore.js';
import { listIngestedStories } from './ingestStore.js';
import { readStoryAssociations } from './storyAssociationsRead.js';

const V16_MARKER = '-- Schema v16 (NEWS-287';

function schemaSql(): string {
  return readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
}

/** Everything up to schema v15: the file above the v16 marker. */
function v15Sql(): string {
  const sql = schemaSql();
  const marker = sql.indexOf(V16_MARKER);
  assert.notEqual(marker, -1, 'schema.sql marks where v16 starts');
  return sql.slice(0, marker);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  return pool;
}

async function v16Indexes(pool: Pool): Promise<{ indexname: string; indexdef: string }[]> {
  const result = await pool.query<{ indexname: string; indexdef: string }>(
    `SELECT indexname, replace(indexdef, current_schema() || '.', '') AS indexdef FROM pg_indexes
     WHERE schemaname = current_schema() AND indexname IN ('stories_id_c_idx', 'entry_tags_tag_idx')
     ORDER BY indexname`,
  );
  return result.rows;
}

/**
 * 2,000 stories with 5 entries and 3 tags each, 2 tags per entry: enough rows that the
 * planner picks an index because it is cheaper. No planner setting is changed.
 */
async function seed(pool: Pool): Promise<void> {
  await ensureTestAgent(pool);
  await pool.query(
    `INSERT INTO stories (id, role, title, status, created_by_agent_id, written_by_agent_id)
     SELECT 's' || g, 'hub', 'Story ' || g, 'active', $1, $1 FROM generate_series(1, 2000) AS g`,
    [TEST_AGENT_ID],
  );
  await pool.query(
    `INSERT INTO story_entries (id, story_id, occurred_at, occurred_precision, headline, label, written_by_agent_id)
     SELECT 'e' || g || '-' || k, 's' || g, '2026-12-01T00:00:00Z'::timestamptz - ((g + k) || ' minutes')::interval,
            'time', 'Headline', 'reported', $1
     FROM generate_series(1, 2000) AS g, generate_series(1, 5) AS k`,
    [TEST_AGENT_ID],
  );
  await pool.query(
    `INSERT INTO story_tags (id, story_id, slug, name)
     SELECT 't' || g || '-' || k, 's' || g, 'tag-' || k || '-' || (g % 200), 'Tag'
     FROM generate_series(1, 2000) AS g, generate_series(0, 2) AS k`,
  );
  await pool.query(
    `INSERT INTO entry_tags (entry_id, tag_id)
     SELECT 'e' || g || '-' || k, 't' || g || '-' || ((k + j) % 3)
     FROM generate_series(1, 2000) AS g, generate_series(1, 5) AS k, generate_series(0, 1) AS j`,
  );
  await pool.query('ANALYZE stories, story_entries, story_tags, entry_tags');
}

/**
 * Runs a read and returns the plan of the one query it sent that matches `pattern`, with
 * the read's own text and values, so the test cannot drift from the code.
 */
async function planOf(pool: Pool, pattern: RegExp, read: (pool: Pool) => Promise<unknown>): Promise<string> {
  const sent: { text: string; values: unknown[] }[] = [];
  const recorder = {
    query: (text: string, values: unknown[] = []) => {
      sent.push({ text, values });
      return pool.query(text, values);
    },
  };
  await read(recorder as unknown as Pool);
  const matches = sent.filter((query) => pattern.test(query.text));
  assert.equal(matches.length, 1, `one query matches ${pattern}`);
  const { text, values } = matches[0]!;
  const plan = await pool.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${text}`, values);
  return plan.rows.map((row) => row['QUERY PLAN']).join('\n');
}

test('v16 adds the two indexes over a v15 database with its rows kept, and applying it again is safe (NEWS-287)', async (t) => {
  const pool = await scratch(t);
  await pool.query(v15Sql());
  await pool.query('INSERT INTO dashboard_schema_version (version) VALUES (15)');
  await pool.query(`INSERT INTO stories (id, role, title, status) VALUES ('s1', 'hub', 'Kept', 'active')`);
  assert.deepEqual(await v16Indexes(pool), []);

  await ensureDashboardSchema(pool);
  const version = await pool.query<{ version: number }>('SELECT version FROM dashboard_schema_version');
  assert.deepEqual(version.rows, [{ version: DASHBOARD_SCHEMA_VERSION }]);
  assert.ok(DASHBOARD_SCHEMA_VERSION >= 16);
  const added = [
    { indexname: 'entry_tags_tag_idx', indexdef: 'CREATE INDEX entry_tags_tag_idx ON entry_tags USING btree (tag_id)' },
    { indexname: 'stories_id_c_idx', indexdef: 'CREATE INDEX stories_id_c_idx ON stories USING btree (id COLLATE "C")' },
  ];
  assert.deepEqual(await v16Indexes(pool), added);

  await pool.query(schemaSql());
  assert.deepEqual(await v16Indexes(pool), added);
  const kept = await pool.query('SELECT id, title FROM stories');
  assert.deepEqual(kept.rows, [{ id: 's1', title: 'Kept' }]);
});

test('the agent story list reads each page in index order, not by sorting every story (NEWS-287)', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  await seed(pool);
  const page = (after: string | null) =>
    planOf(pool, /FROM stories s\b/, (db) => listIngestedStories(db, { agentId: TEST_AGENT_ID }, { limit: 50, after }));

  const first = await page(null);
  assert.match(first, /Index Scan using stories_id_c_idx on stories s\b/, first);
  assert.doesNotMatch(first, /Sort Key: s\.id/, first);

  const later = await page('s1500');
  assert.match(later, /Index Scan using stories_id_c_idx on stories s\b.*\n\s*Index Cond: .*id.* > 's1500'/, later);
  assert.doesNotMatch(later, /Sort Key: s\.id/, later);
});

test('the "Also in" read finds a tag\'s entries by index, not by scanning entry_tags (NEWS-287)', async (t) => {
  const pool = await scratch(t);
  await ensureDashboardSchema(pool);
  await seed(pool);
  const plan = await planOf(pool, /\bentry_tags\b/, (db) =>
    readStoryAssociations(
      db,
      { id: 's7', role: 'hub' } as StoryRecord,
      { userId: null, admin: false },
      new Date('2026-12-25T00:00:00Z'),
    ),
  );
  assert.match(plan, /entry_tags_tag_idx/, plan);
  assert.doesNotMatch(plan, /Seq Scan on entry_tags/, plan);
});
