import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from './storeSupport.js';

/**
 * Readers suggest stories and the admin answers (NEWS-522;
 * docs/decisions/2026-12-31-create-and-edit-stories.md).
 *
 * A suggestion is `waiting` until it is declined, or the story made from it is published. While
 * that story is a draft the suggestion still waits for its reader, and the admin sees the draft.
 * A discarded draft leaves the suggestion free to approve again. Taking one back deletes it.
 */

/** How many of a reader's suggestions may wait at a time (Phil, Dec 31, 2026). */
export const WAITING_LIMIT = 3;
/** The newest answered suggestions a list holds; waiting ones are always all there. */
const ANSWERED_SHOWN = 50;

export type SuggestionState = 'waiting' | 'added' | 'declined';

export type Suggestion = {
  id: string;
  subject: string;
  reason: string | null;
  link: string | null;
  state: SuggestionState;
  sentAt: string;
  answeredAt: string | null;
  note: string | null;
  /** The published story it became, when anyone can open it. */
  storyId: string | null;
};

export type AdminSuggestion = Suggestion & {
  from: string;
  /** The admin's unpublished story made from it. */
  draftId: string | null;
};

type Row = {
  id: string;
  subject: string;
  reason: string | null;
  link: string | null;
  state: SuggestionState;
  created_at: Date;
  answered_at: Date | null;
  note: string | null;
  display_name: string;
  open_story_id: string | null;
  draft_id: string | null;
};

const LIST_SQL = `SELECT * FROM (
  SELECT g.id, g.subject, g.reason, g.link, g.state, g.created_at, g.answered_at, g.note, u.display_name,
         CASE WHEN g.state = 'added' AND s.owner_user_id IS NULL THEN s.id END AS open_story_id,
         CASE WHEN g.state = 'waiting' AND s.draft THEN s.id END AS draft_id,
         row_number() OVER (PARTITION BY g.state = 'waiting' ORDER BY g.answered_at DESC, g.id) AS place
    FROM story_suggestions g
    JOIN users u ON u.id = g.user_id
    LEFT JOIN stories s ON s.id = g.story_id AND s.removed_at IS NULL
   WHERE $1::text IS NULL OR g.user_id = $1
  ) listed
  WHERE state = 'waiting' OR place <= ${ANSWERED_SHOWN}
  ORDER BY state <> 'waiting', created_at DESC, id`;

function suggestionOf(row: Row): Suggestion {
  return {
    id: row.id,
    subject: row.subject,
    reason: row.reason,
    link: row.link,
    state: row.state,
    sentAt: row.created_at.toISOString(),
    answeredAt: row.answered_at?.toISOString() ?? null,
    note: row.note,
    storyId: row.open_story_id,
  };
}

/** A reader's own, waiting first, then newest first. */
export async function listOwnSuggestions(pool: Pool, userId: string): Promise<Suggestion[]> {
  return (await pool.query<Row>(LIST_SQL, [userId])).rows.map(suggestionOf);
}

/** Everyone's, for the admin. */
export async function listSuggestions(
  pool: Pool,
): Promise<{ counts: Record<SuggestionState, number>; suggestions: AdminSuggestion[] }> {
  const rows = (await pool.query<Row>(LIST_SQL, [null])).rows;
  const counted = await pool.query<{ state: SuggestionState; n: number }>(
    'SELECT state, count(*)::int AS n FROM story_suggestions GROUP BY state',
  );
  const counts = { waiting: 0, added: 0, declined: 0 };
  for (const { state, n } of counted.rows) counts[state] = n;
  return {
    counts,
    suggestions: rows.map((row) => ({ ...suggestionOf(row), from: row.display_name, draftId: row.draft_id })),
  };
}

export type NewSuggestion = { subject: string; reason: string | null; link: string | null };

/** Stores a suggestion, or null when the reader already has three waiting. */
export async function addSuggestion(pool: Pool, userId: string, given: NewSuggestion, now: Date): Promise<string | null> {
  return inTransaction(pool, async (client) => {
    // One of a reader's sends at a time, so two at once can't pass the limit.
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
    const waiting = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM story_suggestions WHERE user_id = $1 AND state = 'waiting'`,
      [userId],
    );
    if ((waiting.rows[0]?.n ?? 0) >= WAITING_LIMIT) return null;
    const id = randomUUID();
    await client.query(
      `INSERT INTO story_suggestions (id, user_id, subject, reason, link, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, userId, given.subject, given.reason, given.link, now],
    );
    return id;
  });
}

export type Answered = 'done' | 'missing' | 'answered' | 'drafted';

/** The reader takes back a suggestion that still waits. A draft already made from it stays the admin's. */
export async function takeBackSuggestion(pool: Pool, userId: string, id: string): Promise<Answered> {
  const gone = await pool.query(`DELETE FROM story_suggestions WHERE id = $1 AND user_id = $2 AND state = 'waiting'`, [id, userId]);
  if (gone.rowCount === 1) return 'done';
  const own = await pool.query('SELECT 1 FROM story_suggestions WHERE id = $1 AND user_id = $2', [id, userId]);
  return own.rowCount === 1 ? 'answered' : 'missing';
}

type StateRow = { state: SuggestionState; drafted: boolean };

async function lockedState(client: PoolClient, id: string): Promise<StateRow | undefined> {
  const found = await client.query<{ state: SuggestionState; story_id: string | null }>(
    'SELECT state, story_id FROM story_suggestions WHERE id = $1 FOR UPDATE',
    [id],
  );
  const row = found.rows[0];
  if (row === undefined) return undefined;
  // A statement of its own: one that waited for the lock would not see a draft made meanwhile.
  const draft = await client.query('SELECT 1 FROM stories WHERE id = $1 AND draft AND removed_at IS NULL', [row.story_id]);
  return { state: row.state, drafted: draft.rowCount === 1 };
}

export async function declineSuggestion(pool: Pool, id: string, note: string | null, now: Date): Promise<Answered> {
  return inTransaction(pool, async (client) => {
    const found = await lockedState(client, id);
    if (found === undefined) return 'missing';
    if (found.state !== 'waiting') return 'answered';
    if (found.drafted) return 'drafted';
    await client.query(
      `UPDATE story_suggestions SET state = 'declined', answered_at = $2, note = $3, story_id = NULL WHERE id = $1`,
      [id, now, note],
    );
    return 'done';
  });
}

/** Why a story can't be made from a suggestion, or null. Locks it when it can. */
export async function suggestionRefusal(client: PoolClient, id: string): Promise<string | null> {
  const found = await lockedState(client, id);
  if (found === undefined) return 'the suggestion was taken back';
  if (found.state !== 'waiting') return 'the suggestion was already answered';
  if (found.drafted) return 'a draft was already made from this suggestion';
  return null;
}

export async function linkSuggestion(client: PoolClient, id: string, storyId: string): Promise<void> {
  await client.query('UPDATE story_suggestions SET story_id = $2 WHERE id = $1', [id, storyId]);
}

/** The draft made from a suggestion is published: its reader sees Added. */
export async function markSuggestionAdded(client: PoolClient, storyId: string, now: Date): Promise<void> {
  await client.query(
    `UPDATE story_suggestions SET state = 'added', answered_at = $2 WHERE story_id = $1 AND state = 'waiting'`,
    [storyId, now],
  );
}
