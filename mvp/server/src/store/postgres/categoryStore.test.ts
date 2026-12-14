import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { loadTopicSeed } from '../../services/topicSeed.js';
import { scratchSchemaPool } from '../../testing/dashboardTestDb.js';
import { ensureDashboardSchema } from './dashboardStore.js';
import { addCategory, listCategories, seedStoryCategories, storyCategorySeed } from './categoryStore.js';

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  return pool;
}

test('the seed is World, then every committed topic with its id and name, in file order', () => {
  const topics = loadTopicSeed();
  const seed = storyCategorySeed();
  assert.deepEqual(seed[0], { id: 'world', name: 'World', sort: 0 });
  assert.deepEqual(
    seed.slice(1),
    topics.map((topic, index) => ({ id: topic.id, name: topic.name, sort: index + 1 })),
  );
  assert.ok(seed.some((row) => row.id === 'iran'), 'the fixture category id is part of the seed');
});

test('seeding an empty table adds the whole list; a second run adds nothing and changes nothing', async (t) => {
  const pool = await scratch(t);
  const seed = storyCategorySeed();
  assert.equal(await seedStoryCategories(pool), seed.length);
  assert.deepEqual(await listCategories(pool), seed);

  assert.equal(await seedStoryCategories(pool), 0);
  assert.deepEqual(await listCategories(pool), seed);
});

test('seeding never renames, re-sorts or deletes, and skips a seed row whose name is already taken', async (t) => {
  const pool = await scratch(t);
  await pool.query(
    `INSERT INTO categories (id, name, sort) VALUES ('world', 'Earth', 50), ('iran-war', 'Iran', 60), ('courts', 'Courts', 70), ('israel-war', 'ISRAEL', 80)`,
  );
  const added = await seedStoryCategories(pool);
  assert.equal(added, storyCategorySeed().length - 3, 'world (id taken), iran and israel (name taken, any case) are skipped');
  assert.equal((await listCategories(pool)).some((row) => row.id === 'israel'), false);

  const rows = await listCategories(pool);
  assert.deepEqual(rows.find((row) => row.id === 'world'), { id: 'world', name: 'Earth', sort: 50 });
  assert.deepEqual(rows.find((row) => row.id === 'iran-war'), { id: 'iran-war', name: 'Iran', sort: 60 });
  assert.deepEqual(rows.find((row) => row.id === 'courts'), { id: 'courts', name: 'Courts', sort: 70 });
  assert.equal(rows.some((row) => row.id === 'iran'), false);
});

test('list orders by sort, then id', async (t) => {
  const pool = await scratch(t);
  await pool.query(`INSERT INTO categories (id, name, sort) VALUES ('b', 'B', 1), ('a', 'A', 1), ('c', 'C', 0)`);
  assert.deepEqual(
    (await listCategories(pool)).map((row) => row.id),
    ['c', 'a', 'b'],
  );
});

test('add puts a new category last unless a sort is given, and refuses a taken id or name', async (t) => {
  const pool = await scratch(t);
  await seedStoryCategories(pool);
  const last = storyCategorySeed().length - 1;

  assert.deepEqual(await addCategory(pool, { id: 'courts', name: 'Courts' }), {
    result: 'added',
    category: { id: 'courts', name: 'Courts', sort: last + 1 },
  });
  assert.deepEqual(await addCategory(pool, { id: 'economy', name: 'Economy', sort: 3 }), {
    result: 'added',
    category: { id: 'economy', name: 'Economy', sort: 3 },
  });
  assert.deepEqual(await addCategory(pool, { id: 'world', name: 'Planet' }), { result: 'id-taken' });
  assert.deepEqual(await addCategory(pool, { id: 'planet', name: 'World' }), { result: 'name-taken' });
  assert.deepEqual(await addCategory(pool, { id: 'planet', name: 'world' }), { result: 'name-taken' }, 'whatever its case');
  assert.deepEqual(await addCategory(pool, { id: 'world', name: 'Planet', sort: 9 }), { result: 'id-taken' });

  const empty = await scratch(t);
  assert.deepEqual(await addCategory(empty, { id: 'first', name: 'First' }), {
    result: 'added',
    category: { id: 'first', name: 'First', sort: 0 },
  });
});
