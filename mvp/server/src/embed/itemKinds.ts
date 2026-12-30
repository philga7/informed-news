/**
 * The one list of item kinds that get a vector and show up in search (NEWS-481, NEWS-533).
 *
 * To plug in a new kind of feed item, add its table here. The table needs `id`, `removed_at`
 * and `story_id` (null when the item is about no story). The embed worker then gives its items
 * vectors and search finds them, in the shell too: the server sends each result its label and
 * where it opens. Who may see an item is decided once, below, and never per kind.
 *
 * Every value is SQL over `i`, the item's row, and none of it comes from a request.
 */
export type KindSpec = {
  /** Shown on the search row. */
  label: string;
  table: string;
  at: string;
  /** How exact `at` is: an entry precision (vocabulary.ts). */
  precision: string;
  title: string;
  /** Searched and embedded with the title; blank when the title is all there is. */
  text: string;
  /** The page the item came from. */
  url: string;
  /** The story entry the item is, or points at. */
  entryId: string;
  /** A row opens the item's story, or its source when it has none; or always its source. */
  opens: 'story' | 'source';
  /**
   * The vector distance within which the site links an item that names no story to one (NEWS-534,
   * storyMatches.ts). Leave it out until links of this kind have been read by eye: without it the
   * kind is never matched.
   */
  matchWithin?: number;
  /** True for rows only the admin may see: they get no vector, no story link and no search result. */
  adminOnly?: string;
};

const KINDS = {
  entry: {
    label: 'Update',
    table: 'story_entries',
    at: 'i.occurred_at',
    precision: 'i.occurred_precision',
    title: 'i.headline',
    text: "concat_ws(E'\\n', i.body, array_to_string(i.changes, E'\\n'))",
    url: 'NULL::text',
    entryId: 'i.id',
    opens: 'story',
  },
  breaking: {
    label: 'Breaking',
    table: 'breaking_items',
    at: 'i.occurred_at',
    precision: "'time'",
    title: 'i.headline',
    text: "''",
    url: 'i.url',
    entryId: 'i.entry_id',
    opens: 'story',
    matchWithin: 0.2,
    adminOnly: 'i.admin_only',
  },
  cfp_item: {
    label: 'CFP',
    table: 'cfp_roundup_items',
    at: 'i.roundup_at',
    precision: "'time'",
    title: 'i.title',
    text: "''",
    url: 'i.url',
    entryId: 'NULL::text',
    opens: 'source',
    matchWithin: 0.2,
  },
} as const satisfies Record<string, KindSpec>;

export type ItemKind = keyof typeof KINDS;
export type KindSpecs = Readonly<Record<string, KindSpec>>;

export const ITEM_KINDS: KindSpecs = KINDS;
export const ITEM_KIND_NAMES = Object.keys(KINDS) as ItemKind[];

function union(kinds: KindSpecs, select: (kind: string, spec: KindSpec) => string): string {
  return Object.entries(kinds)
    .map(
      ([kind, spec]) => `SELECT '${kind}'::text AS kind, i.id, ${spec.at} AS at, ${spec.title} AS title, ${spec.text} AS text
         ${select(kind, spec)}
    FROM ${spec.table} i LEFT JOIN stories s ON s.id = i.story_id
   WHERE i.removed_at IS NULL AND s.removed_at IS NULL${spec.adminOnly === undefined ? '' : ` AND NOT ${spec.adminOnly}`}`,
    )
    .join('\n  UNION ALL\n  ');
}

/**
 * Every item that should have a vector. A removed item, one of a removed story, or one only the
 * admin may see (NEWS-552) should not.
 * Private stories' items should: the vectors stay in this database.
 */
export function storedItemsSql(kinds: KindSpecs = ITEM_KINDS): string {
  return union(kinds, () => '');
}

/** The kinds the site may link to a story. */
export function matchableKinds(kinds: KindSpecs = ITEM_KINDS): string[] {
  return Object.keys(kinds).filter((kind) => kinds[kind]?.matchWithin !== undefined);
}

/** Every unremoved item of these kinds whose poster named no story, with its kind's limit. */
export function unnamedItemsSql(names: readonly string[], kinds: KindSpecs = ITEM_KINDS): string {
  const chosen = Object.fromEntries(Object.entries(kinds).filter(([kind]) => names.includes(kind)));
  const items = union(chosen, (_kind, spec) => `, i.story_id, ${Number(spec.matchWithin)}::float8 AS match_within`);
  return `SELECT * FROM (${items}) item WHERE item.story_id IS NULL`;
}

/**
 * The items one reader may find, and where each opens. $1 admin, $2 the reader's user id or
 * null, $3 now. The rules are the dashboard's: a private story's items only for its owner and
 * the admin, a story the reader hid never, nothing dated ahead. Search never shows a removed
 * item, to the admin either. An item with nowhere to open is left out.
 */
export function visibleItemsSql(kinds: KindSpecs = ITEM_KINDS): string {
  const items = union(kinds, (_kind, spec) => {
    const story = spec.opens === 'story' ? 'i.story_id' : 'NULL::text';
    return `, ${spec.precision} AS precision, s.owner_user_id, i.story_id AS about,
         ${story} AS story_id, ${spec.entryId} AS entry_id, CASE WHEN ${story} IS NULL THEN ${spec.url} END AS url`;
  });
  return `SELECT * FROM (${items}) item
   WHERE ($1::boolean OR item.owner_user_id IS NULL OR item.owner_user_id = $2::text)
     AND item.at <= $3::timestamptz
     AND (item.story_id IS NOT NULL OR item.url ~* '^https?://')
     AND NOT EXISTS (
       SELECT 1 FROM user_follows f WHERE f.story_id = item.about AND f.user_id = $2::text AND f.state = 'hide')`;
}
