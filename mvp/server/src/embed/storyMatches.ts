import type { Pool } from 'pg';
import { ITEM_KINDS, type KindSpecs, matchableKinds, unnamedItemsSql } from './itemKinds.js';
import { EMBED_MODEL, vectorSchema } from './vectorStore.js';

/**
 * Links an item to the story it is about when whoever posted it named none (NEWS-534;
 * docs/decisions/2026-12-27-matching-and-search-by-meaning.md). A shared, open story matches when
 * one of its entries is dated within 3 days of the item and is close enough in meaning; the closest
 * entry wins. The rule is written once, for every kind with a `matchWithin` (itemKinds.ts).
 *
 * A link is a row in a table of its own, set up apart from schema.sql like the vectors. It names
 * the entry that matched, and the story is that entry's. The item itself never changes.
 */

/** How far apart in time an item and an entry may be, and how long an item is looked at again. */
export const MATCH_DAYS = 3;

const NO_LINKS = '(SELECT NULL::text AS kind, NULL::text AS item_id, NULL::text AS story_id WHERE false)';

/** A link holds while its entry is there and its story is shared. Anything else hides it, and the item is matched afresh. */
const LIVE_LINKS = `(SELECT l.kind, l.item_id, e.story_id
    FROM item_story_links l
    JOIN story_entries e ON e.id = l.entry_id AND e.removed_at IS NULL
    JOIN stories s ON s.id = e.story_id AND s.owner_user_id IS NULL AND s.removed_at IS NULL
   WHERE l.removed_at IS NULL)`;

async function hasTable(pool: Pool, name: 'item_story_links' | 'item_vectors'): Promise<boolean> {
  const found = await pool.query<{ found: boolean }>('SELECT to_regclass($1) IS NOT NULL AS found', [name]);
  return found.rows[0]?.found === true;
}

/**
 * SQL for the links of one kind to join as `(kind, item_id, story_id)`; no rows when the kind is
 * not switched on. A reader must still let a story the item names win: its link stops counting.
 */
export async function storyLinksSql(pool: Pool, kind: string, on: readonly string[]): Promise<string> {
  return on.includes(kind) && (await hasTable(pool, 'item_story_links')) ? LIVE_LINKS : NO_LINKS;
}

/** $1 the model, $2 now, $3 how many days back to look for items. */
function matchesSql(schema: string, names: readonly string[], kinds: KindSpecs, links: boolean): string {
  const unlinked = links
    ? `AND NOT EXISTS (SELECT 1 FROM item_story_links l
         WHERE l.kind = i.kind AND l.item_id = i.id AND l.removed_at IS NOT NULL)`
    : '';
  return `SELECT i.kind, i.id, i.at, i.title, near.*
    FROM (${unnamedItemsSql(names, kinds)}) i
    JOIN item_vectors v ON v.kind = i.kind AND v.item_id = i.id AND v.model = $1
    CROSS JOIN LATERAL (
      SELECT e.id AS entry_id, e.occurred_at AS entry_at, e.headline, s.id AS story_id, s.title AS story_title,
             ev.embedding OPERATOR(${schema}.<=>) v.embedding AS distance
        FROM story_entries e
        JOIN stories s ON s.id = e.story_id
        JOIN item_vectors ev ON ev.kind = 'entry' AND ev.item_id = e.id AND ev.model = $1
       WHERE e.removed_at IS NULL AND e.occurred_at <= $2::timestamptz
         AND e.occurred_at BETWEEN i.at - make_interval(hours => ${MATCH_DAYS * 24})
                               AND i.at + make_interval(hours => ${MATCH_DAYS * 24})
         AND s.owner_user_id IS NULL AND s.removed_at IS NULL AND s.status <> 'closed'
       ORDER BY distance, e.occurred_at DESC, e.id LIMIT 1) near
   WHERE i.at <= $2::timestamptz AND i.at >= $2::timestamptz - make_interval(hours => 24 * $3::int)
     AND near.distance <= i.match_within ${unlinked}`;
}

/**
 * Links what can be linked now, moves a link to an entry that is closer (one posted since, or whose
 * vector came late), and returns how many it wrote. A link that still holds never moves further away.
 * Null when there are no vectors to match with.
 */
export async function linkMatches(
  pool: Pool,
  on: readonly string[],
  now: Date,
  kinds: KindSpecs = ITEM_KINDS,
): Promise<number | null> {
  const schema = await vectorSchema(pool);
  if (schema === null || !(await hasTable(pool, 'item_vectors'))) return null;
  await pool.query(
    `CREATE TABLE IF NOT EXISTS item_story_links (
       kind text NOT NULL,
       item_id text NOT NULL,
       entry_id text NOT NULL,
       distance float8 NOT NULL,
       matched_at timestamptz NOT NULL DEFAULT now(),
       removed_at timestamptz,
       removed_by_user_id text,
       PRIMARY KEY (kind, item_id)
     )`,
  );
  const names = matchableKinds(kinds).filter((kind) => on.includes(kind));
  if (names.length === 0) return 0;
  const made = await pool.query(
    `INSERT INTO item_story_links (kind, item_id, entry_id, distance)
     SELECT m.kind, m.id, m.entry_id, m.distance FROM (${matchesSql(schema, names, kinds, true)}) m
     ON CONFLICT (kind, item_id) DO UPDATE
       SET entry_id = EXCLUDED.entry_id, distance = EXCLUDED.distance, matched_at = now()
       WHERE item_story_links.removed_at IS NULL
         AND (EXCLUDED.distance < item_story_links.distance
              OR NOT EXISTS (SELECT 1 FROM ${LIVE_LINKS} l
                   WHERE l.kind = item_story_links.kind AND l.item_id = item_story_links.item_id))`,
    [EMBED_MODEL, now, MATCH_DAYS],
  );
  return made.rowCount ?? 0;
}

export type FoundMatch = {
  kind: string;
  id: string;
  at: Date;
  title: string;
  entryId: string;
  entryAt: Date;
  headline: string | null;
  storyId: string;
  storyTitle: string;
  distance: number;
};

export type MatchPreview = {
  /** Per kind: the items looked at (dated in the days asked for, naming no story, with a vector). */
  checked: { kind: string; label: string; items: number }[];
  /** The links it would make, closest first, with any it has already made. */
  matches: FoundMatch[];
};

/**
 * The links matching would make, for every kind that can be matched, switched on or not. Reads
 * only. Null when there are no vectors. It names shared stories only, so it can leave the VPS.
 */
export async function previewMatches(
  pool: Pool,
  days: number,
  now: Date,
  kinds: KindSpecs = ITEM_KINDS,
): Promise<MatchPreview | null> {
  const schema = await vectorSchema(pool);
  if (schema === null || !(await hasTable(pool, 'item_vectors'))) return null;
  const names = matchableKinds(kinds);
  if (names.length === 0) return { checked: [], matches: [] };
  const counts = await pool.query<{ kind: string; items: number }>(
    `SELECT i.kind, count(*)::int AS items
       FROM (${unnamedItemsSql(names, kinds)}) i
       JOIN item_vectors v ON v.kind = i.kind AND v.item_id = i.id AND v.model = $1
      WHERE i.at <= $2::timestamptz AND i.at >= $2::timestamptz - make_interval(hours => 24 * $3::int)
      GROUP BY i.kind`,
    [EMBED_MODEL, now, days],
  );
  const links = await hasTable(pool, 'item_story_links');
  const found = await pool.query<FoundMatch>(
    `SELECT m.kind, m.id, m.at, m.title, m.entry_id AS "entryId", m.entry_at AS "entryAt", m.headline,
            m.story_id AS "storyId", m.story_title AS "storyTitle", m.distance
       FROM (${matchesSql(schema, names, kinds, links)}) m ORDER BY m.distance, m.kind, m.id`,
    [EMBED_MODEL, now, days],
  );
  return {
    checked: names.map((kind) => ({
      kind,
      label: kinds[kind]?.label ?? kind,
      items: counts.rows.find((row) => row.kind === kind)?.items ?? 0,
    })),
    matches: found.rows,
  };
}

/** The operator says a link is wrong. The item is then never linked again, to this story or another. */
export async function removeMatch(
  pool: Pool,
  kind: string,
  itemId: string,
  adminUserId: string,
): Promise<'removed' | 'unchanged' | 'missing'> {
  if (!(await hasTable(pool, 'item_story_links'))) return 'missing';
  const removed = await pool.query(
    `UPDATE item_story_links SET removed_at = now(), removed_by_user_id = $3
      WHERE kind = $1 AND item_id = $2 AND removed_at IS NULL`,
    [kind, itemId, adminUserId],
  );
  if ((removed.rowCount ?? 0) > 0) return 'removed';
  const found = await pool.query('SELECT 1 FROM item_story_links WHERE kind = $1 AND item_id = $2', [kind, itemId]);
  return found.rows.length > 0 ? 'unchanged' : 'missing';
}
