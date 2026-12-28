import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEmbedder, type Embedder, EmbedRefusedError, EmbedUnavailableError } from './embedClient.js';
import { createQueryVector, openQueryVector, queryText } from './queryVector.js';

function setup() {
  const state = { down: null as Error | null, checks: 0, asked: [] as string[], log: [] as string[], clock: 0 };
  const embedder: Embedder = {
    check: async () => {
      state.checks += 1;
      if (state.down) throw state.down;
    },
    embed: async (texts) => {
      state.asked.push(...texts);
      if (state.down) throw state.down;
      return [[1, 2]];
    },
  };
  return { state, vectorOf: createQueryVector(embedder, (line) => state.log.push(line), () => state.clock) };
}

test("a search uses the model's search prompt, and the served model is checked once a minute", async () => {
  const { state, vectorOf } = setup();
  assert.deepEqual(await vectorOf('Iran talks'), [1, 2]);
  await vectorOf('oil');
  assert.deepEqual(state.asked, [queryText('Iran talks'), queryText('oil')]);
  assert.equal(state.asked[0], 'task: search result | query: Iran talks');
  assert.equal(state.checks, 1);
  state.clock = 60_000;
  await vectorOf('gold');
  assert.equal(state.checks, 2);
});

test('an outage gives null, one log line without the words, and a fresh check afterwards', async () => {
  const { state, vectorOf } = setup();
  await vectorOf('first');
  state.down = new EmbedRefusedError('the model server took too long');
  assert.equal(await vectorOf('secret words'), null);
  assert.equal(await vectorOf('secret words'), null);
  state.down = new EmbedUnavailableError('the model server does not answer');
  assert.equal(await vectorOf('secret words'), null);
  state.down = null;
  assert.deepEqual(await vectorOf('secret words'), [1, 2]);
  assert.equal(state.checks, 4);
  assert.deepEqual(state.log, [
    'Search by meaning: word matches only (the model server took too long)',
    'Search by meaning: word matches only (the model server does not answer)',
    'Search by meaning: working again',
  ]);
});

test('an unexpected error is not quoted, since it could hold the words', async () => {
  const { state, vectorOf } = setup();
  state.down = new Error('secret words');
  assert.equal(await vectorOf('secret words'), null);
  assert.deepEqual(state.log, ['Search by meaning: word matches only (unexpected error)']);
});

test('a model that is busy is not waited for', async () => {
  const hangs = ((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
    })) as unknown as typeof fetch;
  const vectorOf = createQueryVector(createEmbedder('http://embed:8080', hangs, { checkMs: 20, embedMs: 20 }), () => undefined);
  // AbortSignal.timeout does not keep the process alive by itself.
  const alive = setTimeout(() => undefined, 5_000);
  const started = performance.now();
  assert.equal(await vectorOf('iran'), null);
  clearTimeout(alive);
  assert.ok(performance.now() - started < 1_000);
});

test('it is off with no EMBED_URL, or with one that points outside', () => {
  assert.equal(openQueryVector({}), undefined);
  assert.equal(openQueryVector({ EMBED_URL: 'https://example.com' }), undefined);
  assert.equal(typeof openQueryVector({ EMBED_URL: 'http://embed:8080' }), 'function');
});
