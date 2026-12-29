import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { readBreaking } from '../store/postgres/breakingRead.js';
import { readCfpForStory } from '../store/postgres/cfpStoryRead.js';
import { readStoryRail, type StoryRail } from '../store/postgres/storyRailRead.js';
import { addBreaking, addCfp, addEntry, addStory, scratchVectorPool } from '../testing/vectorTestDb.js';
import { EMBED_DIMS } from './embedClient.js';
import type { EmbedItem } from './embedText.js';
import { ITEM_KINDS, type KindSpecs } from './itemKinds.js';
import { createMatchPass, openMatchKinds } from './matchWorker.js';
import { linkMatches, previewMatches, removeMatch } from './storyMatches.js';
import { openVectorStore, type VectorStore } from './vectorStore.js';

const NOW = new Date('2026-12-28T12:00:00Z');
const TODAY = '2026-12-28T10:00:00Z';
const BOTH = ['cfp_item', 'breaking'];
const ANON = { admin: false, userId: null };
const ADMIN = { admin: true, userId: 'admin' };

/** A unit vector at this cosine distance from an item, which is at distance 0. */
function at(distance: number): number[] {
  const cos = 1 - distance;
  return [cos, Math.sqrt(1 - cos * cos), ...Array<number>(EMBED_DIMS - 2).fill(0)];
}

async function open(t: TestContext, kinds?: KindSpecs) {
  const { pool, drop } = await scratchVectorPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const store = await openVectorStore(pool, kinds);
  assert.ok(store);
  return { pool, store };
}

async function place(store: VectorStore, distances: Record<string, number>): Promise<void> {
  const items = Object.keys(distances).map((key): EmbedItem => {
    const [kind, id] = key.split('/') as [EmbedItem['kind'], string];
    return { kind, id, title: null, text: '' };
  });
  await store.save(items, Object.values(distances).map(at));
}

/** `item -> entry` for every stored link, removed ones too. */
async function links(pool: Pool): Promise<string[]> {
  const found = await pool.query<{ link: string }>(
    "SELECT kind || '/' || item_id || ' -> ' || entry_id AS link FROM item_story_links ORDER BY 1",
  );
  return found.rows.map((row) => row.link);
}

const rail = async (pool: Pool, story: string, matchKinds: string[] = BOTH, viewer = ANON as { admin: boolean; userId: string | null }) =>
  (await readStoryRail(pool, story, viewer, { now: NOW, matchKinds })) as StoryRail;

test('an item is linked to the story of its closest entry, within 0.20 and 3 days', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 'near');
  await addStory(pool, 'nearer');
  await addEntry(pool, 'e1', 'near', TODAY);
  await addEntry(pool, 'e2', 'nearer', '2026-12-26T00:00:00Z');
  await addCfp(pool, 'c1', null, TODAY);
  await addBreaking(pool, 'b1', null, TODAY);
  await place(store, { 'entry/e1': 0.19, 'entry/e2': 0.1, 'cfp_item/c1': 0, 'breaking/b1': 0 });
  assert.equal(await linkMatches(pool, BOTH, NOW), 2);
  assert.deepEqual(await links(pool), ['breaking/b1 -> e2', 'cfp_item/c1 -> e2']);
  assert.equal(await linkMatches(pool, BOTH, NOW), 0);
});

test('too far in meaning or in time, dated ahead, or an old item: no link', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'far', 's', TODAY);
  await addEntry(pool, 'early', 's', '2026-12-25T09:59:00Z');
  await addEntry(pool, 'ahead', 's', '2026-12-28T12:01:00Z');
  await addEntry(pool, 'old', 's', '2026-12-20T00:00:00Z');
  await addCfp(pool, 'c1', null, TODAY);
  await addCfp(pool, 'c-old', null, '2026-12-20T00:00:00Z');
  await place(store, {
    'entry/far': 0.21, 'entry/early': 0, 'entry/ahead': 0, 'entry/old': 0, 'cfp_item/c1': 0, 'cfp_item/c-old': 0,
  });
  assert.equal(await linkMatches(pool, BOTH, NOW), 0);
});

test('a private, closed or removed story, or a removed entry, is never matched', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 'private', { owner: 'phil' });
  await addStory(pool, 'removed', { removed: true });
  await addStory(pool, 'closed');
  await pool.query("UPDATE stories SET status = 'closed', now_summary = 'Over.', now_updated_at = now() WHERE id = 'closed'");
  await addStory(pool, 'open');
  for (const story of ['private', 'removed', 'closed']) await addEntry(pool, `e-${story}`, story, TODAY);
  await addEntry(pool, 'gone', 'open', TODAY, { removed: true });
  await addCfp(pool, 'c1', null, TODAY);
  await addBreaking(pool, 'b1', null, TODAY);
  await place(store, {
    'entry/e-private': 0, 'entry/e-removed': 0, 'entry/e-closed': 0, 'entry/gone': 0, 'cfp_item/c1': 0, 'breaking/b1': 0,
  });
  assert.equal(await linkMatches(pool, BOTH, NOW), 0);
  assert.deepEqual((await previewMatches(pool, 3, NOW))?.matches, []);
});

test('an item with a story of its own, or a removed one, is not matched, and a story named later wins', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 's');
  await addStory(pool, 'named');
  await addEntry(pool, 'e', 's', TODAY);
  await addCfp(pool, 'has', 'named', TODAY);
  await addCfp(pool, 'gone', null, TODAY, true);
  await addCfp(pool, 'later', null, TODAY);
  await place(store, { 'entry/e': 0, 'cfp_item/has': 0, 'cfp_item/gone': 0, 'cfp_item/later': 0 });
  assert.equal(await linkMatches(pool, BOTH, NOW), 1);
  await pool.query("UPDATE cfp_roundup_items SET story_id = 'named' WHERE id = 'later'");
  assert.deepEqual((await rail(pool, 's')).cfp, []);
  const named = (await rail(pool, 'named')).cfp;
  assert.deepEqual(named.map((item) => item.id).sort(), ['has', 'later']);
  assert.ok(named.every((item) => !('matched' in item)));
});

test('an item is linked once a later entry covers it, and moves only to a closer one', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 's');
  await addCfp(pool, 'c1', null, '2026-12-26T12:00:00Z');
  await place(store, { 'cfp_item/c1': 0 });
  assert.equal(await linkMatches(pool, BOTH, NOW), 0);
  await addEntry(pool, 'e1', 's', '2026-12-28T11:00:00Z');
  await place(store, { 'entry/e1': 0.1 });
  assert.equal(await linkMatches(pool, BOTH, NOW), 1);
  await addEntry(pool, 'e2', 's', '2026-12-28T11:30:00Z');
  await place(store, { 'entry/e2': 0.15 });
  assert.equal(await linkMatches(pool, BOTH, NOW), 0);
  // An older entry whose vector came late is closer.
  await addStory(pool, 'other');
  await addEntry(pool, 'e0', 'other', '2026-12-26T00:00:00Z');
  await place(store, { 'entry/e0': 0.05 });
  assert.equal(await linkMatches(pool, BOTH, NOW), 1);
  assert.deepEqual(await links(pool), ['cfp_item/c1 -> e0']);
  // Its story closing leaves the link where it is.
  await pool.query("UPDATE stories SET status = 'closed', now_summary = 'Over.', now_updated_at = now() WHERE id = 'other'");
  assert.equal(await linkMatches(pool, BOTH, NOW), 0);
  assert.equal((await rail(pool, 'other')).cfp.length, 1);
  assert.deepEqual((await previewMatches(pool, 3, NOW))?.matches.map((match) => match.entryId), ['e1']);
});

test('the rail shows linked items as matched, only for kinds switched on; Home and the stored item do not change', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'e', 's', TODAY);
  await addCfp(pool, 'c1', null, TODAY);
  await addBreaking(pool, 'b1', null, TODAY);
  await place(store, { 'entry/e': 0, 'cfp_item/c1': 0, 'breaking/b1': 0 });
  // Before the first pass there is no table.
  assert.deepEqual((await rail(pool, 's')).cfp, []);
  await linkMatches(pool, BOTH, NOW);

  const shown = await rail(pool, 's');
  assert.deepEqual(shown.cfp.map((item) => ({ id: item.id, matched: 'matched' in item, storyId: 'storyId' in item && item.storyId })), [
    { id: 'c1', matched: true, storyId: 's' },
  ]);
  assert.deepEqual(shown.breaking.map(({ id, matched, storyId, entryId }) => ({ id, matched, storyId, entryId })), [
    { id: 'b1', matched: true, storyId: 's', entryId: null },
  ]);
  const cfpOnly = await rail(pool, 's', ['cfp_item']);
  assert.deepEqual([cfpOnly.cfp.length, cfpOnly.breaking.length], [1, 0]);
  const off = await rail(pool, 's', []);
  assert.deepEqual([off.cfp.length, off.breaking.length], [0, 0]);

  const [home] = await readBreaking(pool, ANON, NOW);
  assert.equal(home?.storyId, null);
  assert.ok(home && !('matched' in home));
  const stored = await pool.query('SELECT story_id FROM cfp_roundup_items UNION ALL SELECT story_id FROM breaking_items');
  assert.ok(stored.rows.every((row) => row.story_id === null));
});

test('a link stops showing when its story turns private or its entry is removed, and the item is matched afresh', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 'first');
  await addStory(pool, 'second');
  await addEntry(pool, 'e1', 'first', TODAY);
  await addEntry(pool, 'e2', 'second', TODAY);
  await addCfp(pool, 'c1', null, TODAY);
  await place(store, { 'entry/e1': 0, 'entry/e2': 0.1, 'cfp_item/c1': 0 });
  await linkMatches(pool, BOTH, NOW);
  await pool.query("INSERT INTO users (id, email, password_hash, display_name, created_at) VALUES ('phil', 'p@example.com', 'x', 'p', now())");
  await pool.query("UPDATE stories SET owner_user_id = 'phil' WHERE id = 'first'");
  assert.deepEqual((await rail(pool, 'first', BOTH, ADMIN)).cfp, []);
  assert.deepEqual(await readCfpForStory(pool, { userId: 'phil', admin: false }, 'first', BOTH), []);
  assert.equal(await linkMatches(pool, BOTH, NOW), 1);
  assert.deepEqual(await links(pool), ['cfp_item/c1 -> e2']);
  await pool.query(
    "UPDATE story_entries SET removed_at = now(), removed_reason = 'gone', removed_by_agent_id = written_by_agent_id WHERE id = 'e2'",
  );
  assert.deepEqual((await rail(pool, 'second')).cfp, []);
});

test('a link stops showing when its story is removed, to the admin too', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'e', 's', TODAY);
  await addCfp(pool, 'c1', null, TODAY);
  await place(store, { 'entry/e': 0, 'cfp_item/c1': 0 });
  await linkMatches(pool, BOTH, NOW);
  assert.equal((await rail(pool, 's', BOTH, ADMIN)).cfp.length, 1);
  await pool.query("UPDATE stories SET removed_at = now(), removed_reason = 'gone', removed_by_agent_id = written_by_agent_id WHERE id = 's'");
  assert.deepEqual((await rail(pool, 's', BOTH, ADMIN)).cfp, []);
});

test('an unlink during a pass is not undone by it', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'e1', 's', TODAY);
  await addCfp(pool, 'c1', null, TODAY);
  await place(store, { 'entry/e1': 0.1, 'cfp_item/c1': 0 });
  await linkMatches(pool, BOTH, NOW);
  await addEntry(pool, 'e2', 's', TODAY);
  await place(store, { 'entry/e2': 0 });
  const unlinking = await pool.connect();
  try {
    await unlinking.query('BEGIN');
    const pid = (await unlinking.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
    await unlinking.query('UPDATE item_story_links SET removed_at = now()');
    // The pass reads the link as it was, then waits on the row.
    const pass = linkMatches(pool, BOTH, NOW);
    for (;;) {
      // From another connection: inside a transaction pg_stat_activity keeps its first answer.
      const waiting = await pool.query('SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY (pg_blocking_pids(pid))', [pid]);
      if (waiting.rows.length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await unlinking.query('COMMIT');
    assert.equal(await pass, 0);
  } finally {
    unlinking.release();
  }
  assert.deepEqual((await rail(pool, 's')).cfp, []);
});

test('an unlinked item stays unlinked, from every story', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 'a');
  await addStory(pool, 'b');
  await addEntry(pool, 'ea', 'a', TODAY);
  await addCfp(pool, 'c1', null, TODAY);
  await place(store, { 'entry/ea': 0.1, 'cfp_item/c1': 0 });
  assert.equal(await removeMatch(pool, 'cfp_item', 'c1', 'admin'), 'missing');
  await linkMatches(pool, BOTH, NOW);
  assert.equal(await removeMatch(pool, 'cfp_item', 'c1', 'admin'), 'removed');
  assert.equal(await removeMatch(pool, 'cfp_item', 'c1', 'admin'), 'unchanged');
  assert.equal(await removeMatch(pool, 'cfp_item', 'nope', 'admin'), 'missing');
  await addEntry(pool, 'eb', 'b', TODAY);
  await place(store, { 'entry/eb': 0 });
  assert.equal(await linkMatches(pool, BOTH, NOW), 0);
  assert.deepEqual((await rail(pool, 'a')).cfp, []);
  assert.deepEqual((await previewMatches(pool, 3, NOW))?.matches, []);
});

test('only the kinds asked for are linked; the preview covers every kind and writes nothing', async (t) => {
  const { pool, store } = await open(t);
  await addStory(pool, 's');
  await addEntry(pool, 'e', 's', TODAY);
  await addEntry(pool, 'e-old', 's', '2026-12-10T00:00:00Z');
  await addCfp(pool, 'c1', null, TODAY);
  await addCfp(pool, 'c-old', null, '2026-12-10T00:00:00Z');
  await addBreaking(pool, 'b1', null, TODAY);
  await place(store, { 'entry/e': 0.05, 'entry/e-old': 0.1, 'cfp_item/c1': 0, 'cfp_item/c-old': 0, 'breaking/b1': 0 });
  const preview = await previewMatches(pool, 3, NOW);
  assert.deepEqual(preview?.matches.map((match) => `${match.kind}/${match.id} -> ${match.entryId}`), ['breaking/b1 -> e', 'cfp_item/c1 -> e']);
  assert.deepEqual(preview?.checked.map(({ kind, items }) => [kind, items]), [['breaking', 1], ['cfp_item', 1]]);
  assert.equal((await previewMatches(pool, 30, NOW))?.matches.length, 3);
  assert.equal((await pool.query("SELECT to_regclass('item_story_links') AS t")).rows[0].t, null);
  assert.equal(await linkMatches(pool, ['breaking'], NOW), 1);
  assert.deepEqual(await links(pool), ['breaking/b1 -> e']);
});

test('a new kind of item is matched once it has a limit, and not before', async (t) => {
  const base = ITEM_KINDS.cfp_item!;
  const { matchWithin: _limit, ...unchecked } = base;
  const memo = { ...unchecked, label: 'Memo', table: 'memos', at: 'i.sent_at' };
  const { pool, store } = await open(t);
  await pool.query('CREATE TABLE memos (id text, sent_at timestamptz, title text, url text, story_id text, removed_at timestamptz)');
  await pool.query("INSERT INTO memos VALUES ('m1', $1, 'Memo', NULL, NULL, NULL)", [TODAY]);
  await addStory(pool, 's');
  await addEntry(pool, 'e', 's', TODAY);
  await place(store, { 'entry/e': 0, 'memo/m1': 0 });
  assert.equal(await linkMatches(pool, ['memo'], NOW, { ...ITEM_KINDS, memo }), 0);
  assert.equal(await linkMatches(pool, ['memo'], NOW, { ...ITEM_KINDS, memo: { ...memo, matchWithin: 0.15 } }), 1);
  assert.deepEqual(await links(pool), ['memo/m1 -> e']);
});

test('with no vectors there is nothing to match', async (t) => {
  const { pool, drop } = await scratchVectorPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  assert.equal(await linkMatches(pool, BOTH, NOW), null);
  assert.equal(await previewMatches(pool, 3, NOW), null);
});

test('MATCH_KINDS: unset is off, a list is on, and an unknown or unmatchable kind turns it all off', () => {
  const lines: string[] = [];
  const read = (value?: string) => openMatchKinds(value === undefined ? {} : { MATCH_KINDS: value }, (line) => void lines.push(line));
  assert.deepEqual(read(), []);
  assert.deepEqual(read(' cfp_item, breaking,cfp_item '), ['cfp_item', 'breaking']);
  assert.deepEqual(read('cfp_item,entry'), []);
  assert.deepEqual(lines, [
    'Story matching off (MATCH_KINDS is not set)',
    'Story matching on (cfp_item, breaking)',
    'Story matching off (MATCH_KINDS has entry; it takes breaking, cfp_item)',
  ]);
});

test('a pass logs what it linked, and an outage once', async () => {
  const lines: string[] = [];
  const answers: (number | null | Error)[] = [0, 2, null, null, new Error('secret text'), 1];
  const pass = createMatchPass({
    ready: async () => undefined,
    link: async () => {
      const answer = answers.shift()!;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    log: (line) => void lines.push(line),
  });
  for (let n = 0; n < 6; n += 1) await pass();
  assert.deepEqual(lines, [
    'Story matching: linked 2 items',
    'Story matching: waiting (there are no vectors in this database); tries again every minute',
    'Story matching: waiting (database or network error with no code); tries again every minute',
    'Story matching: linked 1 item',
    'Story matching: working again',
  ]);
});
