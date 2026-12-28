import type { Pool } from 'pg';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import { ITEM_KINDS, type KindSpecs, visibleItemsSql } from './itemKinds.js';
import type { QueryVector } from './queryVector.js';
import { EMBED_MODEL, vectorSchema } from './vectorStore.js';

/**
 * The Updates group of search (NEWS-533; docs/decisions/2026-12-27-matching-and-search-by-meaning.md):
 * items holding the words as typed, newest first, then the closest by meaning.
 */

/** Nonsense searches started at 0.328 on live, and real ones had a result by 0.275. */
export const MEANING_LIMIT = 0.3;

export type FoundItem = {
  kind: string;
  /** What the row calls the item, so the shell needs no list of kinds. */
  label: string;
  id: string;
  title: string;
  at: string;
  precision: string;
  /** Opens this story, at `entryId` when there is one; otherwise `url`. One of the two is always set. */
  storyId: string | null;
  entryId: string | null;
  url: string | null;
};

type Viewer = { admin: boolean; userId: string | null };
type Row = Omit<FoundItem, 'label' | 'at'> & { at: Date };

export type ItemSearch = (viewer: Viewer, query: string, limit: number, now: Date) => Promise<FoundItem[]>;

const COLUMNS = `i.kind, i.id, i.title, i.at, i.precision, i.story_id AS "storyId", i.entry_id AS "entryId", i.url`;

export function createItemSearch(pool: Pool, vectorOf: QueryVector | undefined, kinds: KindSpecs = ITEM_KINDS): ItemSearch {
  const visible = visibleItemsSql(kinds);
  /** pgvector's schema, once the vectors table is there too. */
  let schema: string | null = null;

  async function findSchema(): Promise<string | null> {
    if (schema !== null) return schema;
    const table = await pool.query<{ found: boolean }>("SELECT to_regclass('item_vectors') IS NOT NULL AS found");
    if (table.rows[0]?.found) schema = await vectorSchema(pool);
    return schema;
  }

  async function byWords(viewer: Viewer, query: string, limit: number, now: Date): Promise<Row[]> {
    const found = await pool.query<Row>(
      `SELECT ${COLUMNS} FROM (${visible}) i
        WHERE strpos(lower(concat_ws(E'\\n', i.title, i.text)), lower($4)) > 0
        ORDER BY i.at DESC, i.kind, i.id LIMIT $5`,
      [viewer.admin, viewer.userId, now, query, limit],
    );
    return found.rows;
  }

  async function byMeaning(viewer: Viewer, query: string, limit: number, now: Date): Promise<Row[]> {
    // One or two Latin letters are the start of a word, not a meaning.
    if (vectorOf === undefined || /^[\x20-\x7e]{1,2}$/.test(query)) return [];
    const at = await findSchema();
    const vector = at === null ? null : await vectorOf(query);
    if (vector === null) return [];
    const found = await pool.query<Row>(
      `SELECT * FROM (
         SELECT ${COLUMNS}, v.embedding OPERATOR(${at}.<=>) $5::${at}.vector AS distance
           FROM (${visible}) i JOIN item_vectors v ON v.kind = i.kind AND v.item_id = i.id AND v.model = $4) near
        WHERE distance <= $6 ORDER BY distance, at DESC, kind, id LIMIT $7`,
      [viewer.admin, viewer.userId, now, EMBED_MODEL, JSON.stringify(vector), MEANING_LIMIT, limit],
    );
    return found.rows;
  }

  return async (viewer, query, limit, now) => {
    const rows = await byWords(viewer, query, limit, now);
    if (rows.length < limit) {
      const seen = new Set(rows.map((row) => `${row.kind}:${row.id}`));
      try {
        // As many again as are already listed, since the closest may be the same items.
        const near = await byMeaning(viewer, query, limit + rows.length, now);
        rows.push(...near.filter((row) => !seen.has(`${row.kind}:${row.id}`)));
      } catch (error) {
        const name = error instanceof Error ? error.name : typeof error;
        console.error(`Search by meaning failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      }
    }
    return rows.slice(0, limit).map((row) => ({
      kind: row.kind,
      label: kinds[row.kind]?.label ?? '',
      id: row.id,
      title: row.title,
      at: row.at.toISOString(),
      precision: row.precision,
      storyId: row.storyId,
      entryId: row.entryId,
      url: row.url,
    }));
  };
}
