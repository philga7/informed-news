import type { Pool } from 'pg';
import { limitedQuery } from './storeSupport.js';

/**
 * Sessions ended by signing out (NEWS-371). A session is a signed cookie, so a
 * saved copy outlives the browser's; its random id listed here is what ends it.
 */

/** How long a session lasts after its sign-in. The cookie and the server's own check both use it. */
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Whether the session with this id was signed out. */
export async function isSessionRevoked(pool: Pool, sid: string, timeLeftMs: () => number): Promise<boolean> {
  const result = await pool.query<{ revoked: boolean }>(
    limitedQuery('SELECT EXISTS (SELECT 1 FROM revoked_sessions WHERE sid = $1) AS revoked', [sid], timeLeftMs),
  );
  return result.rows[0]?.revoked === true;
}

/**
 * End the session with this id, and delete the rows that are past the session
 * age. Doing it again keeps the first time. Rows another sign-out is deleting
 * at the same moment are skipped, so two of them cannot block each other.
 */
export async function revokeSession(pool: Pool, sid: string, at: Date, timeLeftMs: () => number): Promise<void> {
  await pool.query(
    limitedQuery(
      `WITH old AS (
         SELECT sid FROM revoked_sessions WHERE revoked_at < $3 FOR UPDATE SKIP LOCKED
       ), pruned AS (
         DELETE FROM revoked_sessions WHERE sid IN (SELECT sid FROM old)
       )
       INSERT INTO revoked_sessions (sid, revoked_at) VALUES ($1, $2)
       ON CONFLICT (sid) DO NOTHING`,
      [sid, at, new Date(at.getTime() - SESSION_MAX_AGE_MS)],
      timeLeftMs,
    ),
  );
}
