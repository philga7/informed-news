import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeUrl,
  titleTokens,
} from './clusterArticles.js';

test('normalizeUrl strips www, trailing slash, and hash', () => {
  assert.equal(
    normalizeUrl('https://www.Example.com/Story/?utm=1#frag'),
    'https://example.com/story?utm=1',
  );
});

test('titleTokens drops stop words and short tokens', () => {
  const tokens = titleTokens('The Senate passes a big infrastructure bill');
  assert.ok(tokens.has('senate'));
  assert.ok(tokens.has('passes'));
  assert.ok(tokens.has('infrastructure'));
  assert.ok(tokens.has('bill'));
  assert.equal(tokens.has('the'), false);
  assert.equal(tokens.has('a'), false);
});
