import type { Pool } from 'pg';
import { storyRole, storyStatus, type StoryRole, type StoryStatus } from './vocabulary.js';

/**
 * Due checks for tracked stories (NEWS-378, NEWS-400; DECISIONS 2026-12-13).
 * There is no queue table: a story is due when its `next_check_at` has come.
 * The agent that created the story checks it, and marks the check done by
 * re-posting the story with a later `nextCheckAt`, or none. A due story counts
 * as late an hour after its next check, and as missed a day after it. Nothing
 * backs off or gives up: a missed story stays first until it is checked or the
 * admin skips it (`npm run checks`).
 */

export const LATE_AFTER_MS = 60 * 60 * 1000;
export const MISSED_AFTER_MS = 24 * 60 * 60 * 1000;
export const DUE_LIMIT = { default: 50, max: 200 } as const;

export type CheckState = 'upcoming' | 'due' | 'late' | 'missed';

export function checkState(nextCheckAt: Date, now: Date): CheckState {
  const overdue = now.getTime() - nextCheckAt.getTime();
  if (overdue < 0) return 'upcoming';
  if (overdue >= MISSED_AFTER_MS) return 'missed';
  if (overdue >= LATE_AFTER_MS) return 'late';
  return 'due';
}

export type DueStory = {
  id: string;
  role: StoryRole;
  hubId: string | null;
  title: string;
  status: StoryStatus;
  cadence: string | null;
  lastCheckedAt: string | null;
  nextCheckAt: string;
  state: Exclude<CheckState, 'upcoming'>;
};

type DueRow = {
  id: string;
  role: string;
  hub_id: string | null;
  title: string;
  status: string;
  cadence: string | null;
  last_checked_at: Date | null;
  next_check_at: Date;
};

/**
 * The stories this agent created that are due at `now`, shared or private, not
 * removed, oldest next check first, then by id. Asks for one row more than
 * `limit` to know whether more are due.
 */
export async function listDueStories(
  pool: Pool,
  reader: { agentId: string },
  options: { now: Date; limit: number },
): Promise<{ items: DueStory[]; more: boolean }> {
  const result = await pool.query<DueRow>(
    `SELECT id, role, hub_id, title, status, cadence, last_checked_at, next_check_at
     FROM stories
     WHERE created_by_agent_id = $1 AND removed_at IS NULL
       AND next_check_at IS NOT NULL AND next_check_at <= $2
     ORDER BY next_check_at, id COLLATE "C"
     LIMIT $3`,
    [reader.agentId, options.now, options.limit + 1],
  );
  const items = result.rows.slice(0, options.limit).map(
    (row): DueStory => ({
      id: row.id,
      role: storyRole(row.role),
      hubId: row.hub_id,
      title: row.title,
      status: storyStatus(row.status),
      cadence: row.cadence,
      lastCheckedAt: row.last_checked_at === null ? null : row.last_checked_at.toISOString(),
      nextCheckAt: row.next_check_at.toISOString(),
      // The query keeps only stories whose next check has come.
      state: checkState(row.next_check_at, options.now) as DueStory['state'],
    }),
  );
  return { items, more: result.rows.length > options.limit };
}

export type ScheduledCheck = {
  id: string;
  title: string;
  agentName: string | null;
  lastCheckedAt: string | null;
  nextCheckAt: string;
  state: CheckState;
};

/** Every story that is not removed and has a next check, for the admin: oldest first, then by id. */
export async function listScheduledChecks(pool: Pool, now: Date): Promise<ScheduledCheck[]> {
  const result = await pool.query<{
    id: string;
    title: string;
    agent_name: string | null;
    last_checked_at: Date | null;
    next_check_at: Date;
  }>(
    `SELECT s.id, s.title, a.name AS agent_name, s.last_checked_at, s.next_check_at
     FROM stories s LEFT JOIN agents a ON a.id = s.created_by_agent_id
     WHERE s.removed_at IS NULL AND s.next_check_at IS NOT NULL
     ORDER BY s.next_check_at, s.id COLLATE "C"`,
  );
  return result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    agentName: row.agent_name,
    lastCheckedAt: row.last_checked_at === null ? null : row.last_checked_at.toISOString(),
    nextCheckAt: row.next_check_at.toISOString(),
    state: checkState(row.next_check_at, now),
  }));
}

export type SetCheckOutcome = { result: 'set' | 'missing' | 'removed' | 'closed'; hasAgent: boolean; isClosed?: true };

/**
 * Sets a story's next check to `at`, or clears it with null. Who wrote the
 * story is left as it was: the next check is scheduling, not content. A closed
 * story (NEWS-404) gets no next check: `at` is refused as `closed`, and null
 * changes nothing.
 */
export async function setNextCheck(pool: Pool, id: string, at: Date | null): Promise<SetCheckOutcome> {
  const result = await pool.query<{ removed: boolean; closed: boolean; has_agent: boolean }>(
    `WITH found AS (
       SELECT id, removed_at IS NOT NULL AS removed, status = 'closed' AS closed,
              created_by_agent_id IS NOT NULL AS has_agent
       FROM stories WHERE id = $1 FOR UPDATE),
          changed AS (
            UPDATE stories s SET next_check_at = $2
            FROM found WHERE s.id = found.id AND NOT found.removed AND NOT found.closed
            RETURNING s.id)
     SELECT removed, closed, has_agent FROM found`,
    [id, at],
  );
  const row = result.rows[0];
  if (row === undefined) return { result: 'missing', hasAgent: false };
  if (row.removed) return { result: 'removed', hasAgent: row.has_agent };
  if (row.closed && at !== null) return { result: 'closed', hasAgent: row.has_agent };
  if (row.closed) return { result: 'set', hasAgent: row.has_agent, isClosed: true };
  return { result: 'set', hasAgent: row.has_agent };
}

export type CloseOutcome =
  | { result: 'closed'; summaryGiven: boolean }
  | { result: 'missing' | 'removed' | 'no-summary' };

/**
 * The operator closes a story (NEWS-404): status closed, the final summary as
 * its NOW line (the one given, or the one it has), and no next check. Who wrote
 * the story is left as it was. The database dates the close.
 */
export async function closeStory(pool: Pool, id: string, summary: string | null): Promise<CloseOutcome> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query<{ removed: boolean; now_summary: string | null }>(
      'SELECT removed_at IS NOT NULL AS removed, now_summary FROM stories WHERE id = $1 FOR UPDATE',
      [id],
    );
    const row = found.rows[0];
    let outcome: CloseOutcome;
    if (row === undefined) outcome = { result: 'missing' };
    else if (row.removed) outcome = { result: 'removed' };
    else if (summary === null && (row.now_summary === null || row.now_summary.trim() === '')) {
      outcome = { result: 'no-summary' };
    } else {
      await client.query(
        `UPDATE stories
         SET status = 'closed', next_check_at = NULL,
             now_summary = COALESCE($2, now_summary),
             now_updated_at = CASE WHEN $2::text IS NULL THEN now_updated_at ELSE now() END
         WHERE id = $1`,
        [id, summary],
      );
      outcome = { result: 'closed', summaryGiven: summary !== null };
    }
    await client.query('COMMIT');
    return outcome;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
