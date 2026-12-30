import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRateWindow } from './rateWindow.js';

test('a key waits out the rest of its window once it is over the limit; others do not (NEWS-544)', () => {
  const window = createRateWindow(2, 60_000);
  assert.deepEqual([window.take('a', 0), window.take('a', 10_000), window.take('a', 20_000)], [0, 0, 40]);
  assert.equal(window.wait('a', 59_500), 1);
  assert.equal(window.take('b', 20_000), 0);
  assert.equal(window.take('a', 60_000), 0);
});

test('past the most keys held, the oldest window is dropped (NEWS-544)', () => {
  const window = createRateWindow(1, 60_000, 2);
  for (const key of ['a', 'b', 'c']) window.take(key, 0);
  assert.deepEqual([window.wait('a', 1) > 0, window.wait('b', 1) > 0, window.wait('c', 1) > 0], [false, true, true]);
});
