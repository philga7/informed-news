import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryConfig } from 'pg';
import { DashboardStoreError, inTransaction, pgErrorCode, requiredText, STORY_LOCK_ORDER } from './storeSupport.js';

/**
 * Agents (NEWS-263): each program that posts through the ingest contract has
 * its own token, stored as a hash, and can be turned off on its own. Agents
 * are made by the operator command (`npm run agents`), never through a route.
 */

export type AgentRecord = {
  id: string;
  name: string;
  enabled: boolean;
  createdAt: string;
};

type AgentRow = { id: string; name: string; enabled: boolean; created_at: Date };

const UNIQUE_VIOLATION = '23505';

function fromRow(row: AgentRow): AgentRecord {
  return { id: row.id, name: row.name, enabled: row.enabled, createdAt: row.created_at.toISOString() };
}

export async function createAgent(
  db: Pool | PoolClient,
  input: { name: string; tokenHash: string },
): Promise<AgentRecord> {
  const name = requiredText(input.name, 'name');
  try {
    const result = await db.query<AgentRow>(
      `INSERT INTO agents (id, name, token_hash, enabled, created_at) VALUES ($1, $2, $3, true, now())
       RETURNING id, name, enabled, created_at`,
      [randomUUID(), name, input.tokenHash],
    );
    return fromRow(result.rows[0] as AgentRow);
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) {
      throw new DashboardStoreError(`an agent named ${name} already exists`, { reason: 'conflict' });
    }
    throw error;
  }
}

/** Every agent with when its token last signed in an ingest request (NEWS-277), or null for never. */
export async function listAgents(pool: Pool): Promise<Array<AgentRecord & { lastUsedAt: string | null }>> {
  const result = await pool.query<AgentRow & { last_used_at: Date | null }>(
    'SELECT id, name, enabled, created_at, last_used_at FROM agents ORDER BY created_at, name',
  );
  return result.rows.map((row) => ({ ...fromRow(row), lastUsedAt: row.last_used_at?.toISOString() ?? null }));
}

/**
 * A last-used write that takes longer than this is given up and its connection closed.
 * The limit is this side's only: Postgres may still finish a write it was stuck on, which
 * does no harm, since the time never goes back.
 */
const RECORD_USE_TIMEOUT_MS = 5_000;

/**
 * Sets an agent's last-used time to now, by the database's clock like
 * `created_at` (NEWS-277). The time never goes back. An agent disabled since
 * its token was checked is left as it is. A row another session has locked is
 * skipped rather than waited for: the next call records the time.
 */
export async function recordAgentUse(pool: Pool, id: string, timeoutMs = RECORD_USE_TIMEOUT_MS): Promise<void> {
  const query: QueryConfig & { query_timeout: number } = {
    text: `UPDATE agents SET last_used_at = greatest(last_used_at, now())
           WHERE id = (SELECT id FROM agents WHERE id = $1 AND enabled FOR NO KEY UPDATE SKIP LOCKED)`,
    values: [id],
    query_timeout: timeoutMs,
  };
  await pool.query(query);
}

export async function findAgentByName(pool: Pool, name: string): Promise<AgentRecord | null> {
  const result = await pool.query<AgentRow>(
    'SELECT id, name, enabled, created_at FROM agents WHERE lower(name) = lower($1)',
    [name.trim()],
  );
  const row = result.rows[0];
  return row ? fromRow(row) : null;
}

/** The agent a token hash belongs to, with its stored hash, or null. Disabled agents are returned too. */
export async function findAgentByTokenHash(
  pool: Pool,
  tokenHash: string,
): Promise<(AgentRecord & { tokenHash: string }) | null> {
  const result = await pool.query<AgentRow & { token_hash: string }>(
    'SELECT id, name, enabled, created_at, token_hash FROM agents WHERE token_hash = $1',
    [tokenHash],
  );
  const row = result.rows[0];
  return row ? { ...fromRow(row), tokenHash: row.token_hash } : null;
}

/** Turns an agent off: its token stops working at once. Its rows keep naming it. */
export async function disableAgent(pool: Pool, id: string): Promise<boolean> {
  const result = await pool.query('UPDATE agents SET enabled = false WHERE id = $1 AND enabled', [id]);
  return result.rowCount === 1;
}

/**
 * Turns a disabled agent back on (NEWS-453). The same token works again; no
 * new token is made. False when the agent is unknown or already enabled.
 */
export async function enableAgent(pool: Pool, id: string): Promise<boolean> {
  const result = await pool.query('UPDATE agents SET enabled = true WHERE id = $1 AND NOT enabled', [id]);
  return result.rowCount === 1;
}

export type AgentActivity = AgentRecord & { lastWroteAt: string | null };

/**
 * Every agent with the time of the newest row it wrote (NEWS-453), by the
 * row's own time: a story entry's or breaking item's `occurred_at`, a morning
 * item's `posted_at`, a roundup item's `roundup_at`, a CFP footer note's day
 * (at 00:00 UTC). The other written tables (stories, tags, sources, links and
 * so on) have no time of their own, so they are not counted. No schema change, so an
 * entry written about an earlier moment counts as that moment. Null when it
 * has written none of these. The token hash is never read.
 */
export async function listAgentsWithActivity(pool: Pool): Promise<AgentActivity[]> {
  const result = await pool.query<AgentRow & { last_wrote_at: Date | null }>(
    `SELECT a.id, a.name, a.enabled, a.created_at,
            (SELECT max(t) FROM (
               SELECT max(occurred_at) AS t FROM story_entries WHERE written_by_agent_id = a.id
               UNION ALL SELECT max(occurred_at) FROM breaking_items WHERE written_by_agent_id = a.id
               UNION ALL SELECT max(posted_at) FROM morning_items WHERE written_by_agent_id = a.id
               UNION ALL SELECT max(roundup_at) FROM cfp_roundup_items WHERE written_by_agent_id = a.id
               UNION ALL SELECT max(day)::timestamp AT TIME ZONE 'UTC' FROM cfp_day_notes WHERE written_by_agent_id = a.id
             ) w) AS last_wrote_at
       FROM agents a ORDER BY a.created_at, a.name`,
  );
  return result.rows.map((row) => ({ ...fromRow(row), lastWroteAt: row.last_wrote_at?.toISOString() ?? null }));
}

/** Replaces an agent's token hash: the old token stops working at once. Does not re-enable. */
export async function setAgentTokenHash(pool: Pool, id: string, tokenHash: string): Promise<boolean> {
  const result = await pool.query('UPDATE agents SET token_hash = $2 WHERE id = $1', [id, tokenHash]);
  return result.rowCount === 1;
}

/** Tables whose rows record a writer, in the order a claim reports them. */
export const WRITTEN_TABLES = [
  'stories',
  'story_sources',
  'story_tags',
  'story_dates',
  'story_panels',
  'story_links',
  'story_categories',
  'story_entries',
  'breaking_items',
  'cfp_roundup_items',
  'cfp_day_notes',
  'morning_items',
] as const;

export type ClaimCounts = Record<(typeof WRITTEN_TABLES)[number], number>;

/**
 * Gives every row with no writer, and every story with no creator, to one
 * agent: the rows written under INGEST_TOKEN before agents existed. Run once,
 * inside the caller's transaction, when the operator adds that agent.
 */
export async function claimUnattributed(client: PoolClient, agentId: string): Promise<ClaimCounts> {
  const counts = {} as ClaimCounts;
  // Lock the unclaimed stories in the shared order first, so the update cannot
  // deadlock with a post or a reassign (NEWS-529).
  await client.query(
    `SELECT id FROM stories WHERE written_by_agent_id IS NULL AND written_by_user_id IS NULL
     ORDER BY ${STORY_LOCK_ORDER} FOR NO KEY UPDATE`,
  );
  for (const table of WRITTEN_TABLES) {
    const creator = table === 'stories' ? ', created_by_agent_id = $1' : '';
    const result = await client.query(
      `UPDATE ${table} SET written_by_agent_id = $1${creator}
       WHERE written_by_agent_id IS NULL AND written_by_user_id IS NULL`,
      [agentId],
    );
    counts[table] = result.rowCount ?? 0;
  }
  return counts;
}

/** Gives every unattributed row to an existing agent, in one transaction. */
export async function claimForAgent(pool: Pool, agentId: string): Promise<ClaimCounts> {
  return inTransaction(pool, (client) => claimUnattributed(client, agentId));
}

/** Adds an agent, and when asked, gives it every unattributed row, in one transaction. */
export async function addAgent(
  pool: Pool,
  input: { name: string; tokenHash: string; claimUnattributed?: boolean },
): Promise<{ agent: AgentRecord; claimed: ClaimCounts | null }> {
  return inTransaction(pool, async (client) => {
    const agent = await createAgent(client, input);
    const claimed = input.claimUnattributed ? await claimUnattributed(client, agent.id) : null;
    return { agent, claimed };
  });
}
