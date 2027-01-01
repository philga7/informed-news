import type { Pool, PoolClient } from 'pg';
import type { IngestKind } from './ingestStore.js';
import { DashboardStoreError, inTransaction } from './storeSupport.js';
import { writerParams, type Writer } from './writer.js';

/**
 * The caller can see the row and is not allowed to remove it (NEWS-265).
 * The route turns this into 403. A row the caller cannot see is `missing`, not this.
 */
export class RemoveForbiddenError extends Error {
  readonly reason = 'forbidden' as const;

  constructor(message: string) {
    super(message);
    this.name = 'RemoveForbiddenError';
  }
}

const STORY_FORBIDDEN = "only the story's creator can remove it";
const ITEM_FORBIDDEN = "only the item's first writer can remove it";

/** Same shape as the read-back: four digits, a dash, two, a dash, two. Not a calendar check. */
const DAY_ID = /^\d{4}-\d{2}-\d{2}$/;

const TARGET = {
  story: { table: 'stories', key: 'id' },
  entry: { table: 'story_entries', key: 'id' },
  breaking: { table: 'breaking_items', key: 'id' },
  cfp_item: { table: 'cfp_roundup_items', key: 'id' },
  cfp_day_note: { table: 'cfp_day_notes', key: 'day' },
  morning: { table: 'morning_items', key: 'id' },
  artifact: { table: 'artifacts', key: 'id' },
} as const;

type StoryVis = {
  owner_user_id: string | null;
  created_by_agent_id: string | null;
  created_by_user_id: string | null;
};

type OwnedRow = {
  written_by_agent_id: string | null;
  written_by_user_id: string | null;
  removed_at: Date | null;
};

/** `Removed on YYYY-MM-DD: <reason>`, with the calendar day in New York. */
export function removedOnText(at: Date, reason: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const pick = (type: 'year' | 'month' | 'day'): string => parts.find((part) => part.type === type)?.value ?? '';
  return `Removed on ${pick('year')}-${pick('month')}-${pick('day')}: ${reason}`;
}

export type RemovedDetail = { at: string; reason: string; text: string };

/**
 * Admin removal record. Undefined when the row is live. `at` is the ISO time
 * of `removed_at`, `reason` is the stored reason, and `text` is `removedOnText`.
 */
export function removedDetail(
  at: Date | string | null | undefined,
  reason: string | null,
): RemovedDetail | undefined {
  if (at === null || at === undefined) return undefined;
  if (reason === null) throw new DashboardStoreError('a removed row has no reason');
  const parsed = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(parsed.getTime())) throw new DashboardStoreError('a removed time is not a timestamp');
  return { at: parsed.toISOString(), reason, text: removedOnText(parsed, reason) };
}

/**
 * `{ text }` for a removed row. Undefined when the row is live, so the caller
 * omits the field and live deep-equals stay intact.
 */
export function removalNote(
  at: Date | string | null | undefined,
  reason: string | null,
): { text: string } | undefined {
  const detail = removedDetail(at, reason);
  return detail === undefined ? undefined : { text: detail.text };
}

function checkedReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed === '') throw new DashboardStoreError('reason is required');
  if (trimmed.length > 500) throw new DashboardStoreError('reason is longer than 500 characters');
  return trimmed;
}

function missingKind(kind: IngestKind): DashboardStoreError {
  return new DashboardStoreError(`no ${kind} with this id`, { reason: 'missing' });
}

/**
 * A private story is hidden from everyone except the agent, or user, that
 * created it. An agent reader matches `hiddenFrom` in readIngested: the
 * creating agent's id, and a user-created private story is hidden from agents.
 */
function storyHidden(story: StoryVis | null, writer: Writer): boolean {
  if (story === null || story.owner_user_id === null) return false;
  const [agentId, userId] = writerParams(writer);
  return agentId !== null ? story.created_by_agent_id !== agentId : story.created_by_user_id !== userId;
}

function sameParty(storedAgent: string | null, storedUser: string | null, writer: Writer): boolean {
  const [agentId, userId] = writerParams(writer);
  return agentId !== null ? storedAgent === agentId : storedUser === userId;
}

async function storyOf(client: PoolClient, storyId: string): Promise<StoryVis | null> {
  const result = await client.query<StoryVis>(
    `SELECT owner_user_id, created_by_agent_id, created_by_user_id FROM stories WHERE id = $1 FOR SHARE`,
    [storyId],
  );
  return result.rows[0] ?? null;
}

async function markRemoved(
  client: PoolClient,
  kind: IngestKind,
  id: string,
  at: Date,
  writer: Writer,
  reason: string,
): Promise<'removed' | 'unchanged'> {
  const { table, key } = TARGET[kind];
  const [agentId, userId] = writerParams(writer);
  // NEWS-493: a removed story loses its featured mark in the same write, so a
  // restore in SQL does not put it back on the landing page.
  const unfeature = kind === 'story' ? ', featured_at = NULL' : '';
  const result = await client.query(
    `UPDATE ${table}
        SET removed_at = $2, removed_by_agent_id = $3, removed_by_user_id = $4, removed_reason = $5${unfeature}
      WHERE ${key} = $1 AND removed_at IS NULL`,
    [id, at, agentId, userId, reason],
  );
  return (result.rowCount ?? 0) > 0 ? 'removed' : 'unchanged';
}

function finishOwned(
  row: OwnedRow,
  writer: Writer,
  forbidden: string,
): 'remove' | 'unchanged' {
  if (!sameParty(row.written_by_agent_id, row.written_by_user_id, writer)) {
    throw new RemoveForbiddenError(forbidden);
  }
  return row.removed_at === null ? 'remove' : 'unchanged';
}

async function decide(
  client: PoolClient,
  writer: Writer,
  kind: IngestKind,
  id: string,
): Promise<'remove' | 'unchanged'> {
  switch (kind) {
    case 'story': {
      const found = await client.query<StoryVis & { removed_at: Date | null }>(
        `SELECT owner_user_id, created_by_agent_id, created_by_user_id, removed_at
           FROM stories WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const row = found.rows[0];
      if (row === undefined || storyHidden(row, writer)) throw missingKind(kind);
      if (!sameParty(row.created_by_agent_id, row.created_by_user_id, writer)) {
        throw new RemoveForbiddenError(STORY_FORBIDDEN);
      }
      return row.removed_at === null ? 'remove' : 'unchanged';
    }
    case 'entry': {
      const peek = await client.query<{ story_id: string }>(`SELECT story_id FROM story_entries WHERE id = $1`, [id]);
      const storyId = peek.rows[0]?.story_id;
      if (storyId === undefined) throw missingKind(kind);
      const story = await storyOf(client, storyId);
      const found = await client.query<OwnedRow>(
        `SELECT e.written_by_agent_id, e.written_by_user_id, e.removed_at
           FROM story_entries e WHERE e.id = $1 FOR UPDATE`,
        [id],
      );
      const row = found.rows[0];
      if (row === undefined || storyHidden(story, writer)) throw missingKind(kind);
      return finishOwned(row, writer, ITEM_FORBIDDEN);
    }
    case 'breaking': {
      const peek = await client.query<{ story_id: string | null }>(
        `SELECT story_id FROM breaking_items WHERE id = $1`,
        [id],
      );
      const peeked = peek.rows[0];
      if (peeked === undefined) throw missingKind(kind);
      const story = peeked.story_id === null ? null : await storyOf(client, peeked.story_id);
      const found = await client.query<OwnedRow>(
        `SELECT written_by_agent_id, written_by_user_id, removed_at FROM breaking_items WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const row = found.rows[0];
      if (row === undefined) throw missingKind(kind);
      const ownItem = sameParty(row.written_by_agent_id, row.written_by_user_id, writer);
      if (peeked.story_id !== null && !ownItem && storyHidden(story, writer)) throw missingKind(kind);
      return finishOwned(row, writer, ITEM_FORBIDDEN);
    }
    case 'cfp_item': {
      const peek = await client.query<{ story_id: string | null }>(
        `SELECT story_id FROM cfp_roundup_items WHERE id = $1`,
        [id],
      );
      const peeked = peek.rows[0];
      if (peeked === undefined) throw missingKind(kind);
      const story = peeked.story_id === null ? null : await storyOf(client, peeked.story_id);
      const found = await client.query<OwnedRow>(
        `SELECT written_by_agent_id, written_by_user_id, removed_at FROM cfp_roundup_items WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const row = found.rows[0];
      if (row === undefined) throw missingKind(kind);
      const ownItem = sameParty(row.written_by_agent_id, row.written_by_user_id, writer);
      if (peeked.story_id !== null && !ownItem && storyHidden(story, writer)) throw missingKind(kind);
      return finishOwned(row, writer, ITEM_FORBIDDEN);
    }
    case 'artifact':
    case 'morning': {
      const { table } = TARGET[kind];
      const found = await client.query<OwnedRow>(
        `SELECT written_by_agent_id, written_by_user_id, removed_at FROM ${table} WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const row = found.rows[0];
      if (row === undefined) throw missingKind(kind);
      return finishOwned(row, writer, ITEM_FORBIDDEN);
    }
    case 'cfp_day_note': {
      if (!DAY_ID.test(id)) throw missingKind(kind);
      const found = await client.query<OwnedRow>(
        `SELECT written_by_agent_id, written_by_user_id, removed_at FROM cfp_day_notes WHERE day = $1 FOR UPDATE`,
        [id],
      );
      const row = found.rows[0];
      if (row === undefined) throw missingKind(kind);
      return finishOwned(row, writer, ITEM_FORBIDDEN);
    }
    default: {
      const unexpected: never = kind;
      throw new DashboardStoreError(`unexpected kind ${String(unexpected)}`);
    }
  }
}

/**
 * Mark one ingested row removed. `now` defaults to `new Date()` and is stored
 * in `removed_at` on the first remove. Removing again, with any reason, keeps
 * that first reason and timestamp. The caller must still be the owner.
 */
export async function softRemove(
  pool: Pool,
  writer: Writer,
  kind: IngestKind,
  id: string,
  reason: string,
  now?: Date,
): Promise<{ outcome: 'removed' | 'unchanged' }> {
  const trimmed = checkedReason(reason);
  if (kind === 'cfp_day_note' && !DAY_ID.test(id)) throw missingKind(kind);
  const at = now ?? new Date();
  return inTransaction(pool, async (client) => {
    const decision = await decide(client, writer, kind, id);
    if (decision === 'unchanged') return { outcome: 'unchanged' };
    const outcome = await markRemoved(client, kind, id, at, writer, trimmed);
    return { outcome };
  });
}

/**
 * The admin removes a story (NEWS-452): a soft remove like an agent's, on any
 * story, shared or private, whoever created it. The admin's account is
 * `removed_by_user_id`. Removing again keeps the first reason and time. There
 * is no restore here (SQL only, as hard delete).
 */
export async function operatorRemoveStory(
  pool: Pool,
  adminUserId: string,
  id: string,
  reason: string,
  now?: Date,
): Promise<{ outcome: 'removed' | 'unchanged' | 'missing' }> {
  const trimmed = checkedReason(reason);
  const at = now ?? new Date();
  return inTransaction(pool, async (client) => {
    const found = await client.query<{ removed: boolean }>(
      'SELECT removed_at IS NOT NULL AS removed FROM stories WHERE id = $1 FOR UPDATE',
      [id],
    );
    const row = found.rows[0];
    if (row === undefined) return { outcome: 'missing' as const };
    if (row.removed) return { outcome: 'unchanged' as const };
    return { outcome: await markRemoved(client, 'story', id, at, { userId: adminUserId }, trimmed) };
  });
}

/**
 * The admin removes an entry of a shared story, or of their own draft (NEWS-522): a soft remove
 * like the writer's, whoever wrote it, recorded with the admin's account. Removing again keeps
 * the first reason and time. The caller has checked that the admin may edit the story.
 */
export async function operatorRemoveEntry(
  pool: Pool,
  adminUserId: string,
  storyId: string,
  entryId: string,
  reason: string,
  now?: Date,
): Promise<{ outcome: 'removed' | 'unchanged' | 'missing' }> {
  const trimmed = checkedReason(reason);
  const at = now ?? new Date();
  return inTransaction(pool, async (client) => {
    await storyOf(client, storyId);
    const found = await client.query<{ removed: boolean }>(
      'SELECT removed_at IS NOT NULL AS removed FROM story_entries WHERE id = $1 AND story_id = $2 FOR UPDATE',
      [entryId, storyId],
    );
    const row = found.rows[0];
    if (row === undefined) return { outcome: 'missing' as const };
    if (row.removed) return { outcome: 'unchanged' as const };
    return { outcome: await markRemoved(client, 'entry', entryId, at, { userId: adminUserId }, trimmed) };
  });
}
