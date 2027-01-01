import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Article } from '../types/article.js';
import { mergeArticleOnUpsert } from './mergeArticleOnUpsert.js';

function article(overrides: Partial<Article> = {}): Article {
  return {
    id: 'abc123',
    title: 'Senate passes bill',
    sourceKind: 'cfp',
    canonicalUrl: 'https://citizenfreepress.com/item/1',
    citations: [{ label: 'CFP', url: 'https://citizenfreepress.com/item/1' }],
    publisherUrl: 'https://example.com/story',
    publisherDomain: 'example.com',
    handle: null,
    publishedAt: '2026-08-16T12:00:00.000Z',
    snippet: 'The Senate passed a bill today.',
    bodyText: null,
    bodyStatus: 'pending',
    publisherTitle: null,
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
    clusterId: null,
    fetchedAt: '2026-08-16T12:05:00.000Z',
    ...overrides,
  };
}

test('fetch placeholder keeps existing clusterId', () => {
  const existing = article({ clusterId: 'cluster-abc' });
  const incoming = article({
    clusterId: null,
    fetchedAt: '2026-08-16T13:00:00.000Z',
  });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.clusterId, 'cluster-abc');
});

test('new items default sourceTier to sensor', () => {
  const incoming = article({ fetchedAt: '2026-08-16T13:00:00.000Z' });
  const merged = mergeArticleOnUpsert(undefined, incoming, incoming.id);
  assert.equal(merged.sourceTier, 'sensor');
});

test('missing incoming sourceTier preserves existing', () => {
  const existing = article({ sourceTier: 'primary' });
  const incoming = article({ fetchedAt: '2026-08-16T13:00:00.000Z' });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.sourceTier, 'primary');
});

test('incoming sourceTier overwrites existing', () => {
  const existing = article({ sourceTier: 'primary' });
  const incoming = article({ sourceTier: 'sensor' });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.sourceTier, 'sensor');
});

test('CFP fetch placeholder preserves scraped body fields', () => {
  const existing = article({
    bodyText: 'Full publisher article text…',
    bodyStatus: 'ok',
    publisherTitle: 'Publisher headline',
  });
  const incoming = article({
    fetchedAt: '2026-08-16T13:00:00.000Z',
    bodyText: null,
    bodyStatus: 'pending',
    publisherTitle: null,
  });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.bodyText, existing.bodyText);
  assert.equal(merged.bodyStatus, 'ok');
  assert.equal(merged.publisherTitle, 'Publisher headline');
});

test('xcancel body write applies tweet text on upsert', () => {
  const existing = article({
    sourceKind: 'xcancel',
    snippet: 'Old tweet',
    bodyText: 'Old tweet',
    bodyStatus: 'not_applicable',
  });
  const incoming = article({
    sourceKind: 'xcancel',
    snippet: 'Updated tweet text',
    bodyText: 'Updated tweet text',
    bodyStatus: 'not_applicable',
    publisherTitle: null,
  });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.bodyText, 'Updated tweet text');
  assert.equal(merged.bodyStatus, 'not_applicable');
});

test('flaky unavailable does not wipe prior ok body', () => {
  const existing = article({
    bodyText: 'Full publisher article text…',
    bodyStatus: 'ok',
    publisherTitle: 'Publisher headline',
  });
  const incoming = article({
    bodyText: null,
    bodyStatus: 'unavailable',
    publisherTitle: null,
    fetchedAt: '2026-08-16T13:00:00.000Z',
  });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.bodyStatus, 'ok');
  assert.equal(merged.bodyText, existing.bodyText);
  assert.equal(merged.publisherTitle, 'Publisher headline');
});

test('blocked scrape overwrites prior ok body', () => {
  const existing = article({
    bodyText: 'Full publisher article text…',
    bodyStatus: 'ok',
    publisherTitle: 'Publisher headline',
  });
  const incoming = article({
    bodyText: null,
    bodyStatus: 'blocked',
    publisherTitle: 'Publisher headline',
  });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.bodyStatus, 'blocked');
  assert.equal(merged.bodyText, null);
});

test('unchanged refetch preserves existing image when incoming has none', () => {
  const existing = article({
    imageUrl: 'https://images.example.com/hero.jpg',
    imageCaption: 'Hero image',
    imageCredit: 'example.com',
  });
  const incoming = article({
    fetchedAt: '2026-08-16T13:00:00.000Z',
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
  });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.imageUrl, 'https://images.example.com/hero.jpg');
  assert.equal(merged.imageCaption, 'Hero image');
  assert.equal(merged.imageCredit, 'example.com');
});

test('incoming non-null imageUrl overwrites existing image fields', () => {
  const existing = article({
    imageUrl: 'https://images.example.com/old.jpg',
    imageCaption: 'Old caption',
    imageCredit: 'example.com',
  });
  const incoming = article({
    imageUrl: 'https://cdn.example.com/new.jpg',
    imageCaption: null,
    imageCredit: 'publisher.example.com',
  });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.imageUrl, 'https://cdn.example.com/new.jpg');
  assert.equal(merged.imageCaption, null);
  assert.equal(merged.imageCredit, 'publisher.example.com');
});

test('changed snippet does not preserve existing image when incoming has none', () => {
  const existing = article({
    snippet: 'Original snippet',
    imageUrl: 'https://images.example.com/hero.jpg',
  });
  const incoming = article({
    snippet: 'Updated snippet from RSS',
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
  });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.equal(merged.imageUrl, null);
  assert.equal(merged.imageCaption, null);
  assert.equal(merged.imageCredit, null);
});

test('a newly scraped body is taken, with its status', () => {
  const body = 'Full publisher article with enough detail.';
  const merged = mergeArticleOnUpsert(
    article(),
    article({ bodyText: body, bodyStatus: 'ok', publisherTitle: 'Publisher headline' }),
    'abc123',
  );
  assert.equal(merged.bodyText, body);
  assert.equal(merged.bodyStatus, 'ok');
  assert.equal(merged.publisherTitle, 'Publisher headline');
});

test('an xcancel row takes its post text as the body', () => {
  const post = { sourceKind: 'xcancel', snippet: 'Tweet text here' } as const;
  const merged = mergeArticleOnUpsert(
    article(post),
    article({ ...post, bodyText: 'Tweet text here', bodyStatus: 'not_applicable' }),
    'abc123',
  );
  assert.equal(merged.bodyText, 'Tweet text here');
  assert.equal(merged.bodyStatus, 'not_applicable');
});

test('a refetch takes the incoming title, publisher link and fetch time', () => {
  const fresh = {
    title: 'Senate passes bill, House next',
    publisherUrl: 'https://example.com/story-2',
    fetchedAt: '2026-08-16T13:00:00.000Z',
  };
  const merged = mergeArticleOnUpsert(article(), article(fresh), 'abc123');
  assert.equal(merged.title, fresh.title);
  assert.equal(merged.publisherUrl, fresh.publisherUrl);
  assert.equal(merged.fetchedAt, fresh.fetchedAt);
});

test('CFP re-upsert keeps topic search provenance from the existing row', () => {
  const existing = article({
    topicIds: ['iran'],
    searchProviders: ['google_news'],
    googleNewsUrl: 'https://news.google.com/rss/articles/CBMiXyz',
  });
  const incoming = article({ fetchedAt: '2026-08-16T13:00:00.000Z' });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.deepEqual(merged.topicIds, ['iran']);
  assert.deepEqual(merged.searchProviders, ['google_news']);
  assert.equal(merged.googleNewsUrl, 'https://news.google.com/rss/articles/CBMiXyz');
});

test('topic search upsert unions and dedupes topicIds and searchProviders', () => {
  const existing = article({
    topicIds: ['iran', 'nuclear'],
    searchProviders: ['google_news'],
  });
  const incoming = article({
    topicIds: ['nuclear', 'sanctions'],
    searchProviders: ['searxng', 'google_news'],
  });
  const merged = mergeArticleOnUpsert(existing, incoming, existing.id);
  assert.deepEqual(merged.topicIds, ['iran', 'nuclear', 'sanctions']);
  assert.deepEqual(merged.searchProviders, ['google_news', 'searxng']);
});

test('incoming string googleNewsUrl wins; incoming null keeps existing', () => {
  const existing = article({ googleNewsUrl: 'https://news.google.com/rss/articles/Old' });
  const fromGoogle = mergeArticleOnUpsert(
    existing,
    article({ googleNewsUrl: 'https://news.google.com/rss/articles/New' }),
    existing.id,
  );
  assert.equal(fromGoogle.googleNewsUrl, 'https://news.google.com/rss/articles/New');
  const fromSearx = mergeArticleOnUpsert(
    existing,
    article({ googleNewsUrl: null }),
    existing.id,
  );
  assert.equal(fromSearx.googleNewsUrl, 'https://news.google.com/rss/articles/Old');
});

test('searchSeenAt keeps the later of existing and incoming', () => {
  const existing = article({ searchSeenAt: '2026-10-09T00:00:00.000Z' });
  assert.equal(
    mergeArticleOnUpsert(existing, article(), existing.id).searchSeenAt,
    '2026-10-09T00:00:00.000Z',
  );
  assert.equal(
    mergeArticleOnUpsert(existing, article({ searchSeenAt: '2026-10-01T00:00:00.000Z' }), existing.id)
      .searchSeenAt,
    '2026-10-09T00:00:00.000Z',
  );
  assert.equal(
    mergeArticleOnUpsert(existing, article({ searchSeenAt: '2026-10-10T00:00:00.000Z' }), existing.id)
      .searchSeenAt,
    '2026-10-10T00:00:00.000Z',
  );
});

test('merge without provenance on either side adds no topic search keys', () => {
  const merged = mergeArticleOnUpsert(article(), article(), 'abc123');
  assert.equal('topicIds' in merged, false);
  assert.equal('searchProviders' in merged, false);
  assert.equal('googleNewsUrl' in merged, false);
  assert.equal('searchSeenAt' in merged, false);
});

test('no existing row keeps incoming topic search fields as-is', () => {
  const incoming = article({
    sourceKind: 'search',
    topicIds: ['iran'],
    searchProviders: ['searxng'],
    googleNewsUrl: null,
  });
  const merged = mergeArticleOnUpsert(undefined, incoming, incoming.id);
  assert.deepEqual(merged.topicIds, ['iran']);
  assert.deepEqual(merged.searchProviders, ['searxng']);
  assert.equal(merged.googleNewsUrl, null);
});
