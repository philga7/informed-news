import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMBED_DIMS } from '../embed/embedClient.js';
import { openVectorStore } from '../embed/vectorStore.js';
import { addCfp, addEntry, addStory, scratchVectorPool } from '../testing/vectorTestDb.js';
import { runVectorsCli } from './vectorsCli.js';

test('status prints the counts and the oldest item waiting, then that nothing waits', async (t) => {
  const { pool, drop } = await scratchVectorPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await addStory(pool, 's');
  await addEntry(pool, 'e1', 's', '2026-12-01T00:00:00Z');
  await addCfp(pool, 'c1', null, '2026-12-02T00:00:00Z');
  const store = await openVectorStore(pool);
  const [newest, oldest] = await store!.waiting(2, []);
  const vector = [1, ...Array<number>(EMBED_DIMS - 1).fill(0)];
  const run = async () => {
    const lines: string[] = [];
    const io = { out: (line: string) => void lines.push(line), err: (line: string) => void lines.push(line) };
    assert.equal(await runVectorsCli(['status'], pool, io), 0);
    return lines;
  };

  await store!.save([newest!], [vector]);
  assert.deepEqual(await run(), [
    'Story entries: 0 with a vector, 1 waiting',
    'Breaking items: 0 with a vector, 0 waiting',
    'CFP items: 1 with a vector, 0 waiting',
    'Oldest waiting: entry e1, dated 2026-12-01T00:00:00.000Z',
  ]);
  await store!.save([oldest!], [vector]);
  assert.equal((await run()).at(-1), 'Nothing is waiting.');
});

test('matches lists the links it would make, newest items only unless asked, and changes nothing', async (t) => {
  const { pool, drop } = await scratchVectorPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const run = async (...argv: string[]) => {
    const lines: string[] = [];
    const io = { out: (line: string) => void lines.push(line), err: (line: string) => void lines.push(line) };
    assert.equal(await runVectorsCli(['matches', ...argv], pool, io), 0);
    return lines;
  };
  assert.deepEqual(await run(), ['There are no vectors in this database, so nothing can be matched.']);
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
  await addStory(pool, 's');
  await addEntry(pool, 'e1', 's', old);
  await addCfp(pool, 'c1', null, old);
  const store = await openVectorStore(pool);
  const items = await store!.waiting(2, []);
  await store!.save(items, items.map(() => [1, ...Array<number>(EMBED_DIMS - 1).fill(0)]));
  assert.deepEqual(await run(), [
    'Links the site would make, from items dated in the last 3 days. Nothing is changed.',
    'Breaking (breaking): 0 of 0 items',
    'CFP (cfp_item): 0 of 0 items',
  ]);
  assert.deepEqual((await run('--days', '30')).slice(2), [
    'CFP (cfp_item): 1 of 1 items',
    `  0.000 | ${old.slice(0, 10)} | c1 | CFP c1`,
    `        -> s | ${old.slice(0, 10)} | Headline e1`,
  ]);
});

test('anything else prints the usage and exits 2', async () => {
  for (const argv of [[], ['nope'], ['status', 'x'], ['matches', '--days'], ['matches', '--days', '0'], ['matches', '9']]) {
    const errors: string[] = [];
    assert.equal(await runVectorsCli(argv, null as never, { out: () => undefined, err: (line) => void errors.push(line) }), 2);
    assert.match(errors[0]!, /npm run vectors --prefix mvp\/server/);
  }
});
