import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { DashboardStoreError, asInstant, limitedQuery, pgErrorCode, requiredText } from './storeSupport.js';

/**
 * Invite-only user accounts (NEWS-254). The store keeps a password hash and
 * never sees a password: hashing and checking live in `auth/accounts.ts`.
 */

export type UserRecord = {
  id: string;
  /** Trimmed and lowercased. Unique regardless of case. */
  email: string;
  displayName: string;
  /** UTC ISO time. */
  createdAt: string;
  /** UTC ISO time, or null for an active account. */
  disabledAt: string | null;
};

/**
 * A user with the stored hash and session epoch, for sign-in and the session
 * check only. The epoch goes up by one each time the account is disabled
 * (NEWS-466), which ends the sessions it held.
 */
export type UserWithPasswordHash = UserRecord & { passwordHash: string; sessionEpoch: number };

export type UserInput = {
  email: string;
  displayName: string;
  passwordHash: string;
  /** Defaults to now. Must carry a zone. */
  createdAt?: string;
};

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  created_at: Date;
  disabled_at: Date | null;
  session_epoch: number;
};

const UNIQUE_VIOLATION = '23505';
/** Columns a new row is inserted with; the session epoch takes its default. */
const INSERT_COLUMNS = 'id, email, password_hash, display_name, created_at, disabled_at';
const USER_COLUMNS = `${INSERT_COLUMNS}, session_epoch`;

/** An email as the store keeps it. Only a basic shape check: one @, no spaces. */
export function normalizeEmail(value: string): string {
  const email = requiredText(value, 'email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new DashboardStoreError('email must look like name@host');
  }
  return email;
}

function toRecord(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    createdAt: row.created_at.toISOString(),
    disabledAt: row.disabled_at === null ? null : row.disabled_at.toISOString(),
  };
}

function withHash(row: UserRow): UserWithPasswordHash {
  return { ...toRecord(row), passwordHash: row.password_hash, sessionEpoch: row.session_epoch };
}

export async function createUser(pool: Pool, input: UserInput): Promise<UserRecord> {
  const email = normalizeEmail(input.email);
  const displayName = requiredText(input.displayName, 'displayName');
  const passwordHash = requiredText(input.passwordHash, 'passwordHash');
  const createdAt =
    input.createdAt === undefined
      ? new Date().toISOString()
      : asInstant(input.createdAt, 'createdAt');
  const id = randomUUID();
  try {
    await pool.query(
      `INSERT INTO users (${INSERT_COLUMNS}) VALUES ($1, $2, $3, $4, $5, NULL)`,
      [id, email, passwordHash, displayName, createdAt],
    );
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) {
      throw new DashboardStoreError(`a user with email ${email} already exists`, {
        cause: error,
        reason: 'conflict',
      });
    }
    throw error;
  }
  return { id, email, displayName, createdAt, disabledAt: null };
}

export async function readUser(pool: Pool, id: string): Promise<UserRecord | null> {
  const result = await pool.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  const row = result.rows[0];
  return row ? toRecord(row) : null;
}

/** By id, with the stored hash, for a password change. Includes disabled users. */
export async function readUserWithPasswordHash(pool: Pool, id: string): Promise<UserWithPasswordHash | null> {
  const result = await pool.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  const row = result.rows[0];
  return row ? withHash(row) : null;
}

/**
 * The user a session names, with the stored hash, for the check on every
 * signed-in request; null when there is none or the session `sid` was signed
 * out (NEWS-371). One query answers both. Includes disabled users.
 */
export async function readSessionUser(
  pool: Pool,
  id: string,
  sid: string,
  timeLeftMs: () => number,
): Promise<UserWithPasswordHash | null> {
  const result = await pool.query<UserRow & { revoked: boolean }>(
    limitedQuery(
      `SELECT ${USER_COLUMNS}, EXISTS (SELECT 1 FROM revoked_sessions WHERE sid = $2) AS revoked
         FROM users WHERE id = $1`,
      [id, sid],
      timeLeftMs,
    ),
  );
  const row = result.rows[0];
  return row && !row.revoked ? withHash(row) : null;
}

/** What the server holds on a pending operator session (NEWS-535). */
export type PendingSession = {
  /** Signed out, or ended when it was refused. */
  revoked: boolean;
  /** The stamp the session was completed with, or null when it was not completed yet. */
  completedStamp: string | null;
  /** The account it was completed with, or before that the one with `operatorEmail`. Includes disabled users. */
  user: UserWithPasswordHash | null;
};

/** One query, like `readSessionUser`, for a session whose cookie names no account yet. */
export async function readPendingSession(
  pool: Pool,
  sid: string,
  operatorEmail: string,
  timeLeftMs: () => number,
): Promise<PendingSession> {
  const result = await pool.query<{ revoked: boolean; completed_stamp: string | null } & (UserRow | { id: null })>(
    limitedQuery(
      `SELECT ${USER_COLUMNS}, completed.stamp AS completed_stamp,
              EXISTS (SELECT 1 FROM revoked_sessions WHERE sid = $1) AS revoked
         FROM (SELECT 1) AS always
         LEFT JOIN completed_sessions completed ON completed.sid = $1
         LEFT JOIN users
           ON users.id = COALESCE(completed.user_id, (SELECT o.id FROM users o WHERE lower(o.email) = $2))`,
      [sid, operatorEmail.trim().toLowerCase()],
      timeLeftMs,
    ),
  );
  const row = result.rows[0];
  if (!row) throw new DashboardStoreError('the session check returned no row');
  return { revoked: row.revoked, completedStamp: row.completed_stamp, user: row.id === null ? null : withHash(row) };
}

/** Case-insensitive. Returns the hash too, for sign-in. Includes disabled users. */
export async function findUserByEmail(
  pool: Pool,
  email: string,
): Promise<UserWithPasswordHash | null> {
  const trimmed = email.trim().toLowerCase();
  if (!trimmed) return null;
  const result = await pool.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = $1`,
    [trimmed],
  );
  const row = result.rows[0];
  return row ? withHash(row) : null;
}

/** Every account, oldest first. */
export async function listUsers(pool: Pool): Promise<UserRecord[]> {
  const result = await pool.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users ORDER BY created_at, email`,
  );
  return result.rows.map(toRecord);
}

/**
 * Disable an account. It can no longer sign in, and a session it already holds
 * is refused on its next request. Disabling twice keeps the first time.
 * Disabling an active account bumps its session epoch (NEWS-466), so those
 * sessions stay ended after a re-enable; disabling a disabled one does not.
 * Returns the account, or null when there is none with that id.
 */
export async function disableUser(
  pool: Pool,
  id: string,
  at: string = new Date().toISOString(),
): Promise<UserRecord | null> {
  const when = asInstant(at, 'disabledAt');
  const result = await pool.query<UserRow>(
    `UPDATE users
        SET session_epoch = session_epoch + CASE WHEN disabled_at IS NULL THEN 1 ELSE 0 END,
            disabled_at = COALESCE(disabled_at, $2)
      WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [id, when],
  );
  const row = result.rows[0];
  return row ? toRecord(row) : null;
}

/**
 * Re-enable a disabled account (NEWS-451): clears `disabled_at`. It signs in
 * with the password it had, or a new one if that was reset. Sessions from
 * before the disable stay ended: the disable bumped the epoch (NEWS-466). Enabling an active
 * account changes nothing. Returns the account, or null when there is none.
 */
export async function enableUser(pool: Pool, id: string): Promise<UserRecord | null> {
  const result = await pool.query<UserRow>(
    `UPDATE users SET disabled_at = NULL WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [id],
  );
  const row = result.rows[0];
  return row ? toRecord(row) : null;
}

/** What the admin's account list shows next to each account (NEWS-451). */
export type UserActivity = {
  /** Stories the account follows (`follow` rows, not `hide`). */
  followedStories: number;
  /** Topics the account follows. */
  followedTopics: number;
  /** False while the account follows nothing and has no read place (hides do not count). */
  started: boolean;
};

/** Activity per account id. An account with no rows is missing from the map. */
export async function readUserActivity(pool: Pool): Promise<Map<string, UserActivity>> {
  const result = await pool.query<{ user_id: string; stories: number; topics: number }>(
    `SELECT u.id AS user_id,
            (SELECT count(*)::int FROM user_follows f
              WHERE f.user_id = u.id AND f.state = 'follow' AND f.story_id IS NOT NULL) AS stories,
            (SELECT count(*)::int FROM user_follows f
              WHERE f.user_id = u.id AND f.state = 'follow' AND f.topic_id IS NOT NULL) AS topics
       FROM users u
      WHERE EXISTS (SELECT 1 FROM user_follows f WHERE f.user_id = u.id AND f.state = 'follow')
         OR EXISTS (SELECT 1 FROM read_markers m WHERE m.user_id = u.id)`,
  );
  return new Map(
    result.rows.map((row) => [
      row.user_id,
      { followedStories: row.stories, followedTopics: row.topics, started: true },
    ]),
  );
}

/**
 * Replace an account's password hash. Sessions signed in with the old password
 * stop working on their next request (`auth/accounts.ts`). Returns false when there is no such account. */
export async function setUserPasswordHash(
  pool: Pool,
  id: string,
  passwordHash: string,
): Promise<boolean> {
  const hash = requiredText(passwordHash, 'passwordHash');
  const result = await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, hash]);
  return result.rowCount === 1;
}
