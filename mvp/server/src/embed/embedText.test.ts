import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMBED_MAX_CHARS, embedText } from './embedText.js';

test('an entry is its headline, then its body and changes', () => {
  assert.equal(
    embedText({ kind: 'entry', id: 'e1', title: 'Talks resume', text: 'Both sides met.\nVenue moved' }),
    'title: Talks resume | text: Both sides met.\nVenue moved',
  );
});

test('an entry with no headline says so', () => {
  assert.equal(embedText({ kind: 'entry', id: 'e1', title: null, text: 'Body' }), 'title: none | text: Body');
});

test('a headline-only item repeats its headline as the text', () => {
  assert.equal(embedText({ kind: 'breaking', id: 'b1', title: 'Quake', text: '' }), 'title: Quake | text: Quake');
});

test('long text is cut at whole characters', () => {
  const out = embedText({ kind: 'entry', id: 'e1', title: 'T', text: '😀'.repeat(EMBED_MAX_CHARS + 5) });
  assert.equal(out, `title: T | text: ${'😀'.repeat(EMBED_MAX_CHARS)}`);
});
