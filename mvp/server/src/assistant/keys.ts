import { randomBytes, randomUUID } from 'node:crypto';
import type { Pool, QueryConfig } from 'pg';
import { sessionStamp } from '../auth/accounts.js';
import { hashAgentToken } from '../ingest/agentToken.js';
import { inTransaction } from '../store/postgres/storeSupport.js';

/**
 * Access keys for AI assistants (NEWS-544). A reader makes one in Settings and gives it to a
 * tool, which then reads stories through /mcp. A key is a fixed prefix, so a leaked one is easy
 * to recognise, and 32 random bytes; the site stores only its SHA-256 hash.
 *
 * A key carries the account's session stamp from when it was made, so whatever ends the
 * account's sessions (a new password, a reset, a disable) ends its keys too, for good.
 */

export const ASSISTANT_KEY_PREFIX = 'inrd_';
const KEY_SHAPE = /^inrd_[A-Za-z0-9_-]{43}$/;
export const KEY_NAME_MAX = 60;
/** Most keys one account may have at once. */
export const KEYS_PER_ACCOUNT = 10;

export type AssistantKey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };

type KeyRow = { id: string; name: string; created_at: Date; last_used_at: Date | null };
export type AccountRow = { password_hash: string; session_epoch: number; disabled_at: Date | null };

function toKey(row: KeyRow): AssistantKey {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
  };
}

/** The account's stamp as it is now, or null when it is disabled. */
export function currentStamp(row: AccountRow): string | null {
  return row.disabled_at === null ? sessionStamp(row.password_hash, row.session_epoch) : null;
}

export type MadeKey = { key: AssistantKey; secret: string };

/**
 * Makes a key for the account behind a session. 'ended' when the session's stamp is no longer the
 * account's (the password changed meanwhile), 'full' at KEYS_PER_ACCOUNT. `secret` is not stored.
 */
export async function makeAssistantKey(
  pool: Pool,
  account: { userId: string; stamp: string },
  name: string,
): Promise<MadeKey | 'ended' | 'full'> {
  return inTransaction(pool, async (client) => {
    // The lock keeps a password change, and another key, out until this one is stored.
    const found = await client.query<AccountRow>(
      'SELECT password_hash, session_epoch, disabled_at FROM users WHERE id = $1 FOR UPDATE',
      [account.userId],
    );
    const row = found.rows[0];
    if (row === undefined || currentStamp(row) !== account.stamp) return 'ended';
    // Keys from before the last password change no longer work.
    await client.query('DELETE FROM assistant_keys WHERE user_id = $1 AND stamp <> $2', [account.userId, account.stamp]);
    const held = await client.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM assistant_keys WHERE user_id = $1',
      [account.userId],
    );
    if ((held.rows[0]?.n ?? 0) >= KEYS_PER_ACCOUNT) return 'full';
    const secret = `${ASSISTANT_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    const made = await client.query<KeyRow>(
      `INSERT INTO assistant_keys (id, user_id, name, key_hash, stamp) VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, created_at, last_used_at`,
      [randomUUID(), account.userId, name, hashAgentToken(secret), account.stamp],
    );
    return { key: toKey(made.rows[0] as KeyRow), secret };
  });
}

/** The account's working keys, newest first. */
export async function listAssistantKeys(pool: Pool, userId: string): Promise<AssistantKey[]> {
  const result = await pool.query<KeyRow & AccountRow & { stamp: string }>(
    `SELECT k.id, k.name, k.created_at, k.last_used_at, k.stamp, u.password_hash, u.session_epoch, u.disabled_at
     FROM assistant_keys k JOIN users u ON u.id = k.user_id
     WHERE k.user_id = $1 ORDER BY k.created_at DESC, k.id`,
    [userId],
  );
  return result.rows.filter((row) => currentStamp(row) === row.stamp).map(toKey);
}

/** Turns off one of this account's keys. False when the account has no such key. */
export async function endAssistantKey(pool: Pool, userId: string, id: string): Promise<boolean> {
  const result = await pool.query('DELETE FROM assistant_keys WHERE id = $1 AND user_id = $2', [id, userId]);
  return result.rowCount === 1;
}

/** The key and account behind a secret, or null when it is unknown, turned off or ended with the account's sessions. */
export async function findAssistantKey(
  pool: Pool,
  secret: string,
): Promise<{ id: string; userId: string; email: string } | null> {
  if (!KEY_SHAPE.test(secret)) return null;
  const result = await pool.query<AccountRow & { id: string; user_id: string; email: string; stamp: string }>(
    `SELECT k.id, k.user_id, k.stamp, u.email, u.password_hash, u.session_epoch, u.disabled_at
     FROM assistant_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = $1`,
    [hashAgentToken(secret)],
  );
  const row = result.rows[0];
  if (row === undefined || currentStamp(row) !== row.stamp) return null;
  return { id: row.id, userId: row.user_id, email: row.email };
}

/** Sets a key's or connection's last-used time to now. As for agents, a locked row is skipped and a stuck write given up. */
export async function recordUseOf(pool: Pool, table: 'assistant_keys' | 'assistant_connections', id: string): Promise<void> {
  const query: QueryConfig & { query_timeout: number } = {
    text: `UPDATE ${table} SET last_used_at = greatest(last_used_at, now())
           WHERE id = (SELECT id FROM ${table} WHERE id = $1 FOR NO KEY UPDATE SKIP LOCKED)`,
    values: [id],
    query_timeout: 5_000,
  };
  await pool.query(query);
}

/**
 * Who may use assistant access. The operator's account alone, until ASSISTANT_ACCESS=everyone
 * opens it to every account. Any other value leaves it closed. Read on each request, so turning
 * it back off also stops the keys other accounts made.
 */
export function mayUseAssistants(email: string, operatorEmail: string | undefined): boolean {
  if (process.env.ASSISTANT_ACCESS?.trim() === 'everyone') return true;
  const operator = operatorEmail?.trim().toLowerCase() ?? '';
  return operator !== '' && email.trim().toLowerCase() === operator;
}
