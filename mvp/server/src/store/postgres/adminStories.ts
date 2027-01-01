import type { Pool } from 'pg';
import { checkPrivateStoryRules } from './dashboardStore.js';
import { DashboardStoreError, inTransaction, STORY_LOCK_ORDER } from './storeSupport.js';
import { storyRole, storyStatus, type StoryRole, type StoryStatus } from './vocabulary.js';

/**
 * The admin's view of every story, and the admin's visibility change (NEWS-452;
 * docs/decisions/2026-12-18-admin-stories-routes.md). Close, check now, skip and
 * reassign are the checks CLI's store functions (dueChecks.ts); remove is
 * operatorRemoveStory (softRemove.ts).
 */

export type AdminStory = {
  id: string;
  title: string;
  role: StoryRole;
  hubId: string | null;
  status: StoryStatus;
  /** Private when the story has an owner. */
  visibility: 'shared' | 'private';
  /** Made on the site and not published yet (NEWS-522); private to the admin until then. */
  draft: boolean;
  owner: { id: string; displayName: string } | null;
  /** When the admin last set who can see it; null when the admin never has. */
  visibilitySetAt: string | null;
  /** The story the landing page features (NEWS-486); at most one is. */
  featured: boolean;
  /** The agent the story belongs to (its creator), when an agent created it. */
  agent: { id: string; name: string } | null;
  /**
   * A reader wrote it in the site. Its visibility cannot change and it cannot be
   * reassigned; remove, close, check now and skip work on it as on any story.
   */
  readerWritten: boolean;
  /** Branches that are not removed. */
  branches: number;
  /** Entries that are not removed. */
  entries: number;
  /** Accounts that follow it. */
  followers: number;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  removed: {
    at: string;
    reason: string;
    by: { agent: string; name: string } | { user: string; displayName: string } | null;
  } | null;
};

export type AdminStoryCounts = { public: number; draft: number; private: number; closed: number; removed: number };

type AdminRow = {
  id: string;
  title: string;
  role: string;
  hub_id: string | null;
  status: string;
  owner_user_id: string | null;
  owner_name: string | null;
  visibility_set_at: Date | null;
  featured: boolean;
  draft: boolean;
  created_by_agent_id: string | null;
  agent_name: string | null;
  created_by_user_id: string | null;
  last_checked_at: Date | null;
  next_check_at: Date | null;
  removed_at: Date | null;
  removed_reason: string | null;
  removed_by_agent_id: string | null;
  removed_agent_name: string | null;
  removed_by_user_id: string | null;
  removed_user_name: string | null;
  branches: number;
  entries: number;
  followers: number;
};

const ADMIN_STORY_SQL = `
  SELECT s.id, s.title, s.role, s.hub_id, s.status, s.owner_user_id, o.display_name AS owner_name,
         s.visibility_set_at, (s.featured_at IS NOT NULL) AS featured, s.draft, s.created_by_agent_id, a.name AS agent_name, s.created_by_user_id,
         s.last_checked_at, s.next_check_at, s.removed_at, s.removed_reason,
         s.removed_by_agent_id, ra.name AS removed_agent_name,
         s.removed_by_user_id, ru.display_name AS removed_user_name,
         (SELECT count(*)::int FROM stories b WHERE b.hub_id = s.id AND b.removed_at IS NULL) AS branches,
         (SELECT count(*)::int FROM story_entries e WHERE e.story_id = s.id AND e.removed_at IS NULL) AS entries,
         (SELECT count(*)::int FROM user_follows f WHERE f.story_id = s.id AND f.state = 'follow') AS followers
  FROM stories s
  LEFT JOIN users o ON o.id = s.owner_user_id
  LEFT JOIN agents a ON a.id = s.created_by_agent_id
  LEFT JOIN agents ra ON ra.id = s.removed_by_agent_id
  LEFT JOIN users ru ON ru.id = s.removed_by_user_id`;

const iso = (at: Date | null): string | null => (at === null ? null : at.toISOString());

function adminStory(row: AdminRow): AdminStory {
  let removed: AdminStory['removed'] = null;
  if (row.removed_at !== null) {
    removed = {
      at: row.removed_at.toISOString(),
      reason: row.removed_reason ?? '',
      by:
        row.removed_by_agent_id !== null
          ? { agent: row.removed_by_agent_id, name: row.removed_agent_name ?? row.removed_by_agent_id }
          : row.removed_by_user_id !== null
            ? { user: row.removed_by_user_id, displayName: row.removed_user_name ?? row.removed_by_user_id }
            : null,
    };
  }
  return {
    id: row.id,
    title: row.title,
    role: storyRole(row.role),
    hubId: row.hub_id,
    status: storyStatus(row.status),
    visibility: row.owner_user_id === null ? 'shared' : 'private',
    draft: row.draft,
    owner:
      row.owner_user_id === null ? null : { id: row.owner_user_id, displayName: row.owner_name ?? row.owner_user_id },
    visibilitySetAt: iso(row.visibility_set_at),
    featured: row.featured,
    agent:
      row.created_by_agent_id === null
        ? null
        : { id: row.created_by_agent_id, name: row.agent_name ?? row.created_by_agent_id },
    readerWritten: row.created_by_user_id !== null,
    branches: row.branches,
    entries: row.entries,
    followers: row.followers,
    lastCheckedAt: iso(row.last_checked_at),
    nextCheckAt: iso(row.next_check_at),
    removed,
  };
}

/**
 * Every story, removed ones included, by id. Counts: public and private are
 * the stories not removed, by whether they have an owner, drafts aside; draft is
 * the drafts not removed; closed is the closed
 * stories not removed; removed is every removed story.
 */
export async function listAdminStories(pool: Pool): Promise<{ stories: AdminStory[]; counts: AdminStoryCounts }> {
  const result = await pool.query<AdminRow>(`${ADMIN_STORY_SQL} ORDER BY s.id COLLATE "C"`);
  const stories = result.rows.map(adminStory);
  const counts: AdminStoryCounts = { public: 0, draft: 0, private: 0, closed: 0, removed: 0 };
  for (const story of stories) {
    if (story.removed !== null) {
      counts.removed += 1;
      continue;
    }
    if (story.draft) {
      counts.draft += 1;
      continue;
    }
    if (story.visibility === 'shared') counts.public += 1;
    else counts.private += 1;
    if (story.status === 'closed') counts.closed += 1;
  }
  return { stories, counts };
}

/** One story as the list shows it, or null when there is none. */
export async function readAdminStory(pool: Pool, id: string): Promise<AdminStory | null> {
  const result = await pool.query<AdminRow>(`${ADMIN_STORY_SQL} WHERE s.id = $1`, [id]);
  const row = result.rows[0];
  return row === undefined ? null : adminStory(row);
}

export type VisibilityOutcome =
  | { result: 'set' | 'missing' | 'removed' | 'reader-written' | 'unknown-account' }
  | { result: 'not-allowed'; error: string };

/**
 * The admin sets who can see a story (NEWS-452): private to an existing account
 * (a disabled one too, as at ingest), or shared (`ownerUserId` null). Records
 * the time in `visibility_set_at`, so an agent's re-post keeps the admin's owner
 * from then on. Who created or last wrote the story is left as it was.
 *
 * Refused, with nothing changed: an unknown or removed story; a story a reader
 * wrote in the site (`created_by_user_id` set), unless it stays private to that
 * reader, so the admin cannot publish a reader's own writing or hand it to
 * another account; an unknown account; and the private-story rules (no private
 * branch, no branch under a private hub, a hub with branches cannot be private).
 *
 * Making a story private clears its featured mark (NEWS-493).
 */
export async function setStoryVisibility(
  pool: Pool,
  id: string,
  ownerUserId: string | null,
  now?: Date,
): Promise<VisibilityOutcome> {
  return inTransaction(pool, async (client) => {
    const found = await client.query<{
      role: string;
      hub_id: string | null;
      created_by_user_id: string | null;
      removed: boolean;
    }>(
      `SELECT role, hub_id, created_by_user_id, removed_at IS NOT NULL AS removed
       FROM stories WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const story = found.rows[0];
    if (story === undefined) return { result: 'missing' };
    if (story.removed) return { result: 'removed' };
    if (story.created_by_user_id !== null && ownerUserId !== story.created_by_user_id) {
      return { result: 'reader-written' };
    }
    if (ownerUserId !== null) {
      const account = await client.query('SELECT 1 FROM users WHERE id = $1', [ownerUserId]);
      if ((account.rowCount ?? 0) === 0) return { result: 'unknown-account' };
      const role = storyRole(story.role);
      if (role === 'branch') return { result: 'not-allowed', error: 'a branch cannot be private yet' };
      try {
        await checkPrivateStoryRules(client, { id, role, hubId: story.hub_id, ownerUserId });
      } catch (error) {
        if (error instanceof DashboardStoreError) return { result: 'not-allowed', error: error.message };
        throw error;
      }
    }
    // NEWS-493: a story made private loses its featured mark in the same write, so
    // sharing it again later does not put it back on the landing page.
    await client.query(
      `UPDATE stories SET owner_user_id = $2, visibility_set_at = $3,
              featured_at = CASE WHEN $2::text IS NULL THEN featured_at ELSE NULL END
        WHERE id = $1`,
      [id, ownerUserId, now ?? new Date()],
    );
    return { result: 'set' };
  });
}

/** Any fixed number: it only has to be the same for every caller that sets the featured story. */
const FEATURE_LOCK_KEY = 486_486;

export type FeatureOutcome = { result: 'set' | 'missing' | 'removed' | 'private' };

/**
 * The admin features a story on the landing page (NEWS-486). At most one story
 * is featured: setting it on one clears it from any other, in one transaction.
 * Refused, with nothing changed: an unknown story, a removed one, or a private
 * one (the landing page is read signed out). Featuring the featured story again
 * keeps it featured.
 */
export async function featureStory(pool: Pool, id: string, now?: Date): Promise<FeatureOutcome> {
  return inTransaction(pool, async (client) => {
    // One setter at a time, so two at once cannot both pass the clear and trip the unique index.
    await client.query('SELECT pg_advisory_xact_lock($1)', [FEATURE_LOCK_KEY]);
    // Lock this story and the featured one in the shared order, before any update
    // (NEWS-529). Read after the advisory lock: no other story can become featured.
    const rows = await client.query<{ id: string }>(
      `SELECT id FROM stories WHERE id = $1 OR featured_at IS NOT NULL ORDER BY ${STORY_LOCK_ORDER}`,
      [id],
    );
    let story: { owner_user_id: string | null; removed: boolean } | undefined;
    for (const row of rows.rows) {
      if (row.id !== id) {
        // Clearing the mark keeps the key, so a new link or entry on that story need not wait.
        await client.query('SELECT 1 FROM stories WHERE id = $1 FOR NO KEY UPDATE', [row.id]);
        continue;
      }
      const found = await client.query<{ owner_user_id: string | null; removed: boolean }>(
        'SELECT owner_user_id, removed_at IS NOT NULL AS removed FROM stories WHERE id = $1 FOR UPDATE',
        [id],
      );
      story = found.rows[0];
    }
    if (story === undefined) return { result: 'missing' };
    if (story.removed) return { result: 'removed' };
    if (story.owner_user_id !== null) return { result: 'private' };
    await client.query('UPDATE stories SET featured_at = NULL WHERE featured_at IS NOT NULL AND id <> $1', [id]);
    await client.query('UPDATE stories SET featured_at = COALESCE(featured_at, $2) WHERE id = $1', [id, now ?? new Date()]);
    return { result: 'set' };
  });
}

/**
 * Clears the featured mark from this story, if it has it (NEWS-486). Works on a
 * removed or private story too, so a stale mark can always be taken off.
 */
export async function unfeatureStory(pool: Pool, id: string): Promise<{ result: 'cleared' | 'missing' }> {
  const result = await pool.query('UPDATE stories SET featured_at = NULL WHERE id = $1', [id]);
  return { result: (result.rowCount ?? 0) === 0 ? 'missing' : 'cleared' };
}
