import type { Pool } from 'pg';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { inTransaction } from '../store/postgres/storeSupport.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_ID } from './dashboardTestDb.js';

/** Test-only. Any lock number the app does not use. */
const EXTENSION_LOCK = 481_000_001;

/**
 * A scratch dashboard with pgvector installed. The extension belongs to the whole database, so
 * it goes in `public` (as on the VPS) and stays: in a scratch schema, dropping that schema would
 * take it away from the other test files.
 */
export async function scratchVectorPool(
  connectionString: string | undefined,
): Promise<{ pool: Pool; drop: () => Promise<void> }> {
  const { pool, drop } = await scratchSchemaPool(connectionString);
  await inTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [EXTENSION_LOCK]);
    await client.query('CREATE EXTENSION IF NOT EXISTS vector SCHEMA public');
  });
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return { pool, drop };
}

const REMOVED = { at: '2026-12-20T00:00:00Z', by: TEST_AGENT_ID, reason: 'gone' };
const removal = (removed: boolean) => (removed ? [REMOVED.at, REMOVED.by, REMOVED.reason] : [null, null, null]);

export async function addStory(pool: Pool, id: string, options: { removed?: boolean; owner?: string } = {}): Promise<void> {
  if (options.owner !== undefined) {
    await pool.query(
      `INSERT INTO users (id, email, password_hash, display_name, created_at)
       VALUES ($1, $1 || '@example.com', 'hash', $1, now()) ON CONFLICT DO NOTHING`,
      [options.owner],
    );
  }
  await pool.query(
    `INSERT INTO stories (id, role, title, status, owner_user_id, created_by_agent_id, written_by_agent_id,
       removed_at, removed_by_agent_id, removed_reason)
     VALUES ($1, 'hub', $1, 'developing', $2, $3, $3, $4, $5, $6)`,
    [id, options.owner ?? null, TEST_AGENT_ID, ...removal(options.removed ?? false)],
  );
}

export async function addEntry(
  pool: Pool,
  id: string,
  storyId: string,
  at: string,
  options: { headline?: string | null; body?: string | null; changes?: string[]; removed?: boolean } = {},
): Promise<void> {
  await pool.query(
    `INSERT INTO story_entries (id, story_id, occurred_at, occurred_precision, headline, label, body, changes,
       written_by_agent_id, removed_at, removed_by_agent_id, removed_reason)
     VALUES ($1, $2, $3, 'time', $4, 'reported', $5, $6, $7, $8, $9, $10)`,
    [
      id,
      storyId,
      at,
      options.headline === undefined ? `Headline ${id}` : options.headline,
      options.body === undefined ? `Body ${id}` : options.body,
      options.changes ?? [],
      TEST_AGENT_ID,
      ...removal(options.removed ?? false),
    ],
  );
}

export async function addBreaking(pool: Pool, id: string, storyId: string | null, at: string, removed = false): Promise<void> {
  await pool.query(
    `INSERT INTO breaking_items (id, occurred_at, headline, label, story_id, written_by_agent_id,
       removed_at, removed_by_agent_id, removed_reason)
     VALUES ($1, $2, $3, 'reported', $4, $5, $6, $7, $8)`,
    [id, at, `Breaking ${id}`, storyId, TEST_AGENT_ID, ...removal(removed)],
  );
}

export async function addCfp(pool: Pool, id: string, storyId: string | null, at: string, removed = false): Promise<void> {
  await pool.query(
    `INSERT INTO cfp_roundup_items (id, roundup_at, title, story_id, written_by_agent_id,
       removed_at, removed_by_agent_id, removed_reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, at, `CFP ${id}`, storyId, TEST_AGENT_ID, ...removal(removed)],
  );
}
