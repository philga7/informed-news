import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MuteRule } from '../store/muteRulesStore.js';
import type { Article } from '../types/article.js';
import type {
  BriefSeenStore,
  RefreshMeta,
  RefreshRun,
} from '../types/brief.js';
import type { Topic } from '../types/topic.js';
import type { TriageRecord, TriageStore } from '../types/triage.js';
import {
  composeTopicBrief,
  markBriefSeen,
  type ComposeTopicBriefInput,
} from './topicBrief.js';

const NOW = new Date('2026-09-30T12:00:00.000Z');
const HOURS_AGO = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const BOUNDARY = HOURS_AGO(2);

function makeTopic(id: string, overrides: Partial<Topic> = {}): Topic {
  return {
    id,
    name: id.toUpperCase(),
    kind: 'desired',
    level: 'core',
    description: '',
    keywords: [],
    searchQuery: id,
    sections: [],
    notes: '',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeArticle(id: string, overrides: Partial<Article> = {}): Article {
  return {
    id,
    title: `Headline ${id}`,
    sourceKind: 'rss',
    canonicalUrl: `https://cfp.example/${id}`,
    citations: [],
    publisherUrl: `https://${id}.example.com/story`,
    publisherDomain: `${id}.example.com`,
    handle: null,
    publishedAt: HOURS_AGO(1),
    snippet: '',
    bodyText: null,
    bodyStatus: 'unavailable',
    publisherTitle: null,
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
    clusterId: null,
    fetchedAt: HOURS_AGO(1),
    classification: null,
    classifiedAt: null,
    classifyError: null,
    ...overrides,
  };
}

function kept(id: string, topicIds: string[], overrides: Partial<TriageRecord> = {}): TriageRecord {
  return {
    articleId: id,
    status: 'kept',
    reason: null,
    stage: 'manual',
    final: true,
    topicIds,
    labels: [],
    duplicateOf: null,
    memberIds: [],
    outletCount: 1,
    significance: 1,
    bodyChecked: false,
    jevCalls: 1,
    triagedAt: HOURS_AGO(1),
    ...overrides,
  };
}

function duplicate(id: string, of: string): TriageRecord {
  return kept(id, [], {
    status: 'dropped',
    reason: 'duplicate',
    stage: 'dedupe',
    duplicateOf: of,
    outletCount: null,
    significance: null,
  });
}

function triageOf(...records: TriageRecord[]): TriageStore {
  return { records: Object.fromEntries(records.map((r) => [r.articleId, r])), updatedAt: null };
}

function run(startedAt: string): RefreshRun {
  return { trigger: 'manual', startedAt, completedAt: startedAt, ok: true, error: null };
}

const EMPTY_SEEN: BriefSeenStore = { seen: {}, updatedAt: null };
const REFRESH: RefreshMeta = { last: run(BOUNDARY), lastSuccess: run(BOUNDARY) };

function compose(overrides: Partial<ComposeTopicBriefInput>) {
  return composeTopicBrief({
    topics: [],
    muteRules: [],
    articles: [],
    triage: triageOf(),
    seen: EMPTY_SEEN,
    refresh: REFRESH,
    now: NOW,
    ...overrides,
  });
}

function sectionIds(brief: ReturnType<typeof compose>): Record<string, string[]> {
  return Object.fromEntries(
    brief.sections.map((s) => [s.topic.id, s.stories.map((story) => story.articleId)]),
  );
}

test('sections: Core before Watch in topics-store order; undesired topics never form sections', () => {
  const topics = [
    makeTopic('w1', { level: 'watch' }),
    makeTopic('c1'),
    makeTopic('u1', { kind: 'undesired', level: null }),
    makeTopic('w2', { level: 'watch' }),
    makeTopic('c2'),
  ];
  const ids = ['w1', 'c1', 'w2', 'c2', 'u1'];
  const brief = compose({
    topics,
    articles: ids.map((id) => makeArticle(`a-${id}`)),
    triage: triageOf(...ids.map((id) => kept(`a-${id}`, [id]))),
  });
  assert.deepEqual(
    brief.sections.map((s) => [s.topic.id, s.topic.level]),
    [
      ['c1', 'core'],
      ['c2', 'core'],
      ['w1', 'watch'],
      ['w2', 'watch'],
    ],
  );
  assert.equal(brief.sections[0]!.topic.name, 'C1');
});

test('a story appears once, under its first desired topic in section order', () => {
  const topics = [makeTopic('w1', { level: 'watch' }), makeTopic('c1'), makeTopic('c2')];
  const brief = compose({
    topics,
    articles: [makeArticle('a1')],
    triage: triageOf(kept('a1', ['w1', 'c2', 'c1'])),
  });
  assert.deepEqual(sectionIds(brief), { c1: ['a1'] });
  assert.equal(brief.sections[0]!.stories[0]!.topicId, 'c1');
});

test('deleted or undesired topics are ignored; records with no desired topic are not shown', () => {
  const topics = [makeTopic('c1'), makeTopic('u1', { kind: 'undesired' })];
  const brief = compose({
    topics,
    articles: [makeArticle('a1'), makeArticle('a2'), makeArticle('a3')],
    triage: triageOf(
      kept('a1', ['gone', 'c1']),
      kept('a2', ['gone']),
      kept('a3', ['u1']),
    ),
  });
  assert.deepEqual(sectionIds(brief), { c1: ['a1'] });
});

test('only kept records with an in-window article are shown', () => {
  const brief = compose({
    topics: [makeTopic('c1')],
    articles: [
      makeArticle('fresh'),
      makeArticle('old', { publishedAt: HOURS_AGO(49) }),
      makeArticle('fetched', { publishedAt: null, fetchedAt: HOURS_AGO(3) }),
      makeArticle('dropped'),
    ],
    triage: triageOf(
      kept('fresh', ['c1']),
      kept('old', ['c1']),
      kept('fetched', ['c1']),
      kept('missing', ['c1']),
      duplicate('dropped', 'fresh'),
    ),
  });
  assert.deepEqual(sectionIds(brief), { c1: ['fresh', 'fetched'] });
});

test('newly muted stories are hidden (mute rule and undesired keyword)', () => {
  const muteRules: MuteRule[] = [
    { id: 'm1', keyword: 'celebrity', source: null, createdAt: '2026-09-01T00:00:00.000Z' },
  ];
  const topics = [
    makeTopic('c1'),
    makeTopic('u1', { kind: 'undesired', level: null, name: 'Sports', keywords: ['football'] }),
  ];
  const brief = compose({
    topics,
    muteRules,
    articles: [
      makeArticle('a1', { title: 'Celebrity attends summit' }),
      makeArticle('a2', { title: 'Football match postponed' }),
      makeArticle('a3', { title: 'Council passes budget' }),
    ],
    triage: triageOf(kept('a1', ['c1']), kept('a2', ['c1']), kept('a3', ['c1'])),
  });
  assert.deepEqual(sectionIds(brief), { c1: ['a3'] });
});

test('seen hiding: read before the last cleanup hidden, read after it still shown', () => {
  const seen: BriefSeenStore = {
    seen: {
      before: { seenAt: HOURS_AGO(3), outletCount: 1, significance: 1 },
      after: { seenAt: HOURS_AGO(1), outletCount: 1, significance: 1 },
    },
    updatedAt: null,
  };
  const ids = ['before', 'after', 'unread'];
  const brief = compose({
    topics: [makeTopic('c1')],
    seen,
    articles: ids.map((id) => makeArticle(id)),
    triage: triageOf(
      kept('before', ['c1']),
      kept('after', ['c1']),
      kept('unread', ['c1']),
    ),
  });
  assert.equal(brief.boundaryAt, BOUNDARY);
  assert.deepEqual(new Set(sectionIds(brief).c1), new Set(['after', 'unread']));
});

test('no successful refresh → nothing hidden as seen', () => {
  const seen: BriefSeenStore = {
    seen: { a1: { seenAt: HOURS_AGO(30), outletCount: 1, significance: 1 } },
    updatedAt: null,
  };
  const base = {
    topics: [makeTopic('c1')],
    seen,
    articles: [makeArticle('a1')],
    triage: triageOf(kept('a1', ['c1'])),
  };
  const noSuccess = compose({ ...base, refresh: { last: null, lastSuccess: null } });
  assert.equal(noSuccess.boundaryAt, null);
  assert.deepEqual(sectionIds(noSuccess), { c1: ['a1'] });
  assert.deepEqual(sectionIds(compose({ ...base, refresh: null })), { c1: ['a1'] });
  assert.deepEqual(sectionIds(compose(base)), {});
});

test('order within a section: newest first, then id; an unknown outlet count reads as 1', () => {
  const brief = compose({
    topics: [makeTopic('c1')],
    articles: [
      makeArticle('older', { publishedAt: HOURS_AGO(5) }),
      makeArticle('b-newer', { publishedAt: HOURS_AGO(2) }),
      makeArticle('a-newer', { publishedAt: HOURS_AGO(2) }),
      makeArticle('undated', { publishedAt: null, fetchedAt: HOURS_AGO(1) }),
    ],
    triage: triageOf(
      kept('older', ['c1'], { significance: 2, outletCount: 9 }),
      kept('b-newer', ['c1']),
      kept('a-newer', ['c1']),
      kept('undated', ['c1'], { outletCount: null }),
    ),
  });
  assert.deepEqual(sectionIds(brief).c1, ['undated', 'a-newer', 'b-newer', 'older']);
  assert.equal(brief.sections[0]!.stories[0]!.outletCount, 1);
});

test('NEWS-572: a story the retired topic scoring kept is never shown, however it scored', () => {
  const brief = compose({
    topics: [makeTopic('c1')],
    articles: ['headline', 'body', 'added'].map((id) => makeArticle(id)),
    triage: triageOf(
      kept('headline', ['c1'], { stage: 'headline', significance: 2, outletCount: 9 }),
      kept('body', ['c1'], { stage: 'body', significance: 2, bodyChecked: true }),
      kept('added', ['c1']),
    ),
  });
  assert.deepEqual(sectionIds(brief), { c1: ['added'] });
});

test('`more` is set after the top 3; ranks are 1-based', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const brief = compose({
    topics: [makeTopic('c1')],
    articles: ids.map((id) => makeArticle(id)),
    triage: triageOf(...ids.map((id, i) => kept(id, ['c1'], { significance: i }))),
  });
  const stories = brief.sections[0]!.stories;
  assert.deepEqual(
    stories.map((s) => [s.articleId, s.rank, s.more]),
    [
      ['a', 1, false],
      ['b', 2, false],
      ['c', 3, false],
      ['d', 4, true],
      ['e', 5, true],
    ],
  );
});

test('quiet line: desired topics with no visible story, Core first then Watch', () => {
  const topics = [
    makeTopic('w1', { level: 'watch' }),
    makeTopic('c1'),
    makeTopic('c2'),
    makeTopic('w2', { level: 'watch' }),
    makeTopic('u1', { kind: 'undesired' }),
  ];
  const brief = compose({
    topics,
    articles: [makeArticle('a1')],
    triage: triageOf(kept('a1', ['c2'])),
  });
  assert.deepEqual(
    brief.quiet.map((t) => [t.id, t.level]),
    [
      ['c1', 'core'],
      ['w1', 'watch'],
      ['w2', 'watch'],
    ],
  );
});

test('story fields: link, domain, outletCount', () => {
  const brief = compose({
    topics: [makeTopic('c1')],
    articles: [
      makeArticle('a1', {
        publisherUrl: null,
        publisherDomain: null,
        canonicalUrl: 'https://www.cfp.example/item/1',
      }),
    ],
    triage: triageOf(kept('a1', ['c1'], { outletCount: 3 })),
  });
  const story = brief.sections[0]!.stories[0]!;
  assert.equal(story.link, 'https://www.cfp.example/item/1');
  assert.equal(story.domain, 'cfp.example');
  assert.equal(story.publisherDomain, null);
  assert.equal(story.outletCount, 3);
  assert.equal(story.title, 'Headline a1');
});

test('story publisherDomain: kept article publisherDomain, normalized', () => {
  const brief = compose({
    topics: [makeTopic('c1')],
    articles: [makeArticle('a1', { publisherDomain: ' WWW.News.Example.com ' })],
    triage: triageOf(kept('a1', ['c1'])),
  });
  assert.equal(brief.sections[0]!.stories[0]!.publisherDomain, 'news.example.com');
});

test('markBriefSeen snapshots kept records, ignores unknown ids, prunes old and no-longer-kept entries', () => {
  const DAYS_AGO = (d: number) => HOURS_AGO(d * 24);
  const seen: BriefSeenStore = {
    seen: {
      recent: { seenAt: DAYS_AGO(6), outletCount: 1, significance: 1 },
      old: { seenAt: DAYS_AGO(8), outletCount: 1, significance: 1 },
      dropped: { seenAt: DAYS_AGO(1), outletCount: 1, significance: 1 },
      gone: { seenAt: DAYS_AGO(1), outletCount: 1, significance: 1 },
      reread: { seenAt: DAYS_AGO(3), outletCount: 1, significance: 0.5 },
    },
    updatedAt: DAYS_AGO(1),
  };
  const triage = triageOf(
    kept('recent', ['c1']),
    kept('old', ['c1']),
    duplicate('dropped', 'recent'),
    kept('reread', ['c1'], { outletCount: 4, significance: 1.5 }),
    kept('fresh', ['c1'], { outletCount: null, significance: null }),
  );

  const { store, recorded } = markBriefSeen({
    seen,
    triage,
    articleIds: ['fresh', 'reread', 'unknown', 'dropped', 'fresh'],
    now: NOW,
  });

  assert.equal(recorded, 2);
  assert.equal(store.updatedAt, NOW.toISOString());
  assert.deepEqual(store.seen, {
    recent: seen.seen.recent,
    reread: { seenAt: NOW.toISOString(), outletCount: 4, significance: 1.5 },
    fresh: { seenAt: NOW.toISOString(), outletCount: null, significance: null },
  });
  assert.equal(seen.seen.old !== undefined, true, 'input store is not mutated');
});
