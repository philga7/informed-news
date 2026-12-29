import type { Pool } from 'pg';
import { storyLinksSql } from '../../embed/storyMatches.js';
import { removalNote } from './softRemove.js';
import { DashboardStoreError } from './storeSupport.js';
import { cfpStatus, type CfpStatus } from './vocabulary.js';

/**
 * The CFP items about one story (NEWS-442), for the story page's rail. It
 * follows Breaking's rules (breakingRead.ts) with CFP's own item shape:
 *
 * - Only items whose `storyId` is this story, or, when an item names no story, that the site
 *   matched to it (NEWS-534). A hub does not roll up its branches.
 * - Newest first by `roundupAt`, up to CFP_STORY_ITEM_LIMIT, as on Home (inside
 *   one roundup `:2` comes before `:10`).
 * - A story whose owner is another user is absent unless the viewer is admin,
 *   and a story this reader hid shows none (the same rules as Breaking).
 * - A removed item is a stub `{ id, removed: { text } }` in its place, for
 *   every viewer, as on Home. An item of a removed story is only for the admin,
 *   as a stub carrying the story's removal text.
 */

export const CFP_STORY_ITEM_LIMIT = 100;

export type CfpStoryViewer = { userId: string | null; admin: boolean };

export type CfpStoryItemLive = {
  id: string;
  roundupAt: string;
  title: string;
  url: string | null;
  topic: string | null;
  sourceName: string | null;
  status: CfpStatus | null;
  storyId: string;
  /** Set only when the site matched the item to the story (NEWS-534). */
  matched?: true;
};

/** A removed item (or an item of a removed story, admin only): the id and the removal text. */
export type CfpStoryItemStub = { id: string; removed: { text: string } };

export type CfpStoryItem = CfpStoryItemLive | CfpStoryItemStub;

type CfpStorySql = {
  id: string;
  roundup_at: Date | string;
  title: string;
  url: string | null;
  topic: string | null;
  source_name: string | null;
  status: string | null;
  story_id: string;
  matched: boolean;
  item_removed_at: Date | string | null;
  item_removed_reason: string | null;
  story_removed_at: Date | string | null;
  story_removed_reason: string | null;
};

/** $1 admin, $2 viewer user id, $3 story id. */
const cfpStorySql = (links: string) => `SELECT c.id, c.roundup_at, c.title, c.url, c.topic, c.source_name, c.status, s.id AS story_id,
  c.story_id IS NULL AS matched,
  c.removed_at AS item_removed_at, c.removed_reason AS item_removed_reason,
  s.removed_at AS story_removed_at, s.removed_reason AS story_removed_reason
FROM cfp_roundup_items c
LEFT JOIN ${links} l ON l.kind = 'cfp_item' AND l.item_id = c.id
JOIN stories s ON s.id = coalesce(c.story_id, l.story_id)
WHERE s.id = $3::text
  AND ($1::boolean OR s.owner_user_id IS NULL OR s.owner_user_id = $2::text)
  AND ($1::boolean OR s.removed_at IS NULL)
  AND NOT EXISTS (
    SELECT 1 FROM user_follows f
    WHERE f.story_id = s.id AND f.user_id = $2::text AND f.state = 'hide'
  )
ORDER BY c.roundup_at DESC, length(c.id), c.id COLLATE "C" ASC
LIMIT ${CFP_STORY_ITEM_LIMIT}`;

function isoTime(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new DashboardStoreError('a CFP time is not a timestamp');
  return parsed.toISOString();
}

export async function readCfpForStory(
  pool: Pool,
  viewer: CfpStoryViewer,
  storyId: string,
  /** The item kinds whose links show (NEWS-534). */
  matchKinds: readonly string[] = [],
): Promise<CfpStoryItem[]> {
  const links = await storyLinksSql(pool, 'cfp_item', matchKinds);
  const result = await pool.query<CfpStorySql>(cfpStorySql(links), [viewer.admin, viewer.userId, storyId]);
  return result.rows.map((row): CfpStoryItem => {
    const removed =
      row.item_removed_at !== null
        ? removalNote(row.item_removed_at, row.item_removed_reason)
        : removalNote(row.story_removed_at, row.story_removed_reason);
    if (removed !== undefined) return { id: row.id, removed };
    return {
      id: row.id,
      roundupAt: isoTime(row.roundup_at),
      title: row.title,
      url: row.url,
      topic: row.topic,
      sourceName: row.source_name,
      status: row.status === null ? null : cfpStatus(row.status),
      storyId: row.story_id,
      ...(row.matched ? { matched: true as const } : {}),
    };
  });
}
