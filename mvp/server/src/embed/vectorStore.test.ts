import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { addBreaking, addCfp, addEntry, addStory, scratchVectorPool } from '../testing/vectorTestDb.js';
import { EMBED_DIMS } from './embedClient.js';
import { EMBED_MODEL, itemKey, openVectorStore, readVectorStatus, type VectorStore } from './vectorStore.js';

const vector = (first = 1): number[] => [first, ...Array<number>(EMBED_DIMS - 1).fill(0)];

async function open(t: TestContext): Promise<{ pool: Pool; store: VectorStore }> {
  const { pool, drop } = await scratchVectorPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const store = await openVectorStore(pool);
  assert.ok(store);
  return { pool, store };
}

test('every kind of item waits, newest first, private stories too, and removed ones never', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 'shared');
  await addStory(pool, 'private', { owner: 'phil' });
  await addStory(pool, 'gone', { removed: true });
  await addEntry(pool, 'e1', 'shared', '2026-12-01T00:00:00Z', { changes: ['One', 'Two'] });
  await addEntry(pool, 'e2', 'private', '2026-12-05T00:00:00Z');
  await addEntry(pool, 'e3', 'shared', '2026-12-06T00:00:00Z', { removed: true });
  await addEntry(pool, 'e4', 'gone', '2026-12-06T00:00:00Z');
  await addBreaking(pool, 'b1', null, '2026-12-04T00:00:00Z');
  await addBreaking(pool, 'b2', 'gone', '2026-12-04T00:00:00Z');
  await addBreaking(pool, 'b3', null, '2026-12-04T00:00:00Z', true);
  await addCfp(pool, 'c1', 'shared', '2026-12-03T00:00:00Z');
  await addCfp(pool, 'c2', null, '2026-12-03T00:00:00Z', true);

  const items = await store.waiting(10, []);
  assert.deepEqual(items.map(itemKey), ['entry:e2', 'breaking:b1', 'cfp_item:c1', 'entry:e1']);
  assert.deepEqual(items[3], { kind: 'entry', id: 'e1', title: 'Headline e1', text: 'Body e1\nOne\nTwo' });
  assert.deepEqual(items[1], { kind: 'breaking', id: 'b1', title: 'Breaking b1', text: '' });
  assert.deepEqual((await store.waiting(2, ['entry:e2'])).map(itemKey), ['breaking:b1', 'cfp_item:c1']);
});

test('a table from before NEWS-533 loses its list of kinds, and a busy table is left for the next pass', async (t) => {
  const { pool } = await open(t);
  await pool.query("ALTER TABLE item_vectors ADD CONSTRAINT item_vectors_kind_check CHECK (kind IN ('entry', 'breaking', 'cfp_item'))");
  const reader = await pool.connect();
  try {
    await reader.query('BEGIN');
    await reader.query('SELECT 1 FROM item_vectors');
    await assert.rejects(openVectorStore(pool), { code: '55P03' });
  } finally {
    await reader.query('ROLLBACK');
    reader.release();
  }
  assert.ok(await openVectorStore(pool));
  const left = await pool.query(`SELECT 1 FROM pg_constraint WHERE conrelid = 'item_vectors'::regclass AND contype = 'c'`);
  assert.equal(left.rows.length, 0);
});

test('a saved item stops waiting, and the vector holds no text', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'same', 's', '2026-12-01T00:00:00Z');
  await addCfp(pool, 'same', null, '2026-12-02T00:00:00Z');
  const items = await store.waiting(10, []);
  await store.save([items[0]!], [vector()]);
  assert.deepEqual((await store.waiting(10, [])).map(itemKey), ['entry:same'], 'the same id in another kind still waits');
  const rows = await pool.query('SELECT kind, item_id, model, public.vector_dims(embedding) AS dims FROM item_vectors');
  assert.deepEqual(rows.rows, [{ kind: 'cfp_item', item_id: 'same', model: EMBED_MODEL, dims: EMBED_DIMS }]);
  await assert.rejects(store.save([items[0]!], [[1, 2]]));
});

test("another model's vector waits again and is replaced", async (t) => {
  const { pool, store } = await open(t);
  await addCfp(pool, 'c', null, '2026-12-02T00:00:00Z');
  const items = await store.waiting(10, []);
  await store.save(items, [vector()]);
  await pool.query("UPDATE item_vectors SET model = 'older'");
  assert.equal((await store.waiting(10, [])).length, 1);
  assert.equal((await readVectorStatus(pool)).kinds[2]!.waiting, 1);
  await store.save(items, [vector()]);
  assert.equal((await store.waiting(10, [])).length, 0);
  assert.equal((await pool.query('SELECT 1 FROM item_vectors')).rowCount, 1);
});

test('status counts before the table exists, and does not make it', async (t) => {
  const { pool, drop } = await scratchVectorPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await addCfp(pool, 'c2', null, '2026-12-03T00:00:00Z');
  await addCfp(pool, 'c1', null, '2026-12-02T00:00:00Z');
  assert.deepEqual(await readVectorStatus(pool), {
    pgvector: true,
    kinds: [
      { kind: 'entry', done: 0, waiting: 0 },
      { kind: 'breaking', done: 0, waiting: 0 },
      { kind: 'cfp_item', done: 0, waiting: 2 },
    ],
    oldest: { kind: 'cfp_item', id: 'c1', at: '2026-12-02T00:00:00.000Z' },
  });
  const made = await pool.query<{ t: string | null }>("SELECT to_regclass('item_vectors')::text AS t");
  assert.equal(made.rows[0]!.t, null);
});

test('without pgvector there is no store and no table', async () => {
  const asked: string[] = [];
  const pool = {
    query: async (sql: string) => {
      asked.push(sql);
      return { rows: [] };
    },
  } as unknown as Pool;
  assert.equal(await openVectorStore(pool), null);
  assert.equal(asked.length, 1);
});
