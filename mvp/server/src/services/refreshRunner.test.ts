import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoreMeta } from '../types/article.js';
import type { RefreshRun } from '../types/brief.js';
import type { ArticleRetentionResult } from './articleRetention.js';
import { createRefreshRunner, type RefreshRunnerDeps } from './refreshRunner.js';

const T0 = Date.parse('2026-09-30T12:00:00.000Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const PRUNED: ArticleRetentionResult = { articles: 2, records: 1, errors: [] };

function harness(overrides: Partial<RefreshRunnerDeps> = {}, meta?: StoreMeta) {
  const logs: string[] = [];
  const h = {
    meta: meta ?? ({ lastFetchAt: null, lastError: null } as StoreMeta),
    logs,
    runner: null as unknown as ReturnType<typeof createRefreshRunner>,
  };
  let tick = 0;
  h.runner = createRefreshRunner({
    pruneArticleStore: async () => PRUNED,
    readMeta: async () => h.meta,
    updateMeta: async (patch) => (h.meta = { ...h.meta, ...patch }),
    now: () => new Date(T0 + tick++ * 1000),
    log: (message) => logs.push(message),
    ...overrides,
  });
  return h;
}

test('run: prunes once and records the run as last and lastSuccess', async () => {
  const prunes: Date[] = [];
  const h = harness({
    pruneArticleStore: async ({ now }) => {
      prunes.push(now);
      return PRUNED;
    },
  });
  const result = await h.runner.run('timer');
  assert.deepEqual(result, { ...PRUNED, startedAt: at(0), completedAt: at(2) });
  assert.equal(prunes.length, 1);
  const run: RefreshRun = { trigger: 'timer', startedAt: at(0), completedAt: at(2), ok: true, error: null };
  assert.deepEqual(h.meta.refresh, { last: run, lastSuccess: run });
  assert.deepEqual(h.logs, []);
});

test('run: a call while one is going joins it', async () => {
  let prunes = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const h = harness({
    pruneArticleStore: async () => {
      prunes += 1;
      await gate;
      return PRUNED;
    },
  });
  const first = h.runner.run('startup');
  const second = h.runner.run('timer');
  assert.equal(h.runner.isRunning(), true);
  release();
  assert.deepEqual(await first, await second);
  assert.equal(prunes, 1);
  assert.equal(h.runner.isRunning(), false);
  await h.runner.run('timer');
  assert.equal(prunes, 2);
});

test('run: a failed cleanup is logged and recorded, keeps lastSuccess, and never rejects', async () => {
  const before: RefreshRun = { trigger: 'timer', startedAt: at(-60), completedAt: at(-59), ok: true, error: null };
  const outcomes: Array<RefreshRunnerDeps['pruneArticleStore']> = [
    async () => ({ articles: 0, records: 0, errors: ['disk full'] }),
    async () => {
      throw new Error('disk full');
    },
  ];
  for (const pruneArticleStore of outcomes) {
    const h = harness(
      { pruneArticleStore },
      { lastFetchAt: null, lastError: null, refresh: { last: before, lastSuccess: before } },
    );
    const result = await h.runner.run('timer');
    assert.deepEqual(result.errors, ['disk full']);
    assert.deepEqual(h.logs, ['Brief cleanup failed: disk full']);
    assert.equal(h.meta.refresh?.last?.ok, false);
    assert.equal(h.meta.refresh?.last?.error, 'disk full');
    assert.deepEqual(h.meta.refresh?.lastSuccess, before);
  }
});

test('run: a failed meta write is logged and does not fail the run', async () => {
  const h = harness({
    updateMeta: async () => {
      throw new Error('meta locked');
    },
  });
  assert.deepEqual((await h.runner.run('timer')).errors, []);
  assert.deepEqual(h.logs, ['Cleanup meta write failed: meta locked']);
});
