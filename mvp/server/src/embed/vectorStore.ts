import type { Pool } from 'pg';
import { EMBED_DIMS, SERVED_MODEL } from './embedClient.js';
import type { EmbedItem, ItemKind } from './embedText.js';

/**
 * Vectors of story entries, Breaking items and CFP items (NEWS-481), in one table set up
 * apart from schema.sql: without pgvector only the embed worker stays off, and the dashboard
 * still starts. A row holds an item's id, its model and its vector, never its text and never
 * whether its story is private or removed, so every read must join the item and its story and
 * check both.
 */

/** What made a vector: the model, the prompt (embedText.ts) and the length. Compare only equal ones. */
export const EMBED_MODEL = `${SERVED_MODEL}/document/${EMBED_DIMS}`;

export const ITEM_KINDS: readonly ItemKind[] = ['entry', 'breaking', 'cfp_item'];

/**
 * Every item that should have a vector. A removed item, or one of a removed story, should not.
 * Private stories' items should: the vectors stay in this database.
 */
const ITEMS_SQL = `
  SELECT 'entry' AS kind, e.id, e.occurred_at AS at, e.headline AS title,
         concat_ws(E'\\n', e.body, array_to_string(e.changes, E'\\n')) AS text
    FROM story_entries e JOIN stories s ON s.id = e.story_id
   WHERE e.removed_at IS NULL AND s.removed_at IS NULL
  UNION ALL
  SELECT 'breaking', b.id, b.occurred_at, b.headline, ''
    FROM breaking_items b LEFT JOIN stories s ON s.id = b.story_id
   WHERE b.removed_at IS NULL AND s.removed_at IS NULL
  UNION ALL
  SELECT 'cfp_item', c.id, c.roundup_at, c.title, ''
    FROM cfp_roundup_items c LEFT JOIN stories s ON s.id = c.story_id
   WHERE c.removed_at IS NULL AND s.removed_at IS NULL`;

/** The schema pgvector is installed in, quoted for SQL, or null when the extension is missing. */
async function vectorSchema(pool: Pool): Promise<string | null> {
  const found = await pool.query<{ schema: string }>(
    `SELECT quote_ident(n.nspname) AS schema
       FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'vector'`,
  );
  return found.rows[0]?.schema ?? null;
}

export type VectorStore = {
  /** Up to `limit` items with no vector from EMBED_MODEL, newest first, leaving out `skip` (itemKey). */
  waiting: (limit: number, skip: string[]) => Promise<EmbedItem[]>;
  /** Stores one vector per item, replacing one from an older model. */
  save: (items: EmbedItem[], vectors: number[][]) => Promise<void>;
};

export function itemKey(item: Pick<EmbedItem, 'kind' | 'id'>): string {
  return `${item.kind}:${item.id}`;
}

/** Makes the table if needed. Null when pgvector is missing: only a superuser can create it (RUNBOOK). */
export async function openVectorStore(pool: Pool): Promise<VectorStore | null> {
  const schema = await vectorSchema(pool);
  if (schema === null) return null;
  await pool.query(
    `CREATE TABLE IF NOT EXISTS item_vectors (
       kind text NOT NULL CHECK (kind IN ('entry', 'breaking', 'cfp_item')),
       item_id text NOT NULL,
       model text NOT NULL,
       embedding ${schema}.vector(${EMBED_DIMS}) NOT NULL,
       embedded_at timestamptz NOT NULL DEFAULT now(),
       PRIMARY KEY (kind, item_id)
     )`,
  );
  return {
    waiting: async (limit, skip) => {
      const found = await pool.query<EmbedItem>(
        `SELECT i.kind, i.id, i.title, i.text
           FROM (${ITEMS_SQL}) i
          WHERE NOT EXISTS (
                  SELECT 1 FROM item_vectors v WHERE v.kind = i.kind AND v.item_id = i.id AND v.model = $1)
            AND (i.kind || ':' || i.id) <> ALL ($2::text[])
          ORDER BY i.at DESC, i.kind, i.id
          LIMIT $3`,
        [EMBED_MODEL, skip, limit],
      );
      return found.rows;
    },
    save: async (items, vectors) => {
      if (items.length !== vectors.length) throw new Error('one vector per item is required');
      await pool.query(
        `INSERT INTO item_vectors (kind, item_id, model, embedding)
         SELECT kind, item_id, $4, embedding::${schema}.vector
           FROM unnest($1::text[], $2::text[], $3::text[]) AS made (kind, item_id, embedding)
         ON CONFLICT (kind, item_id) DO UPDATE
           SET model = EXCLUDED.model, embedding = EXCLUDED.embedding, embedded_at = now()`,
        [items.map((i) => i.kind), items.map((i) => i.id), vectors.map((v) => JSON.stringify(v)), EMBED_MODEL],
      );
    },
  };
}

export type VectorStatus = {
  /** False when pgvector is missing, so nothing can be stored. */
  pgvector: boolean;
  kinds: { kind: ItemKind; done: number; waiting: number }[];
  /** The waiting item with the oldest date of its own (not when it was posted). */
  oldest: { kind: ItemKind; id: string; at: string } | null;
};

/** Counts for `npm run vectors -- status`. Reads only: it does not make the table. */
export async function readVectorStatus(pool: Pool): Promise<VectorStatus> {
  const table = await pool.query<{ found: boolean }>("SELECT to_regclass('item_vectors') IS NOT NULL AS found");
  const hasVector = table.rows[0]?.found
    ? 'EXISTS (SELECT 1 FROM item_vectors v WHERE v.kind = i.kind AND v.item_id = i.id AND v.model = $1)'
    : '($1::text IS NULL)';
  const items = `WITH items AS (SELECT i.kind, i.id, i.at, ${hasVector} AS done FROM (${ITEMS_SQL}) i)`;
  const counts = await pool.query<{ kind: ItemKind; done: number; waiting: number }>(
    `${items} SELECT kind, count(*) FILTER (WHERE done)::int AS done, count(*) FILTER (WHERE NOT done)::int AS waiting
       FROM items GROUP BY kind`,
    [EMBED_MODEL],
  );
  const oldest = await pool.query<{ kind: ItemKind; id: string; at: Date }>(
    `${items} SELECT kind, id, at FROM items WHERE NOT done ORDER BY at, kind, id LIMIT 1`,
    [EMBED_MODEL],
  );
  const first = oldest.rows[0];
  return {
    pgvector: (await vectorSchema(pool)) !== null,
    kinds: ITEM_KINDS.map((kind) => counts.rows.find((row) => row.kind === kind) ?? { kind, done: 0, waiting: 0 }),
    oldest: first ? { kind: first.kind, id: first.id, at: first.at.toISOString() } : null,
  };
}
