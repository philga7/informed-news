import { loadTopicSeed } from '../../services/topicSeed.js';
import type { Queryable } from './dashboardStore.js';

/**
 * Story categories (NEWS-406; docs/INGEST.md, Categories). Ingest only refers
 * to categories that exist, and agents can't create them, so the site seeds a
 * fixed list and the operator adds the rest with `npm run categories`.
 */
export type CategoryRow = { id: string; name: string; sort: number };

/** The tag slug shape ingest uses (docs/INGEST.md): lowercase letters and digits joined by hyphens. */
export const CATEGORY_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A category name as stored: trimmed, inner whitespace collapsed to single spaces. */
export function normalizeCategoryName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/** First in the list: stories about the world at large, as the Brief's `world` id. */
export const WORLD_CATEGORY = { id: 'world', name: 'World' } as const;

/**
 * The seed: World, then every committed topic (config/topics-seed.json) with
 * the same id and name, in file order, so one name means one thing across the
 * site. `sort` follows that order from 0.
 */
export function storyCategorySeed(topics = loadTopicSeed()): CategoryRow[] {
  return [WORLD_CATEGORY, ...topics.map((topic) => ({ id: topic.id, name: topic.name }))].map(
    (row, sort) => ({ id: row.id, name: row.name, sort }),
  );
}

/**
 * Add each seed row that is missing. Never renames, re-sorts or deletes: a row
 * whose id is taken, or whose name is taken whatever its case, is skipped. Returns how many were added.
 * Safe to run on every start.
 */
export async function seedStoryCategories(
  db: Queryable,
  seed: CategoryRow[] = storyCategorySeed(),
): Promise<number> {
  if (seed.length === 0) return 0;
  const result = await db.query(
    `INSERT INTO categories (id, name, sort)
     SELECT u.id, u.name, u.sort FROM unnest($1::text[], $2::text[], $3::int[]) AS u (id, name, sort)
     WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE lower(c.name) = lower(u.name))
     ON CONFLICT DO NOTHING`,
    [seed.map((row) => row.id), seed.map((row) => row.name), seed.map((row) => row.sort)],
  );
  return result.rowCount ?? 0;
}

export async function listCategories(db: Queryable): Promise<CategoryRow[]> {
  const result = await db.query<CategoryRow>('SELECT id, name, sort FROM categories ORDER BY sort, id');
  return result.rows;
}

export type AddCategoryOutcome =
  | { result: 'added'; category: CategoryRow }
  | { result: 'id-taken' }
  | { result: 'name-taken' };

/**
 * Add one category, last (highest sort + 1) unless `sort` is given. A name is
 * taken whatever its case ("world" next to "World" is refused).
 */
export async function addCategory(
  db: Queryable,
  input: { id: string; name: string; sort?: number },
): Promise<AddCategoryOutcome> {
  const existing = await db.query<{ id: string }>(
    'SELECT id FROM categories WHERE id = $1 OR lower(name) = lower($2) ORDER BY (id = $1) DESC LIMIT 1',
    [input.id, input.name],
  );
  const clash = existing.rows[0];
  if (clash) return clash.id === input.id ? { result: 'id-taken' } : { result: 'name-taken' };
  const inserted = await db.query<CategoryRow>(
    `INSERT INTO categories (id, name, sort)
     SELECT $1, $2, COALESCE($3::int, (SELECT max(sort) + 1 FROM categories), 0)
     ON CONFLICT DO NOTHING
     RETURNING id, name, sort`,
    [input.id, input.name, input.sort ?? null],
  );
  const category = inserted.rows[0];
  if (category) return { result: 'added', category };
  const taken = await db.query('SELECT 1 FROM categories WHERE id = $1', [input.id]);
  return taken.rowCount ? { result: 'id-taken' } : { result: 'name-taken' };
}
