import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Article } from '../types/article.js';
import {
  seedOutletCount,
  storiesAreDuplicates,
} from './triageDedupe.js';

function makeArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: 'a1',
    title: 'Untitled',
    sourceKind: 'search',
    canonicalUrl: 'https://example.com/story',
    citations: [],
    publisherUrl: 'https://example.com/story',
    publisherDomain: 'example.com',
    handle: null,
    publishedAt: '2026-09-30T12:00:00.000Z',
    snippet: '',
    bodyText: null,
    bodyStatus: 'pending',
    publisherTitle: null,
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
    clusterId: null,
    fetchedAt: '2026-09-30T12:00:00.000Z',
    classification: null,
    classifiedAt: null,
    classifyError: null,
    ...overrides,
  };
}

/** Distinct URL per id/domain so stories do not link by URL by accident. */
function cand(
  id: string,
  domain: string,
  title: string,
  topicIds: string[] = ['t-iran'],
  overrides: Partial<Article> = {},
): { article: Article; topicIds: string[] } {
  const url = `https://${domain}/${id}`;
  return {
    article: makeArticle({
      id,
      title,
      canonicalUrl: url,
      publisherUrl: url,
      publisherDomain: domain,
      ...overrides,
    }),
    topicIds,
  };
}

const SYNDICATED = 'Senate passes sweeping border security package after marathon vote';

test('storiesAreDuplicates: syndicated headline on different outlets', () => {
  const msn = cand('m1', 'msn.com', SYNDICATED, ['t-a']);
  const yahoo = cand('y1', 'yahoo.com', `${SYNDICATED}!`, ['t-b']);
  assert.equal(storiesAreDuplicates(msn, yahoo), true);
});

test('storiesAreDuplicates: empty normalized titles are not syndication', () => {
  const a = cand('a', 'one.com', '---', ['t-a']);
  const b = cand('b', 'two.com', '!!!', ['t-b']);
  assert.equal(storiesAreDuplicates(a, b), false);
});

test('storiesAreDuplicates: short identical headlines are not syndication', () => {
  const cnn = cand('c', 'cnn.com', 'Live updates', ['t-a']);
  const nbc = cand('n', 'nbcnews.com', 'Live Updates!', ['t-a']);
  assert.equal(storiesAreDuplicates(cnn, nbc), false);
});

test('storiesAreDuplicates: same-outlet near-identical headlines sharing a topic', () => {
  const a = cand('a', 'reuters.com', 'Iran sanctions expanded by Treasury over drone program');
  const b = cand('b', 'reuters.com', 'Treasury expands Iran sanctions over drone program');
  assert.equal(storiesAreDuplicates(a, b), true);
});

test('storiesAreDuplicates: xcancel row mentioning the publisher URL groups', () => {
  const article = cand('a', 'reuters.com', 'Fed holds rates steady as inflation cools', ['t-fed']);
  const tweet = cand('x', 'xcancel.com', 'Breaking from our newsroom', ['t-other'], {
    sourceKind: 'xcancel',
    publisherUrl: null,
    publisherDomain: null,
    snippet: 'Read more: https://www.reuters.com/a',
  });
  assert.equal(storiesAreDuplicates(article, tweet), true);
});

test('storiesAreDuplicates: shared URL link', () => {
  const a = cand('a', 'one.com', 'Totally different words here', ['t-a']);
  const b = cand('b', 'two.com', 'Nothing alike whatsoever now', ['t-b'], {
    publisherUrl: 'https://one.com/a',
  });
  assert.equal(storiesAreDuplicates(a, b), true);
});

test('storiesAreDuplicates: cross-outlet similar titles need a shared topic', () => {
  const a = cand('a', 'reuters.com', 'Iran sanctions expanded by Treasury over drone program');
  const b = cand('b', 'apnews.com', 'Treasury expands Iran sanctions over drone program');
  assert.equal(storiesAreDuplicates(a, b), true);

  const noShared = { ...b, topicIds: ['t-other'] };
  assert.equal(storiesAreDuplicates(a, noShared), false);
});

test('storiesAreDuplicates: distinct stories on the same topic stay separate', () => {
  const sanctions = cand('a', 'reuters.com', 'Iran sanctions expanded by Treasury over drone program');
  const election = cand('b', 'apnews.com', 'Iran election turnout falls as reformists boycott vote');
  assert.equal(storiesAreDuplicates(sanctions, election), false);
});

test('seedOutletCount: distinct hosts of the addresses it was added with, at least 1', () => {
  const seed = (...urls: string[]) =>
    makeArticle({ sourceKind: 'manual', citations: urls.map((url) => ({ label: 'x', url })) });
  assert.equal(seedOutletCount(seed()), 1);
  assert.equal(seedOutletCount(seed('https://www.a.com/1', 'https://a.com/2', 'https://b.com/1')), 2);
});
