import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { findAgentByName } from './agentStore.js';
import { KEPT_FIELDS, SITE_STORY_AGENT, type KeptField } from './ingestStore.js';
import { linkSuggestion, markSuggestionAdded, suggestionRefusal } from './suggestionStore.js';
import { inTransaction } from './storeSupport.js';
import { storyRole, storyStatus, type StoryRole, type StoryStatus } from './vocabulary.js';

/**
 * The admin creates and edits stories on the site (NEWS-522;
 * docs/decisions/2026-12-31-create-and-edit-stories.md). Entries go through
 * putEntry and operatorRemoveEntry; panels stay with the checker.
 *
 * A draft is a hub owned by the admin with `draft` set, so every read that
 * hides a private story hides it. The agent that will check it is recorded as
 * its creator. Publishing clears the owner and, when it is part of a larger
 * story, makes it a branch of that hub.
 */

export type OpenStatus = Exclude<StoryStatus, 'closed'>;

/** What the admin can set. An edit holds only what it changes. */
export type StoryEdit = {
  title?: string;
  status?: OpenStatus;
  nowSummary?: string | null;
  categoryIds?: string[];
  cadence?: string | null;
  watchInstructions?: string | null;
};

export type EditableStory = {
  id: string;
  title: string;
  role: StoryRole;
  status: StoryStatus;
  nowSummary: string | null;
  categoryIds: string[];
  cadence: string | null;
  watchInstructions: string | null;
  /** The fields an agent's re-post leaves alone. */
  kept: KeptField[];
  draft: boolean;
  /** The larger story it is, or will be, part of. */
  hub: { id: string; title: string } | null;
  agentName: string | null;
  nextCheckAt: string | null;
  /** Who wrote each entry, by entry id. */
  writers: Record<string, string>;
};

export type Refusal = { result: 'missing' } | { result: 'refused'; error: string };

type EditRow = {
  role: string;
  title: string;
  status: string;
  now_summary: string | null;
  cadence: string | null;
  watch_instructions: string | null;
  next_check_at: Date | null;
  admin_kept: string[];
  draft: boolean;
  draft_hub_id: string | null;
  hub_id: string | null;
  owner_user_id: string | null;
  removed: boolean;
  claimed: boolean;
};

const EDIT_SQL = `SELECT role, title, status, now_summary, cadence, watch_instructions, next_check_at, admin_kept,
        draft, draft_hub_id, hub_id, owner_user_id, removed_at IS NOT NULL AS removed,
        (created_by_agent_id IS NOT NULL OR created_by_user_id IS NOT NULL) AS claimed
   FROM stories WHERE id = $1`;

/** Shared stories and drafts can be edited; not a removed story, nor one made private to an account. */
function refusalOf(row: EditRow | undefined): Refusal | null {
  if (row === undefined) return { result: 'missing' };
  if (row.removed) return { result: 'refused', error: 'the story was removed' };
  if (row.owner_user_id !== null && !row.draft) {
    return { result: 'refused', error: 'a private story cannot be edited here' };
  }
  // Written before agents (NEWS-263): it has no creator, so no one can be its writer yet.
  if (!row.claimed) return { result: 'refused', error: 'no agent has this story yet; claim it with npm run agents first' };
  return null;
}

const keptOf = (row: EditRow): KeptField[] => KEPT_FIELDS.filter((field) => row.admin_kept.includes(field));

/** Null when the admin may edit the story, or why not. */
export async function editRefusal(pool: Pool, id: string): Promise<Refusal | null> {
  return refusalOf((await pool.query<EditRow>(EDIT_SQL, [id])).rows[0]);
}

async function storedCategories(db: Pool | PoolClient, id: string): Promise<string[]> {
  const result = await db.query<{ category_id: string }>(
    'SELECT category_id FROM story_categories WHERE story_id = $1 ORDER BY category_id',
    [id],
  );
  return result.rows.map((row) => row.category_id);
}

async function setCategories(client: PoolClient, id: string, categoryIds: string[], adminUserId: string): Promise<void> {
  await client.query('DELETE FROM story_categories WHERE story_id = $1 AND NOT (category_id = ANY($2::text[]))', [
    id,
    categoryIds,
  ]);
  await client.query(
    `INSERT INTO story_categories (story_id, category_id, written_by_user_id)
     SELECT $1, unnest($2::text[]), $3 ON CONFLICT DO NOTHING`,
    [id, categoryIds, adminUserId],
  );
}

export async function readEditableStory(pool: Pool, id: string): Promise<{ result: 'found'; story: EditableStory } | Refusal> {
  const found = await pool.query<EditRow & { hub_title: string | null; agent_name: string | null }>(
    `SELECT s.*, h.title AS hub_title, a.name AS agent_name
       FROM (${EDIT_SQL}) s
       LEFT JOIN stories h ON h.id = COALESCE(s.hub_id, s.draft_hub_id)
       LEFT JOIN agents a ON a.id = (SELECT created_by_agent_id FROM stories WHERE id = $1)`,
    [id],
  );
  const row = found.rows[0];
  const refusal = refusalOf(row);
  if (refusal !== null || row === undefined) return refusal ?? { result: 'missing' };
  const hubId = row.hub_id ?? row.draft_hub_id;
  const writers = await pool.query<{ id: string; name: string }>(
    `SELECT e.id, COALESCE(a.name, u.display_name) AS name
       FROM story_entries e
       LEFT JOIN agents a ON a.id = e.written_by_agent_id
       LEFT JOIN users u ON u.id = e.written_by_user_id
      WHERE e.story_id = $1 AND COALESCE(a.name, u.display_name) IS NOT NULL`,
    [id],
  );
  return {
    result: 'found',
    story: {
      id,
      title: row.title,
      role: storyRole(row.role),
      status: storyStatus(row.status),
      nowSummary: row.now_summary,
      categoryIds: await storedCategories(pool, id),
      cadence: row.cadence,
      watchInstructions: row.watch_instructions,
      kept: keptOf(row),
      draft: row.draft,
      hub: hubId === null ? null : { id: hubId, title: row.hub_title ?? hubId },
      agentName: row.agent_name,
      nextCheckAt: row.next_check_at === null ? null : row.next_check_at.toISOString(),
      writers: Object.fromEntries(writers.rows.map((writer) => [writer.id, writer.name])),
    },
  };
}

/** Why a story can't be the larger story of a new one, or null. Locks it when it can. */
async function hubRefusal(client: PoolClient, hubId: string): Promise<string | null> {
  const found = await client.query<{ role: string; owner_user_id: string | null; removed: boolean }>(
    'SELECT role, owner_user_id, removed_at IS NOT NULL AS removed FROM stories WHERE id = $1 FOR SHARE',
    [hubId],
  );
  const hub = found.rows[0];
  if (hub === undefined) return 'the larger story does not exist';
  if (hub.removed) return 'the larger story was removed';
  if (hub.owner_user_id !== null) return 'the larger story is not shared';
  if (hub.role !== 'hub') return 'the larger story is itself part of another story';
  return null;
}

/** `suggestionId`: the reader's suggestion the story is made from, answered when it is published. */
export type NewDraft = Required<StoryEdit> & { hubId: string | null; suggestionId?: string | null };

/** A new draft. Every field that can be kept is the admin's from the start. */
export async function createDraft(
  pool: Pool,
  adminUserId: string,
  draft: NewDraft,
  now: Date = new Date(),
): Promise<{ result: 'created'; id: string } | { result: 'refused'; error: string }> {
  const agent = await findAgentByName(pool, SITE_STORY_AGENT);
  if (agent === null || !agent.enabled) {
    return {
      result: 'refused',
      error: `the agent "${SITE_STORY_AGENT}", which checks the stories made here, is ${agent === null ? 'missing' : 'off'}`,
    };
  }
  const id = randomUUID();
  return inTransaction(pool, async (client) => {
    if (draft.hubId !== null) {
      const error = await hubRefusal(client, draft.hubId);
      if (error !== null) return { result: 'refused' as const, error };
    }
    const suggestionId = draft.suggestionId ?? null;
    if (suggestionId !== null) {
      const error = await suggestionRefusal(client, suggestionId);
      if (error !== null) return { result: 'refused' as const, error };
    }
    await client.query(
      `INSERT INTO stories (id, role, title, status, now_summary, now_updated_at, cadence, owner_user_id,
              visibility_set_at, created_by_agent_id, written_by_user_id, draft, draft_hub_id, admin_kept, watch_instructions)
       VALUES ($1, 'hub', $2, $3, $4, $5, $6, $7, $8, $9, $7, true, $10, $11, $12)`,
      [
        id,
        draft.title,
        draft.status,
        draft.nowSummary,
        draft.nowSummary === null ? null : now,
        draft.cadence,
        adminUserId,
        now,
        agent.id,
        draft.hubId,
        [...KEPT_FIELDS],
        draft.watchInstructions,
      ],
    );
    await setCategories(client, id, draft.categoryIds, adminUserId);
    if (suggestionId !== null) await linkSuggestion(client, suggestionId, id);
    return { result: 'created' as const, id };
  });
}

/**
 * The admin edits a shared story or a draft. Only the fields given are looked at, so a check that
 * ran while the page was open is not undone. A changed title, category list or schedule is kept
 * from then on. A new schedule starts after the next check; a story that had none is checked now.
 */
export async function editStory(
  pool: Pool,
  adminUserId: string,
  id: string,
  edit: StoryEdit,
  now: Date = new Date(),
): Promise<{ result: 'updated' | 'unchanged' } | Refusal> {
  return inTransaction(pool, async (client) => {
    const row = (await client.query<EditRow>(`${EDIT_SQL} FOR UPDATE`, [id])).rows[0];
    const refusal = refusalOf(row);
    if (refusal !== null || row === undefined) return refusal ?? { result: 'missing' };
    const closed = row.status === 'closed';
    if (closed && edit.status !== undefined) {
      return { result: 'refused', error: 'a closed story cannot be opened again here' };
    }
    if (closed && edit.nowSummary === null) return { result: 'refused', error: 'a closed story needs a summary' };

    const title = edit.title ?? row.title;
    const status = edit.status ?? row.status;
    const nowSummary = edit.nowSummary === undefined ? row.now_summary : edit.nowSummary;
    const cadence = edit.cadence === undefined ? row.cadence : edit.cadence;
    const watch = edit.watchInstructions === undefined ? row.watch_instructions : edit.watchInstructions;
    const before = await storedCategories(client, id);
    const categoryIds = edit.categoryIds ?? before;
    const categoriesChanged = [...categoryIds].sort().join('\n') !== [...before].sort().join('\n');

    const kept = new Set<KeptField>(keptOf(row));
    if (title !== row.title) kept.add('title');
    if (cadence !== row.cadence) kept.add('cadence');
    if (categoriesChanged) kept.add('categories');

    let nextCheckAt = row.next_check_at;
    if (cadence !== row.cadence && !row.draft && !closed) {
      nextCheckAt = cadence === null ? null : (row.next_check_at ?? now);
    }

    const shownChanged =
      categoriesChanged ||
      title !== row.title ||
      status !== row.status ||
      nowSummary !== row.now_summary ||
      cadence !== row.cadence;
    if (!shownChanged && watch === row.watch_instructions) return { result: 'unchanged' };

    if (categoriesChanged) await setCategories(client, id, categoryIds, adminUserId);
    await client.query(
      `UPDATE stories
          SET title = $2, status = $3, now_summary = $4, cadence = $5, watch_instructions = $6,
              next_check_at = $7, admin_kept = $8,
              now_updated_at = CASE WHEN $4::text IS NOT DISTINCT FROM now_summary THEN now_updated_at
                                    WHEN $4::text IS NULL THEN NULL ELSE $9::timestamptz END,
              written_by_agent_id = CASE WHEN $11 THEN NULL ELSE written_by_agent_id END,
              written_by_user_id = CASE WHEN $11 THEN $10 ELSE written_by_user_id END
        WHERE id = $1`,
      // A private note is not a rewrite of the story: its writer stays.
      [id, title, status, nowSummary, cadence, watch, nextCheckAt, [...kept], now, adminUserId, shownChanged],
    );
    return { result: 'updated' };
  });
}

/** Publishes a draft: everyone sees it, and its first check is due at once unless it has no schedule. */
export async function publishDraft(pool: Pool, id: string, now: Date = new Date()): Promise<{ result: 'published' } | Refusal> {
  return inTransaction(pool, async (client) => {
    const row = (await client.query<EditRow>(`${EDIT_SQL} FOR UPDATE`, [id])).rows[0];
    const refusal = refusalOf(row);
    if (refusal !== null || row === undefined) return refusal ?? { result: 'missing' };
    if (!row.draft) return { result: 'refused', error: 'the story is already published' };
    if (row.draft_hub_id !== null) {
      const error = await hubRefusal(client, row.draft_hub_id);
      if (error !== null) return { result: 'refused', error: `${error}; discard this draft and make a new one` };
    }
    await client.query(
      `UPDATE stories
          SET draft = false, owner_user_id = NULL, visibility_set_at = $2::timestamptz,
              role = CASE WHEN draft_hub_id IS NULL THEN 'hub' ELSE 'branch' END,
              hub_id = draft_hub_id, draft_hub_id = NULL,
              next_check_at = CASE WHEN cadence IS NULL THEN NULL ELSE $2::timestamptz END
        WHERE id = $1`,
      [id, now],
    );
    await markSuggestionAdded(client, id, now);
    return { result: 'published' };
  });
}
