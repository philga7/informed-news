import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { hashAgentToken } from '../ingest/agentToken.js';
import { inTransaction } from '../store/postgres/storeSupport.js';
import { currentStamp, type AccountRow } from './keys.js';

/**
 * Connections of Claude's own apps (NEWS-545): OAuth 2.1 with PKCE, for one client that is known
 * ahead of time. An ask to connect becomes a signed request, an Allow turns it into a one-time
 * code, and Claude trades the code for a short-lived access token and a refresh token.
 *
 * Like an access key, a connection carries the account's session stamp from when it was allowed,
 * so a new password, a reset or a disable ends it for good. Only SHA-256 hashes are stored.
 */

/** Claude's published client (https://claude.ai/oauth/mcp-oauth-client-metadata) and its one callback. */
export const CLAUDE_CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
export const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

export const REQUEST_MS = 10 * 60_000;
export const CODE_MS = 60_000;
export const ACCESS_MS = 60 * 60_000;
/** Counted from the last renewal, so only a connection nobody uses runs out. */
export const REFRESH_MS = 90 * 24 * 60 * 60_000;
/** A refresh token may be sent again this soon after its use: the answer was lost, or two devices renewed at once. */
export const REUSE_MS = 60_000;
export const CONNECTIONS_PER_ACCOUNT = 10;

const ACCESS_PREFIX = 'inra_';
const REFRESH_PREFIX = 'inrr_';
const CODE_PREFIX = 'inrc_';
const SECRET_SHAPE = /^inr[acr]_[A-Za-z0-9_-]{43}$/;
/** A PKCE S256 challenge: a SHA-256 in base64url. */
const CHALLENGE_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_SHAPE = /^[A-Za-z0-9._~-]{43,128}$/;

const makeSecret = (prefix: string): string => `${prefix}${randomBytes(32).toString('base64url')}`;
const isSecret = (value: string, prefix: string): boolean => value.startsWith(prefix) && SECRET_SHAPE.test(value);
const after = (now: Date, ms: number): Date => new Date(now.getTime() + ms);

/** One ask to connect. `issuer` is the address it was made at, sent back with the answer (RFC 9207). */
export type ConnectRequest = { id: string; challenge: string; state: string | null; issuer: string; expiresAt: number };

export const isChallenge = (value: string): boolean => CHALLENGE_SHAPE.test(value);

function signatureOf(payload: string): Buffer {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret) throw new Error('SESSION_SECRET is not set');
  return createHmac('sha256', secret).update(`assistant connect request\n${payload}`).digest();
}

/** The request as signed text for the approval page's address. Nothing is stored for someone not signed in. */
export function signRequest(ask: Pick<ConnectRequest, 'challenge' | 'state' | 'issuer'>, now: Date): string {
  const request: ConnectRequest = { ...ask, id: randomUUID(), expiresAt: now.getTime() + REQUEST_MS };
  const payload = Buffer.from(JSON.stringify(request)).toString('base64url');
  return `${payload}.${signatureOf(payload).toString('base64url')}`;
}

/** The request behind signed text, or null when it was changed or has run out. */
export function openRequest(signed: string, now: Date): ConnectRequest | null {
  const [payload = '', signature = '', extra] = signed.split('.');
  const given = Buffer.from(signature, 'base64url');
  const wanted = signatureOf(payload);
  if (extra !== undefined || given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  const request = JSON.parse(Buffer.from(payload, 'base64url').toString()) as ConnectRequest;
  return request.expiresAt > now.getTime() ? request : null;
}

/** Claude's callback with the answer to a request. */
export function callbackWith(request: Pick<ConnectRequest, 'state' | 'issuer'>, answer: Record<string, string>): string {
  const url = new URL(CLAUDE_CALLBACK);
  for (const [name, value] of Object.entries(answer)) url.searchParams.set(name, value);
  if (request.state !== null) url.searchParams.set('state', request.state);
  url.searchParams.set('iss', request.issuer);
  return url.href;
}

export async function wasAllowed(pool: Pool, request: ConnectRequest): Promise<boolean> {
  const found = await pool.query('SELECT 1 FROM assistant_codes WHERE request_id = $1', [request.id]);
  return found.rowCount !== 0;
}

/** Allows a request: a code that works once, for a minute. Null when it was allowed before. */
export async function allowRequest(
  pool: Pool,
  account: { userId: string; stamp: string },
  request: ConnectRequest,
  now: Date,
): Promise<string | null> {
  // A code is kept past its minute, until its request has run out too, so neither can be used again.
  await pool.query('DELETE FROM assistant_codes WHERE expires_at < $1', [after(now, -REQUEST_MS)]);
  const code = makeSecret(CODE_PREFIX);
  const made = await pool.query(
    `INSERT INTO assistant_codes (code_hash, request_id, user_id, stamp, challenge, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (request_id) DO NOTHING`,
    [hashAgentToken(code), request.id, account.userId, account.stamp, request.challenge, after(now, CODE_MS)],
  );
  return made.rowCount === 1 ? code : null;
}

export type Tokens = { access: string; refresh: string };

async function issueTokens(client: PoolClient, connectionId: string, now: Date): Promise<Tokens> {
  const tokens = { access: makeSecret(ACCESS_PREFIX), refresh: makeSecret(REFRESH_PREFIX) };
  await client.query(
    `INSERT INTO assistant_tokens (token_hash, connection_id, kind, expires_at)
     VALUES ($1, $3, 'access', $4), ($2, $3, 'refresh', $5)`,
    [hashAgentToken(tokens.access), hashAgentToken(tokens.refresh), connectionId, after(now, ACCESS_MS), after(now, REFRESH_MS)],
  );
  return tokens;
}

/** A connection Claude can still renew. */
const LIVE = `EXISTS (SELECT 1 FROM assistant_tokens t WHERE t.connection_id = c.id
  AND t.kind = 'refresh' AND t.used_at IS NULL AND t.expires_at > $2)`;

/**
 * Trades a code for a connection's first tokens. Null when the code is unknown, has run out, or its
 * verifier is wrong. A code sent a second time also ends the connection it made: one of the two
 * senders was not Claude.
 */
export async function tradeCode(pool: Pool, code: string, verifier: string, now: Date): Promise<Tokens | null> {
  if (!isSecret(code, CODE_PREFIX) || !VERIFIER_SHAPE.test(verifier)) return null;
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return inTransaction(pool, async (client) => {
    const found = await client.query<
      AccountRow & { user_id: string; stamp: string; challenge: string; expires_at: Date; connection_id: string | null }
    >(
      `SELECT k.user_id, k.stamp, k.challenge, k.expires_at, k.connection_id, u.password_hash, u.session_epoch, u.disabled_at
       FROM assistant_codes k JOIN users u ON u.id = k.user_id WHERE k.code_hash = $1 FOR UPDATE OF k`,
      [hashAgentToken(code)],
    );
    const row = found.rows[0];
    if (row === undefined || row.challenge !== challenge) return null;
    if (row.connection_id !== null) {
      await client.query('DELETE FROM assistant_connections WHERE id = $1', [row.connection_id]);
      return null;
    }
    if (row.expires_at <= now || currentStamp(row) !== row.stamp) return null;

    // Connections that no longer work make room first, then the longest unused.
    await client.query(`DELETE FROM assistant_connections c WHERE c.user_id = $1 AND (c.stamp <> $3 OR NOT ${LIVE})`, [
      row.user_id,
      now,
      row.stamp,
    ]);
    await client.query(
      `DELETE FROM assistant_connections WHERE id IN (
         SELECT id FROM assistant_connections WHERE user_id = $1
         ORDER BY coalesce(last_used_at, created_at) DESC, id OFFSET $2)`,
      [row.user_id, CONNECTIONS_PER_ACCOUNT - 1],
    );
    const id = randomUUID();
    await client.query('INSERT INTO assistant_connections (id, user_id, stamp, created_at) VALUES ($1, $2, $3, $4)', [
      id,
      row.user_id,
      row.stamp,
      now,
    ]);
    await client.query('UPDATE assistant_codes SET connection_id = $2 WHERE code_hash = $1', [hashAgentToken(code), id]);
    return issueTokens(client, id, now);
  });
}

/**
 * New tokens for a refresh token, which is then used up. Null when it is unknown, has run out, or
 * its connection ended. One sent again later than REUSE_MS after its use ends the connection.
 */
export async function renewTokens(
  pool: Pool,
  refresh: string,
  now: Date,
  mayUse: (email: string) => boolean,
): Promise<Tokens | null> {
  if (!isSecret(refresh, REFRESH_PREFIX)) return null;
  const hash = hashAgentToken(refresh);
  return inTransaction(pool, async (client) => {
    // The connection is locked first, as turning it off does, so the two can't wait on each other.
    const found = await client.query<AccountRow & { id: string; stamp: string; email: string }>(
      `SELECT c.id, c.stamp, u.email, u.password_hash, u.session_epoch, u.disabled_at
       FROM assistant_connections c JOIN users u ON u.id = c.user_id
       WHERE c.id = (SELECT connection_id FROM assistant_tokens WHERE token_hash = $1 AND kind = 'refresh')
       FOR UPDATE OF c`,
      [hash],
    );
    const connection = found.rows[0];
    if (connection === undefined || currentStamp(connection) !== connection.stamp || !mayUse(connection.email)) return null;
    const token = (
      await client.query<{ expires_at: Date; used_at: Date | null }>(
        'SELECT expires_at, used_at FROM assistant_tokens WHERE token_hash = $1',
        [hash],
      )
    ).rows[0];
    if (token === undefined || token.expires_at <= now) return null;
    if (token.used_at !== null && now.getTime() - token.used_at.getTime() > REUSE_MS) {
      await client.query('DELETE FROM assistant_connections WHERE id = $1', [connection.id]);
      return null;
    }
    await client.query('UPDATE assistant_tokens SET used_at = coalesce(used_at, $2) WHERE token_hash = $1', [hash, now]);
    await client.query('DELETE FROM assistant_tokens WHERE connection_id = $1 AND expires_at <= $2', [connection.id, now]);
    return issueTokens(client, connection.id, now);
  });
}

/**
 * The connection and account behind an access token. 'expired' when its hour is over, which is how
 * Claude learns to renew it; null when it doesn't work otherwise.
 */
export async function findConnection(
  pool: Pool,
  access: string,
  now: Date,
): Promise<{ id: string; userId: string; email: string } | 'expired' | null> {
  if (!isSecret(access, ACCESS_PREFIX)) return null;
  const result = await pool.query<AccountRow & { id: string; user_id: string; email: string; stamp: string; expires_at: Date }>(
    `SELECT c.id, c.user_id, c.stamp, t.expires_at, u.email, u.password_hash, u.session_epoch, u.disabled_at
     FROM assistant_tokens t JOIN assistant_connections c ON c.id = t.connection_id JOIN users u ON u.id = c.user_id
     WHERE t.token_hash = $1 AND t.kind = 'access'`,
    [hashAgentToken(access)],
  );
  const row = result.rows[0];
  if (row === undefined || currentStamp(row) !== row.stamp) return null;
  if (row.expires_at <= now) return 'expired';
  return { id: row.id, userId: row.user_id, email: row.email };
}

export type AssistantConnection = { id: string; app: string; createdAt: string; lastUsedAt: string | null };

/** The account's working connections, newest first. */
export async function listConnections(pool: Pool, userId: string, now: Date): Promise<AssistantConnection[]> {
  const result = await pool.query<AccountRow & { id: string; stamp: string; created_at: Date; last_used_at: Date | null }>(
    `SELECT c.id, c.stamp, c.created_at, c.last_used_at, u.password_hash, u.session_epoch, u.disabled_at
     FROM assistant_connections c JOIN users u ON u.id = c.user_id
     WHERE c.user_id = $1 AND ${LIVE} ORDER BY c.created_at DESC, c.id`,
    [userId, now],
  );
  return result.rows
    .filter((row) => currentStamp(row) === row.stamp)
    .map((row) => ({
      id: row.id,
      app: 'Claude',
      createdAt: row.created_at.toISOString(),
      lastUsedAt: row.last_used_at?.toISOString() ?? null,
    }));
}

/** Ends one of this account's connections, tokens and all. False when the account has no such connection. */
export async function endConnection(pool: Pool, userId: string, id: string): Promise<boolean> {
  const result = await pool.query('DELETE FROM assistant_connections WHERE id = $1 AND user_id = $2', [id, userId]);
  return result.rowCount === 1;
}
