import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { IngestConfig } from '../ingest/openIngest.js';
import { type Embedder, EmbedRefusedError, EmbedUnavailableError } from './embedClient.js';
import type { EmbedItem } from './embedText.js';
import { createEmbedPass, startEmbedWorker } from './embedWorker.js';
import { itemKey, type VectorStore } from './vectorStore.js';

const item = (id: string): EmbedItem => ({ kind: 'breaking', id, title: id, text: '' });

function setup(ids: string[]) {
  const state = {
    waiting: ids.map(item),
    saved: [] as string[],
    log: [] as string[],
    refuse: new Set<string>(),
    refuseAll: false,
    down: null as Error | null,
    pgvector: true,
    clock: 0,
    embedCalls: 0,
    checks: 0,
  };
  const store: VectorStore = {
    waiting: async (limit, skip) => state.waiting.filter((i) => !skip.includes(itemKey(i))).slice(0, limit),
    save: async (items) => {
      state.saved.push(...items.map((i) => i.id));
      state.waiting = state.waiting.filter((i) => !items.includes(i));
    },
  };
  const embedder: Embedder = {
    check: async () => {
      state.checks += 1;
      if (state.down) throw state.down;
    },
    embed: async (texts) => {
      state.embedCalls += 1;
      if (state.refuseAll) throw new EmbedRefusedError('the model server answered 500');
      if ([...state.refuse].some((bad) => texts.some((text) => text.endsWith(` ${bad}`)))) throw new EmbedRefusedError('the model server answered 500');
      return texts.map(() => [1]);
    },
  };
  const pass = createEmbedPass({
    ready: async () => undefined,
    openStore: async () => (state.pgvector ? store : null),
    embedder,
    log: (line) => state.log.push(line),
    now: () => state.clock,
  });
  return { state, pass, store };
}

const many = (n: number) => Array.from({ length: n }, (_, i) => `i${i}`);

test('one pass works through everything waiting, in order', async () => {
  const { state, pass } = setup(many(20));
  await pass();
  assert.deepEqual(state.saved, many(20));
  assert.equal(state.embedCalls, 3);
  assert.deepEqual(state.log, ['Embed worker: caught up, 20 items']);
});

test('with nothing waiting, the model server is not called', async () => {
  const { state, pass } = setup([]);
  await pass();
  assert.equal(state.checks, 0);
  assert.deepEqual(state.log, []);
});

test('an outage is one log line, items keep waiting, and recovery catches up', async () => {
  const { state, pass } = setup(['a']);
  state.down = new EmbedUnavailableError('the model server does not answer');
  await pass();
  await pass();
  assert.deepEqual(state.saved, []);
  assert.deepEqual(state.log, ['Embed worker: waiting (the model server does not answer); tries again every minute']);
  state.down = null;
  await pass();
  assert.deepEqual(state.saved, ['a']);
  assert.equal(state.log.at(-1), 'Embed worker: working again');
});

test('missing pgvector keeps the worker waiting until it is installed', async () => {
  const { state, pass } = setup(['a']);
  state.pgvector = false;
  await pass();
  assert.match(state.log[0]!, /pgvector is not installed/);
  state.pgvector = true;
  await pass();
  assert.deepEqual(state.saved, ['a']);
});

test('a refused text is skipped for an hour and does not hold up the others', async () => {
  const { state, pass } = setup(many(10));
  state.refuse.add('i1');
  await pass();
  assert.deepEqual(state.saved, many(10).filter((id) => id !== 'i1'));
  assert.equal(state.log.filter((line) => line.includes('skipped breaking:i1')).length, 1);
  const calls = state.embedCalls;
  await pass();
  assert.equal(state.embedCalls, calls);
  state.refuse.clear();
  state.clock = 60 * 60_000;
  await pass();
  assert.ok(state.saved.includes('i1'));
});

test('a whole batch of bad texts does not hold up the ones behind it', async () => {
  const { state, pass } = setup(many(20));
  for (const id of many(8)) state.refuse.add(id);
  await pass();
  assert.deepEqual(state.saved, many(20).slice(8));
});

test('a server that refuses everything is one log line, and nothing is skipped', async () => {
  const { state, pass } = setup(many(20));
  state.refuseAll = true;
  await pass();
  await pass();
  assert.deepEqual(state.log, [
    'Embed worker: waiting (it refuses every text: the model server answered 500); tries again every minute',
  ]);
  assert.equal(state.embedCalls, 4);
  state.refuseAll = false;
  await pass();
  assert.deepEqual(state.saved, many(20));
});

test('a database error is logged by its code only', async () => {
  const { state, pass, store } = setup(['a']);
  store.save = async () => {
    throw Object.assign(new Error('secret value in a row'), { code: '08006' });
  };
  await pass();
  assert.deepEqual(state.log, ['Embed worker: waiting (database or network error 08006); tries again every minute']);
});

test('passes do not overlap', async () => {
  const { state, pass } = setup(['a']);
  await Promise.all([pass(), pass()]);
  assert.deepEqual(state.saved, ['a']);
  assert.equal(state.checks, 1);
});

test('the worker is off without EMBED_URL, with a bad one, or without a database', () => {
  const log: string[] = [];
  const ingest = { pool: null, ready: async () => undefined } as IngestConfig;
  const start = (env: NodeJS.ProcessEnv) => startEmbedWorker(env, ingest, (line) => log.push(line));
  assert.equal(start({}), false);
  assert.equal(start({ EMBED_URL: 'https://api.example.com' }), false);
  assert.equal(start({ EMBED_URL: 'http://embed:8080' }), false);
  assert.deepEqual(log, [
    'Embed worker off (EMBED_URL is not set)',
    'Embed worker off (EMBED_URL must be http:// with a Docker service name or this machine)',
    'Embed worker off (no database)',
  ]);
});
