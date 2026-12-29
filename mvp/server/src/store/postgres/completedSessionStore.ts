import type { Pool } from 'pg';
import { SESSION_MAX_AGE_MS } from './revokedSessionStore.js';
import { limitedQuery } from './storeSupport.js';

/**
 * Site-password sessions made while the operator account could not be looked up, and completed
 * later (NEWS-535). The cookie never changes, so the account and stamp are kept here, by the
 * session's id. `readPendingSession` reads them.
 */

/**
 * Keep the account and stamp a session was completed with, and delete the rows that are past the
 * session age. The first row wins and is never changed: requests that complete one session at the
 * same time must read it back to agree on one stamp. Rows another request is deleting are skipped.
 */
export async function storeCompletedSession(
  pool: Pool,
  sid: string,
  completed: { userId: string; stamp: string },
  at: Date,
  timeLeftMs: () => number,
): Promise<void> {
  await pool.query(
    limitedQuery(
      `WITH old AS (
         SELECT sid FROM completed_sessions WHERE completed_at < $5 FOR UPDATE SKIP LOCKED
       ), pruned AS (
         DELETE FROM completed_sessions WHERE sid IN (SELECT sid FROM old)
       )
       INSERT INTO completed_sessions (sid, user_id, stamp, completed_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (sid) DO NOTHING`,
      [sid, completed.userId, completed.stamp, at, new Date(at.getTime() - SESSION_MAX_AGE_MS)],
      timeLeftMs,
    ),
  );
}
