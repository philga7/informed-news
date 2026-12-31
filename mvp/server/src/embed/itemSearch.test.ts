import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { setFollowState } from '../store/postgres/followStore.js';
import { addBreaking, addCfp, addEntry, addStory, scratchVectorPool } from '../testing/vectorTestDb.js';
import { EMBED_DIMS } from './embedClient.js';
import type { EmbedItem } from './embedText.js';
import { ITEM_KINDS, type KindSpecs, storedItemsSql, unnamedItemsSql } from './itemKinds.js';
import { createItemSearch, type FoundItem } from './itemSearch.js';
import { openVectorStore, type VectorStore } from './vectorStore.js';

const NOW = new Date('2026-12-28T12:00:00Z');
const PHIL = { admin: false, userId: 'phil' };
const OTHER = { admin: false, userId: 'other' };
const ADMIN = { admin: true, userId: 'admin' };

/** A unit vector at this cosine distance from the search, which is at distance 0. */
function at(distance: number): number[] {
  const cos = 1 - distance;
  return [cos, Math.sqrt(1 - cos * cos), ...Array<number>(EMBED_DIMS - 2).fill(0)];
}

async function open(t: TestContext, kinds?: KindSpecs) {
  const { pool, drop } = await scratchVectorPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const store = await openVectorStore(pool, kinds);
  assert.ok(store);
  let asked = 0;
  const search = createItemSearch(pool, async () => {
    asked += 1;
    return at(0);
  }, kinds);
  return { pool, store, search, asked: () => asked };
}

async function place(store: VectorStore, distances: Record<string, number>): Promise<void> {
  const items = Object.keys(distances).map((key): EmbedItem => {
    const [kind, id] = key.split('/') as [EmbedItem['kind'], string];
    return { kind, id, title: null, text: '' };
  });
  await store.save(items, Object.values(distances).map(at));
}

const linkCfp = (pool: Pool) => pool.query("UPDATE cfp_roundup_items SET url = 'https://cnn.com/' || id");
const ids = (found: FoundItem[]) => found.map((item) => item.id);

test('word matches come first, newest first, then the closest by meaning down to 0.30', async (t) => {
  const { pool, store, search } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'old', 's', '2026-12-01T00:00:00Z', { headline: 'FED holds', body: 'x' });
  await addEntry(pool, 'body', 's', '2026-12-02T00:00:00Z', { headline: 'Rates', body: 'The Fed met' });
  await addEntry(pool, 'change', 's', '2026-12-03T00:00:00Z', { headline: 'Rates', body: 'x', changes: ['Fed vote moved'] });
  await addEntry(pool, 'near', 's', '2026-11-01T00:00:00Z', { headline: 'Powell speaks' });
  await addEntry(pool, 'nearer', 's', '2026-10-01T00:00:00Z', { headline: 'Rate cut' });
  await addEntry(pool, 'far', 's', '2026-12-04T00:00:00Z', { headline: 'Lasagna' });
  await place(store, { 'entry/old': 0.01, 'entry/body': 0.25, 'entry/near': 0.29, 'entry/nearer': 0.1, 'entry/far': 0.31 });
  assert.deepEqual(ids(await search(PHIL, 'fed', 5, NOW)), ['change', 'body', 'old', 'nearer', 'near']);
  assert.deepEqual(ids(await search(PHIL, 'fed', 4, NOW)), ['change', 'body', 'old', 'nearer']);
});

test('the model is not asked when words fill the group, or for one or two letters', async (t) => {
  const { pool, search, asked } = await open(t);
  await addStory(pool, 's');
  for (const id of ['a', 'b']) await addEntry(pool, id, 's', '2026-12-01T00:00:00Z', { headline: 'Iran' });
  assert.equal((await search(PHIL, 'iran', 2, NOW)).length, 2);
  await search(PHIL, 'ir', 5, NOW);
  assert.equal(asked(), 0);
  await search(PHIL, '伊朗', 5, NOW);
  assert.equal(asked(), 1);
});

test('% and _ are plain characters', async (t) => {
  const { pool, search } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'pct', 's', '2026-12-01T00:00:00Z', { headline: 'Up 5% today' });
  await addEntry(pool, 'no', 's', '2026-12-01T00:00:00Z', { headline: 'Up 5 points today' });
  assert.deepEqual(ids(await search(PHIL, '5%', 5, NOW)), ['pct']);
});

test('each kind says what it is and where it opens', async (t) => {
  const { pool, search } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'e', 's', '2026-12-05T00:00:00Z', { body: 'Match in the body' });
  await addBreaking(pool, 'b-story', 's', '2026-12-04T00:00:00Z');
  await addBreaking(pool, 'b-link', null, '2026-12-03T00:00:00Z');
  await addBreaking(pool, 'b-nowhere', null, '2026-12-03T00:00:00Z');
  await addCfp(pool, 'c', 's', '2026-12-02T00:00:00Z');
  await pool.query("UPDATE breaking_items SET headline = 'Match', url = 'https://ap.org/1' WHERE id <> 'b-nowhere'");
  await pool.query("UPDATE breaking_items SET headline = 'Match', url = 'javascript:alert(1)' WHERE id = 'b-nowhere'");
  await linkCfp(pool);
  await pool.query("UPDATE cfp_roundup_items SET title = 'Match'");
  const row = { precision: 'time' };
  assert.deepEqual(await search(PHIL, 'match', 5, NOW), [
    { ...row, kind: 'entry', label: 'Update', id: 'e', title: 'Headline e', at: '2026-12-05T00:00:00.000Z', storyId: 's', entryId: 'e', url: null },
    { ...row, kind: 'breaking', label: 'Breaking', id: 'b-story', title: 'Match', at: '2026-12-04T00:00:00.000Z', storyId: 's', entryId: null, url: null },
    { ...row, kind: 'breaking', label: 'Breaking', id: 'b-link', title: 'Match', at: '2026-12-03T00:00:00.000Z', storyId: null, entryId: null, url: 'https://ap.org/1' },
    { ...row, kind: 'cfp_item', label: 'CFP', id: 'c', title: 'Match', at: '2026-12-02T00:00:00.000Z', storyId: null, entryId: null, url: 'https://cnn.com/c' },
  ]);
});

test('an admin-only Breaking item gets no vector, no story link and no search result (NEWS-552)', async (t) => {
  const { pool, search } = await open(t);
  await addBreaking(pool, 'b-mine', null, '2026-12-03T00:00:00Z');
  await pool.query("UPDATE breaking_items SET headline = 'Match', url = 'https://ap.org/1'");
  assert.deepEqual(ids(await search(ADMIN, 'match', 5, NOW)), ['b-mine']);
  await pool.query('UPDATE breaking_items SET admin_only = true');
  assert.deepEqual(ids(await search(ADMIN, 'match', 5, NOW)), []);
  assert.equal((await pool.query(storedItemsSql())).rowCount, 0);
  assert.equal((await pool.query(unnamedItemsSql(['breaking']))).rowCount, 0);
});

/** One item of each kind in each story, all matching by word and by meaning. */
async function fillStories(pool: Pool, store: VectorStore): Promise<void> {
  await addStory(pool, 'shared');
  await addStory(pool, 'private', { owner: 'phil' });
  await addStory(pool, 'gone', { removed: true });
  await addStory(pool, 'hidden', { owner: 'other' });
  await pool.query("UPDATE stories SET owner_user_id = NULL WHERE id = 'hidden'");
  await setFollowState(pool, 'phil', { kind: 'story', storyId: 'hidden' }, 'hide');
  const distances: Record<string, number> = {};
  const add = async (suffix: string, story: string, when: string, removed: boolean) => {
    await addEntry(pool, `e-${suffix}`, story, when, { removed });
    await addBreaking(pool, `b-${suffix}`, story, when, removed);
    await addCfp(pool, `c-${suffix}`, story, when, removed);
    Object.assign(distances, { [`entry/e-${suffix}`]: 0.1, [`breaking/b-${suffix}`]: 0.1, [`cfp_item/c-${suffix}`]: 0.1 });
  };
  for (const story of ['shared', 'private', 'gone', 'hidden']) await add(story, story, '2026-12-01T00:00:00Z', false);
  await add('removed', 'shared', '2026-12-01T00:00:00Z', true);
  await add('ahead', 'shared', '2026-12-29T00:00:00Z', false);
  await linkCfp(pool);
  await place(store, distances);
}

test('private, hidden, removed and future items follow the dashboard rules, by word and by meaning', async (t) => {
  const { pool, store, search } = await open(t);
  await fillStories(pool, store);
  const seen = async (viewer: typeof PHIL, query: string) => {
    const found = ids(await search(viewer, query, 50, NOW));
    return { stories: [...new Set(found.map((id) => id.slice(2)))].sort(), count: found.length };
  };
  // "e-", "b-" and "c-" are in every title; "zebra" is in none, so those are found by meaning alone.
  for (const query of ['zebra', '-']) {
    assert.deepEqual(await seen(PHIL, query), { stories: ['private', 'shared'], count: 6 }, query);
    assert.deepEqual(await seen(OTHER, query), { stories: ['hidden', 'shared'], count: 6 }, query);
    assert.deepEqual(await seen({ admin: false, userId: null } as never, query), { stories: ['hidden', 'shared'], count: 6 }, query);
    assert.deepEqual(await seen(ADMIN, query), { stories: ['hidden', 'private', 'shared'], count: 9 }, query);
  }
});

test("another model's vectors are not compared", async (t) => {
  const { pool, store, search } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'e', 's', '2026-12-01T00:00:00Z');
  await place(store, { 'entry/e': 0 });
  assert.deepEqual(ids(await search(PHIL, 'zebra', 5, NOW)), ['e']);
  await pool.query("UPDATE item_vectors SET model = 'older'");
  assert.deepEqual(await search(PHIL, 'zebra', 5, NOW), []);
});

test('word matches still answer with the model off, no vectors table or a failed read', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'e', 's', '2026-12-01T00:00:00Z', { headline: 'Iran' });
  await addEntry(pool, 'near', 's', '2026-12-01T00:00:00Z', { headline: 'Tehran' });
  await place(store, { 'entry/near': 0.1 });
  const lines: string[] = [];
  t.mock.method(console, 'error', (line: string) => lines.push(line));
  for (const vectorOf of [undefined, async () => null, async () => [1, 2]]) {
    assert.deepEqual(ids(await createItemSearch(pool, vectorOf)(PHIL, 'iran', 5, NOW)), ['e']);
  }
  assert.deepEqual(lines, ['Search by meaning failed (error, 22000)']);
  await pool.query('DROP TABLE item_vectors');
  assert.deepEqual(ids(await createItemSearch(pool, async () => at(0))(PHIL, 'iran', 5, NOW)), ['e']);
});

test('a new kind of feed item plugs in with one description: vectors, search and the same rules', async (t) => {
  const kinds: KindSpecs = {
    ...ITEM_KINDS,
    filing: {
      label: 'Filing',
      table: 'court_filings',
      at: 'i.filed_at',
      precision: "'day'",
      title: 'i.name',
      text: "''",
      url: 'i.link',
      entryId: 'NULL::text',
      opens: 'source',
    },
  };
  const { pool, drop } = await scratchVectorPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await pool.query(`CREATE TABLE court_filings (id text PRIMARY KEY, filed_at timestamptz NOT NULL, name text NOT NULL,
    link text, story_id text REFERENCES stories (id), removed_at timestamptz)`);
  await addStory(pool, 'private', { owner: 'phil' });
  await pool.query(`INSERT INTO court_filings VALUES
    ('f1', '2026-12-01', 'Brief for appellant', 'https://court.gov/1', NULL, NULL),
    ('f2', '2026-12-01', 'Sealed brief', 'https://court.gov/2', 'private', NULL),
    ('f3', '2026-12-01', 'Withdrawn brief', 'https://court.gov/3', NULL, now())`);
  // A table made before NEWS-533 allows only the first three kinds.
  await openVectorStore(pool);
  await pool.query("ALTER TABLE item_vectors ADD CONSTRAINT item_vectors_kind_check CHECK (kind IN ('entry', 'breaking', 'cfp_item'))");
  const store = await openVectorStore(pool, kinds);
  assert.ok(store);
  const waiting = await store.waiting(10, []);
  assert.deepEqual(waiting.map((item) => item.id), ['f1', 'f2']);
  await store.save(waiting, [at(0.1), at(0.1)]);
  const search = createItemSearch(pool, async () => at(0), kinds);
  assert.deepEqual(ids(await search(OTHER, 'zebra', 5, NOW)), ['f1']);
  const mine = await search(PHIL, 'brief', 5, NOW);
  assert.deepEqual(mine.map((item) => [item.id, item.label, item.precision, item.url]), [
    ['f1', 'Filing', 'day', 'https://court.gov/1'],
    ['f2', 'Filing', 'day', 'https://court.gov/2'],
  ]);
});
