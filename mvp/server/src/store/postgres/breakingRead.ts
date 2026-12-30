import type { Pool } from 'pg';
import { storyLinksSql } from '../../embed/storyMatches.js';
import { removalNote } from './softRemove.js';
import { DashboardStoreError } from './storeSupport.js';
import { entryLabel, type EntryLabel } from './vocabulary.js';

/**
 * The Breaking block of the dashboard (NEWS-322): items of the last 24 hours,
 * newest first. A row about a private story is only for its owner and the
 * admin (same rule as the Developing list), and a story the reader has hidden
 * leaves its items out. A removed item, or an item whose story is removed, is
 * only for the admin, and so is an item marked admin only (NEWS-552). When both are removed, the text is the item's removal.
 * All of these apply before the limit.
 */

export const BREAKING_ITEM_LIMIT = 100;
export const BREAKING_WINDOW_HOURS = 24;

export type BreakingViewer = { userId: string | null; admin: boolean };

export type BreakingItemRow = {
  id: string;
  occurredAt: string;
  headline: string;
  label: EntryLabel;
  sourceName: string | null;
  via: string | null;
  url: string | null;
  storyId: string | null;
  entryId: string | null;
  /** True when the item's story has an owner. */
  private: boolean;
  /** Set only when the item or its story is removed. Live rows omit it. */
  removed?: { text: string };
  /** Set only on a story's own read, when the site matched the item to it (NEWS-534). `entryId` is then null. */
  matched?: true;
  /** Where `via` links to. Set only when the item has one (NEWS-552). */
  viaUrl?: string;
  /** Set only on an item no one but the admin sees (NEWS-552). */
  adminOnly?: true;
};

type BreakingSql = {
  id: string;
  occurred_at: Date | string;
  headline: string;
  label: string;
  source_name: string | null;
  via: string | null;
  via_url: string | null;
  admin_only: boolean;
  url: string | null;
  story_id: string | null;
  entry_id: string | null;
  owner_user_id: string | null;
  item_removed_at: Date | string | null;
  item_removed_reason: string | null;
  story_removed_at: Date | string | null;
  story_removed_reason: string | null;
  matched?: boolean;
};

const BREAKING_COLUMNS = `b.id, b.occurred_at, b.headline, b.label, b.source_name, b.via, b.via_url, b.admin_only, b.url,
  s.id AS story_id, b.entry_id, s.owner_user_id,
  b.removed_at AS item_removed_at, b.removed_reason AS item_removed_reason,
  s.removed_at AS story_removed_at, s.removed_reason AS story_removed_reason`;

const BREAKING_SELECT = `SELECT ${BREAKING_COLUMNS}
FROM breaking_items b
LEFT JOIN stories s ON s.id = b.story_id`;

/** Who may see a row: $1 admin, $2 viewer user id. Shared by the dashboard and the BLUF day (NEWS-367). */
const BREAKING_VISIBLE = `($1::boolean OR s.owner_user_id IS NULL OR s.owner_user_id = $2::text)
  AND ($1::boolean OR NOT b.admin_only)
  AND ($1::boolean OR (b.removed_at IS NULL AND s.removed_at IS NULL))
  AND NOT EXISTS (
    SELECT 1 FROM user_follows f
    WHERE f.story_id = s.id AND f.user_id = $2::text AND f.state = 'hide'
  )`;

const BREAKING_ORDER = `ORDER BY b.occurred_at DESC, b.id COLLATE "C" ASC
LIMIT ${BREAKING_ITEM_LIMIT}`;

const BREAKING_SQL = `${BREAKING_SELECT}
WHERE b.occurred_at >= $3::timestamptz - make_interval(hours => ${BREAKING_WINDOW_HOURS})
  AND b.occurred_at <= $3::timestamptz
  AND ${BREAKING_VISIBLE}
${BREAKING_ORDER}`;

/** One America/New_York calendar day ($4), never after now ($3), for BLUF's detail page (NEWS-367). */
const BREAKING_DAY_SQL = `${BREAKING_SELECT}
WHERE b.occurred_at >= ($4::date::timestamp AT TIME ZONE 'America/New_York')
  AND b.occurred_at < (($4::date + 1)::timestamp AT TIME ZONE 'America/New_York')
  AND b.occurred_at <= $3::timestamptz
  AND ${BREAKING_VISIBLE}
${BREAKING_ORDER}`;

/**
 * One story's items ($4), same window and visibility as the dashboard block (NEWS-455), and those
 * the site matched to it because they name no story (NEWS-534).
 */
const breakingStorySql = (links: string) => `SELECT ${BREAKING_COLUMNS}, b.story_id IS NULL AS matched
FROM breaking_items b
LEFT JOIN ${links} l ON l.kind = 'breaking' AND l.item_id = b.id
JOIN stories s ON s.id = coalesce(b.story_id, l.story_id)
WHERE b.occurred_at >= $3::timestamptz - make_interval(hours => ${BREAKING_WINDOW_HOURS})
  AND b.occurred_at <= $3::timestamptz
  AND s.id = $4::text
  AND ${BREAKING_VISIBLE}
${BREAKING_ORDER}`;

function isoTime(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new DashboardStoreError('a Breaking time is not a timestamp');
  }
  return parsed.toISOString();
}

/** `now` is injectable so tests do not depend on the clock. */
export async function readBreaking(
  pool: Pool,
  viewer: BreakingViewer,
  now: Date = new Date(),
): Promise<BreakingItemRow[]> {
  const result = await pool.query<BreakingSql>(BREAKING_SQL, [
    viewer.admin,
    viewer.userId,
    now.toISOString(),
  ]);
  return result.rows.map(rowFrom);
}

/**
 * The Breaking items of one ET calendar day (`YYYY-MM-DD`), newest first, under
 * the same rules as the dashboard block and never after `now` (NEWS-367).
 */
export async function readBreakingForDay(
  pool: Pool,
  viewer: BreakingViewer,
  day: string,
  now: Date = new Date(),
): Promise<BreakingItemRow[]> {
  const result = await pool.query<BreakingSql>(BREAKING_DAY_SQL, [viewer.admin, viewer.userId, now.toISOString(), day]);
  return result.rows.map(rowFrom);
}

/**
 * The Breaking items about one story (NEWS-455): the dashboard's window, order,
 * limit, and private, hidden and removed rules, narrowed to `storyId`.
 */
export async function readBreakingForStory(
  pool: Pool,
  viewer: BreakingViewer,
  storyId: string,
  now: Date = new Date(),
  /** The item kinds whose links show (NEWS-534). */
  matchKinds: readonly string[] = [],
): Promise<BreakingItemRow[]> {
  const links = await storyLinksSql(pool, 'breaking', matchKinds);
  const result = await pool.query<BreakingSql>(breakingStorySql(links), [
    viewer.admin,
    viewer.userId,
    now.toISOString(),
    storyId,
  ]);
  return result.rows.map(rowFrom);
}

function rowFrom(row: BreakingSql): BreakingItemRow {
  const item: BreakingItemRow = {
    id: row.id,
    occurredAt: isoTime(row.occurred_at),
    headline: row.headline,
    label: entryLabel(row.label),
    sourceName: row.source_name,
    via: row.via,
    url: row.url,
    storyId: row.story_id,
    entryId: row.entry_id,
    private: row.owner_user_id !== null,
  };
  const removed =
    row.item_removed_at !== null
      ? removalNote(row.item_removed_at, row.item_removed_reason)
      : removalNote(row.story_removed_at, row.story_removed_reason);
  if (removed !== undefined) item.removed = removed;
  if (row.matched === true) item.matched = true;
  if (row.via_url !== null) item.viaUrl = row.via_url;
  if (row.admin_only) item.adminOnly = true;
  return item;
}
