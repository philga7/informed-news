import type { Pool, PoolClient } from 'pg';
import { DashboardStoreError, STORY_LOCK_ORDER } from './storeSupport.js';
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
     WHERE created_by_agent_id = $1 AND removed_at IS NULL AND NOT draft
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

/** An agent, as the operator names it. */
export type NamedAgent = { id: string; name: string };

/** How often a reassign starts again when a branch is added meanwhile. */
const REASSIGN_TRIES = 3;

/** One story a reassign moves (or would move), with what the operator is shown. */
export type ReassignedStory = {
  id: string;
  /** Its next check, unchanged by the reassign; null when it has none. */
  nextCheckAt: string | null;
  /** Its entries that are not removed, counted by who wrote each, by writer name. */
  entries: { writer: string; count: number }[];
};

/** A branch left where it was, and why. */
export type SkippedBranch = { id: string; why: string };

export type ReassignOutcome =
  | {
      result: 'reassigned';
      dryRun: boolean;
      from: NamedAgent;
      to: NamedAgent;
      /** The story first, then each branch moved with it, by id. */
      moved: ReassignedStory[];
      skipped: SkippedBranch[];
    }
  | { result: 'already-owned'; id: string; owner: NamedAgent }
  | { result: 'missing' | 'removed' | 'unknown-agent' | 'disabled-agent' | 'user-created' | 'no-creator' };

type OwnerRow = {
  id: string;
  removed: boolean;
  next_check_at: Date | null;
  created_by_agent_id: string | null;
  created_by_user_id: string | null;
};

/**
 * Hands a tracked story to another agent (NEWS-411; DECISIONS 2026-12-14): the
 * story's creator becomes `toAgent` (matched by name in any case), so the due
 * read, soft removes and, for a private story, who sees it follow the new
 * agent. Who wrote the story, its rows and its entries is left as it was, and
 * so are its next check, status and content. A hub's branches that its old
 * creator made move with it in the same transaction; any other branch (another
 * agent's, a user's, one with no creator, or a removed one) is left and listed
 * as skipped. One `story_owner_changes` row is written per story moved. A dry
 * run answers the same and changes nothing. Refused, with nothing changed: an
 * unknown or removed story, an unknown or disabled agent, and a story a user
 * created or that has no creator.
 *
 * A branch added while this waited for the story's lock is not locked yet, so
 * the transaction is rolled back and started again (NEWS-536). Branches added on
 * each of REASSIGN_TRIES tries are a `conflict` error, with nothing changed.
 */
export async function reassignStory(
  pool: Pool,
  request: { storyId: string; toAgent: string; reason?: string | null; dryRun?: boolean },
): Promise<ReassignOutcome> {
  const client = await pool.connect();
  try {
    for (let attempt = 1; attempt <= REASSIGN_TRIES; attempt += 1) {
      await client.query('BEGIN');
      const outcome = await reassignIn(client, request);
      if (outcome !== 'branch-added') {
        await client.query(outcome.result === 'reassigned' && !request.dryRun ? 'COMMIT' : 'ROLLBACK');
        return outcome;
      }
      // Lets go of every lock, the story's included.
      await client.query('ROLLBACK');
    }
    throw new DashboardStoreError(
      `branches were being added to ${request.storyId} while it was reassigned; nothing changed, try again`,
      { reason: 'conflict' },
    );
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function reassignIn(
  client: PoolClient,
  request: { storyId: string; toAgent: string; reason?: string | null; dryRun?: boolean },
): Promise<ReassignOutcome | 'branch-added'> {
  // The one order for holding several stories (NEWS-329). A branch may
  // itself have branches, so the story is sorted with them, not always taken last.
  // The branches are read again below, after the story's lock, which keeps new
  // branches out. One added before that lock is not locked yet: taking it now
  // would be out of order, so the caller starts again (NEWS-536).
  const locked = await client.query<{ id: string }>(
    `SELECT id FROM stories WHERE hub_id = $1 OR id = $1 ORDER BY ${STORY_LOCK_ORDER} FOR UPDATE`,
    [request.storyId],
  );
  const found = await client.query<OwnerRow>(
    `SELECT id, removed_at IS NOT NULL AS removed, next_check_at, created_by_agent_id, created_by_user_id
     FROM stories WHERE id = $1 FOR UPDATE`,
    [request.storyId],
  );
  const story = found.rows[0];
  if (story === undefined) return { result: 'missing' };
  if (story.removed) return { result: 'removed' };

  const target = await client.query<{ id: string; name: string; enabled: boolean }>(
    'SELECT id, name, enabled FROM agents WHERE lower(name) = lower($1)',
    [request.toAgent.trim()],
  );
  const to = target.rows[0];
  if (to === undefined) return { result: 'unknown-agent' };
  if (!to.enabled) return { result: 'disabled-agent' };

  if (story.created_by_user_id !== null) return { result: 'user-created' };
  if (story.created_by_agent_id === null) return { result: 'no-creator' };
  const fromId = story.created_by_agent_id;
  if (fromId === to.id) return { result: 'already-owned', id: story.id, owner: { id: to.id, name: to.name } };
  const names = await agentNames(client);

  const branches = await client.query<OwnerRow>(
    `SELECT id, removed_at IS NOT NULL AS removed, next_check_at, created_by_agent_id, created_by_user_id
     FROM stories WHERE hub_id = $1 ORDER BY id COLLATE "C"`,
    [story.id],
  );
  // No lock on that read: every branch it may move is already held.
  const held = new Set(locked.rows.map((row) => row.id));
  if (branches.rows.some((row) => !held.has(row.id))) return 'branch-added';
  const moving: OwnerRow[] = [story];
  const skipped: SkippedBranch[] = [];
  for (const row of branches.rows) {
    const why = skipReason(row, fromId, to, names);
    if (why === null) moving.push(row);
    else skipped.push({ id: row.id, why });
  }

  const ids = moving.map((row) => row.id);
  const counts = await client.query<{ story_id: string; agent_id: string | null; user_id: string | null; n: string }>(
    `SELECT story_id, written_by_agent_id AS agent_id, written_by_user_id AS user_id, count(*) AS n
     FROM story_entries WHERE story_id = ANY($1::text[]) AND removed_at IS NULL
     GROUP BY 1, 2, 3`,
    [ids],
  );
  const moved = moving.map(
    (row): ReassignedStory => ({
      id: row.id,
      nextCheckAt: row.next_check_at === null ? null : row.next_check_at.toISOString(),
      entries: counts.rows
        .filter((count) => count.story_id === row.id)
        .map((count) => ({
          writer:
            count.agent_id !== null
              ? (names.get(count.agent_id)?.name ?? count.agent_id)
              : count.user_id !== null
                ? `user ${count.user_id}`
                : 'no writer',
          count: Number(count.n),
        }))
        .sort((a, b) => (a.writer < b.writer ? -1 : a.writer > b.writer ? 1 : 0)),
    }),
  );

  if (!request.dryRun) {
    await client.query('UPDATE stories SET created_by_agent_id = $2 WHERE id = ANY($1::text[])', [ids, to.id]);
    await client.query(
      `INSERT INTO story_owner_changes (story_id, from_agent_id, to_agent_id, reason)
       SELECT unnest($1::text[]), $2, $3, $4`,
      [ids, fromId, to.id, request.reason ?? null],
    );
  }
  const from = names.get(fromId) ?? { id: fromId, name: fromId };
  return { result: 'reassigned', dryRun: request.dryRun === true, from, to: { id: to.id, name: to.name }, moved, skipped };
}

function skipReason(row: OwnerRow, fromId: string, to: NamedAgent, names: Map<string, NamedAgent>): string | null {
  if (row.removed) return 'removed';
  if (row.created_by_user_id !== null) return 'created by a user';
  if (row.created_by_agent_id === null) return 'has no creator';
  if (row.created_by_agent_id === fromId) return null;
  if (row.created_by_agent_id === to.id) return `already owned by ${to.name}`;
  return `created by ${names.get(row.created_by_agent_id)?.name ?? row.created_by_agent_id}`;
}

async function agentNames(client: PoolClient): Promise<Map<string, NamedAgent>> {
  const result = await client.query<NamedAgent>('SELECT id, name FROM agents');
  return new Map(result.rows.map((row) => [row.id, { id: row.id, name: row.name }]));
}
