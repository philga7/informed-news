import type { Pool } from 'pg';
import { DashboardStoreError } from './storeSupport.js';

/**
 * Who wrote a row (NEWS-263): an agent, through its token, or a signed-in
 * user. Every store write records one. Rows written before schema v5 have
 * none until the operator claims them for an agent.
 */
export type Writer = { agentId: string } | { userId: string };

/**
 * How a read-back names a writer (NEWS-275). An agent includes its stored
 * name. A user is the id only. Null for a row written before v5 and not claimed.
 */
export type WriterName = { agent: string; name: string } | { user: string } | null;

/** The two writer columns on one row, as stored. */
export type StoredWriter = { agentId: string | null; userId: string | null };

/** The two writer column values, agent first, for an INSERT or UPDATE. */
export function writerParams(writer: Writer): [string | null, string | null] {
  if ('agentId' in writer && typeof writer.agentId === 'string' && writer.agentId !== '') {
    return [writer.agentId, null];
  }
  if ('userId' in writer && typeof writer.userId === 'string' && writer.userId !== '') {
    return [null, writer.userId];
  }
  throw new DashboardStoreError('a write needs a writer: an agent or a user');
}

/**
 * Names every writer on one read. Agent ids are resolved in a single query,
 * including a disabled agent, so a story's creator and last writer do not
 * cost a query each and nested rows are not looked up at all. No agent id
 * means no query. A stored agent id with no row is a broken reference.
 */
export async function writerName(pool: Pool, writers: readonly StoredWriter[]): Promise<WriterName[]> {
  const ids = [...new Set(writers.flatMap(({ agentId }) => (agentId === null ? [] : [agentId])))];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const result = await pool.query<{ id: string; name: string }>(
      'SELECT id, name FROM agents WHERE id = ANY($1::text[])',
      [ids],
    );
    for (const row of result.rows) names.set(row.id, row.name);
  }
  return writers.map(({ agentId, userId }) => {
    if (agentId !== null) {
      const name = names.get(agentId);
      if (name === undefined) throw new Error('ingest writer names an agent that is not stored');
      return { agent: agentId, name };
    }
    if (userId !== null) return { user: userId };
    return null;
  });
}
