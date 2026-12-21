import type { Pool } from 'pg';
import { mayAddressStory } from '../../dashboard/storyAccess.js';
import { readBreakingForStory, type BreakingItemRow } from './breakingRead.js';
import { readCfpForStory, type CfpStoryItem } from './cfpStoryRead.js';
import type { DashboardViewer } from './dashboardRead.js';
import type { StoryRecord } from './dashboardStore.js';
import { removalNote } from './softRemove.js';
import { storyStatus, type StoryStatus } from './vocabulary.js';

/**
 * What the site works out about a story from what is already stored (NEWS-455):
 * a hub's branches with their NOW lines, the Breaking and CFP items about the story, and
 * the other stories that share one of its tags. Read only. The story page's rail
 * carries these beside seats, dates, sources and related.
 *
 * Every list follows the rules the dashboard uses. A story whose owner is another
 * user is absent unless the viewer is admin. A removed story is absent unless the
 * viewer is admin, who sees it with a removal note. A story this reader hid is absent.
 * Breaking applies the dashboard's own SQL, so it cannot drift from it.
 */

export type StoryBranch = {
  id: string;
  title: string;
  status: StoryStatus;
  nowSummary: string | null;
  nowUpdatedAt: string | null;
  /** Set only when the branch is removed (admin only). Live branches omit it. */
  removed?: { text: string };
};

export type StoryAlsoIn = {
  tag: { slug: string; name: string };
  stories: { id: string; title: string; removed?: { text: string } }[];
};

export type StoryAssociations = {
  /** A hub's branches, in id order. Empty for a branch. */
  branches: StoryBranch[];
  /** Breaking items whose `storyId` is this story. */
  breaking: BreakingItemRow[];
  /** CFP items whose `storyId` is this story, newest first (NEWS-442). A hub does not roll up its branches. */
  cfp: CfpStoryItem[];
  /** One entry per tag of this story that another visible story also has, by slug. Each lists at most `ALSO_IN_STORIES_PER_TAG` stories, in id order. */
  alsoIn: StoryAlsoIn[];
};

type StoryRow = {
  id: string;
  title: string;
  status: string;
  now_summary: string | null;
  now_updated_at: Date | string | null;
  owner_user_id: string | null;
  removed_at: Date | string | null;
  removed_reason: string | null;
};

function hasAccount(viewer: DashboardViewer): viewer is DashboardViewer & { userId: string } {
  return typeof viewer.userId === 'string' && viewer.userId.trim() !== '';
}

function instant(value: Date | string | null): string | null {
  if (value === null) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** The ids among `ids` this viewer has hidden (the same per-user rule as Breaking and related). */
async function hiddenIds(pool: Pool, viewer: DashboardViewer, ids: string[]): Promise<Set<string>> {
  const hidden = new Set<string>();
  if (!hasAccount(viewer) || ids.length === 0) return hidden;
  const result = await pool.query<{ story_id: string }>(
    `SELECT story_id FROM user_follows
     WHERE user_id = $1 AND state = 'hide' AND topic_id IS NULL AND story_id = ANY($2::text[])`,
    [viewer.userId, ids],
  );
  for (const row of result.rows) hidden.add(row.story_id);
  return hidden;
}

function mayShow(row: StoryRow, viewer: DashboardViewer): boolean {
  return mayAddressStory(row.owner_user_id, viewer) && (viewer.admin || row.removed_at === null);
}

async function listBranches(pool: Pool, hubId: string, viewer: DashboardViewer): Promise<StoryBranch[]> {
  const result = await pool.query<StoryRow>(
    `SELECT id, title, status, now_summary, now_updated_at, owner_user_id, removed_at, removed_reason
     FROM stories WHERE hub_id = $1 AND role = 'branch' ORDER BY id`,
    [hubId],
  );
  const visible = result.rows.filter((row) => mayShow(row, viewer));
  const hidden = await hiddenIds(pool, viewer, visible.map((row) => row.id));
  return visible
    .filter((row) => !hidden.has(row.id))
    .map((row) => {
      const branch: StoryBranch = {
        id: row.id,
        title: row.title,
        status: storyStatus(row.status),
        nowSummary: row.now_summary,
        nowUpdatedAt: instant(row.now_updated_at),
      };
      const removed = removalNote(row.removed_at, row.removed_reason);
      if (removed !== undefined) branch.removed = removed;
      return branch;
    });
}

/** Most stories listed under one shared tag. Applied after the visibility and hide filters (NEWS-484). */
export const ALSO_IN_STORIES_PER_TAG = 5;

type AlsoInRow = StoryRow & { slug: string; tag_name: string };

async function listAlsoIn(pool: Pool, storyId: string, viewer: DashboardViewer): Promise<StoryAlsoIn[]> {
  const result = await pool.query<AlsoInRow>(
    `SELECT s.id, s.title, s.status, s.now_summary, s.now_updated_at, s.owner_user_id,
            s.removed_at, s.removed_reason, mine.slug, mine.name AS tag_name
     FROM story_tags mine
     JOIN story_tags other ON other.slug = mine.slug AND other.story_id <> mine.story_id
     JOIN stories s ON s.id = other.story_id
     WHERE mine.story_id = $1
     ORDER BY mine.slug, s.id COLLATE "C"`,
    [storyId],
  );
  const visible = result.rows.filter((row) => mayShow(row, viewer));
  const hidden = await hiddenIds(pool, viewer, [...new Set(visible.map((row) => row.id))]);
  const bySlug = new Map<string, StoryAlsoIn>();
  for (const row of visible) {
    if (hidden.has(row.id)) continue;
    const group = bySlug.get(row.slug) ?? { tag: { slug: row.slug, name: row.tag_name }, stories: [] };
    if (group.stories.length >= ALSO_IN_STORIES_PER_TAG) continue;
    const entry: StoryAlsoIn['stories'][number] = { id: row.id, title: row.title };
    const removed = removalNote(row.removed_at, row.removed_reason);
    if (removed !== undefined) entry.removed = removed;
    group.stories.push(entry);
    bySlug.set(row.slug, group);
  }
  return [...bySlug.values()];
}

export async function readStoryAssociations(
  pool: Pool,
  story: StoryRecord,
  viewer: DashboardViewer,
  now: Date = new Date(),
): Promise<StoryAssociations> {
  return {
    branches: story.role === 'hub' ? await listBranches(pool, story.id, viewer) : [],
    breaking: await readBreakingForStory(pool, viewer, story.id, now),
    cfp: await readCfpForStory(pool, viewer, story.id),
    alsoIn: await listAlsoIn(pool, story.id, viewer),
  };
}
