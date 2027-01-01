import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeTitleForMatch } from './searchUrl.js';

test('normalizeTitleForMatch collapses punctuation, case, and accents', () => {
  assert.equal(
    normalizeTitleForMatch('Iran’s Nuclear Deal — Update!'),
    'iran s nuclear deal update',
  );
  assert.equal(normalizeTitleForMatch('  Café  Résumé  '), 'cafe resume');
  assert.equal(normalizeTitleForMatch('!!!'), '');
});
