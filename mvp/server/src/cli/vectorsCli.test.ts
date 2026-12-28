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

test('anything but status prints the usage and exits 2', async () => {
  for (const argv of [[], ['nope'], ['status', 'x']]) {
    const errors: string[] = [];
    assert.equal(await runVectorsCli(argv, null as never, { out: () => undefined, err: (line) => void errors.push(line) }), 2);
    assert.match(errors[0]!, /npm run vectors --prefix mvp\/server/);
  }
});
