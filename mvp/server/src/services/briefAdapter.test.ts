import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  OWNED_BATCH_ID,
  OWNED_CATEGORY_NAME,
  OWNED_CATEGORY_SLUG,
  OWNED_CATEGORY_UUID,
  buildBriefOverview,
  buildTopicBriefBatchInfo,
  buildTopicBriefCategoriesResponse,
  buildTopicBriefStoriesResponse,
  topicBriefToKiteStories,
} from './briefAdapter.js';
import type { RefreshRun } from '../types/brief.js';
import type { BriefStory, TopicBrief } from './topicBrief.js';

function briefStory(
  articleId: string,
  overrides: Partial<BriefStory> = {},
): BriefStory {
  return {
    articleId,
    topicId: 't1',
    rank: 1,
    more: false,
    title: `Headline ${articleId}`,
    link: `https://${articleId}.example.com/story`,
    domain: `${articleId}.example.com`,
    publisherDomain: `${articleId}.example.com`,
    publishedAt: '2026-09-30T10:00:00.000Z',
    fetchedAt: '2026-09-30T10:05:00.000Z',
    outletCount: 1,
    ...overrides,
  };
}

const CORE = { id: 't1', name: 'Iran', level: 'core' as const };
const WATCH = { id: 't2', name: 'Gas prices', level: 'watch' as const };

function topicBrief(): TopicBrief {
  return {
    boundaryAt: null,
    sections: [
      {
        topic: CORE,
        stories: [
          briefStory('a1', { outletCount: 3 }),
          briefStory('a2', { rank: 2 }),
          briefStory('a3', { rank: 3 }),
          briefStory('a4', { rank: 4, more: true }),
        ],
      },
      {
        topic: WATCH,
        stories: [briefStory('b1', { topicId: 't2' })],
      },
    ],
    quiet: [{ id: 't3', name: 'Palantir', level: 'watch' }],
  };
}

function refreshRun(completedAt: string, ok = true): RefreshRun {
  return { trigger: 'timer', startedAt: completedAt, completedAt, ok, error: ok ? null : 'CFP down' };
}

test('owned category is named Brief (slug stays world)', () => {
  assert.equal(OWNED_CATEGORY_SLUG, 'world');
  assert.equal(OWNED_CATEGORY_NAME, 'Brief');
});

test('topicBriefToKiteStories maps Brief order, cluster numbers, fields and glue', () => {
  const stories = topicBriefToKiteStories(topicBrief());
  assert.deepEqual(
    stories.map((s) => [s.id, s.cluster_number, s.informed_topic_id]),
    [
      ['a1', 1, 't1'],
      ['a2', 2, 't1'],
      ['a3', 3, 't1'],
      ['a4', 4, 't1'],
      ['b1', 5, 't2'],
    ],
  );

  const a1 = stories[0]!;
  assert.equal(a1.membership_key, 'a1');
  // NEWS-97: card label is the topic name, never the owned-category slug "world"/"WORLD".
  assert.equal(a1.category, 'Iran');
  assert.notEqual(a1.category.toLowerCase(), OWNED_CATEGORY_SLUG);
  assert.equal(a1.title, 'Headline a1');
  assert.deepEqual(a1.articles, [
    {
      title: 'Headline a1',
      link: 'https://a1.example.com/story',
      domain: 'a1.example.com',
      date: '2026-09-30T10:00:00.000Z',
    },
  ]);
  assert.deepEqual(a1.domains, [{ name: 'a1.example.com' }]);
  assert.equal(a1.informed_added_by_you, true);
  assert.equal(a1.informed_article_id, 'a1');
  assert.equal(a1.informed_topic_name, 'Iran');
  assert.equal(a1.category, a1.informed_topic_name);
  assert.equal(a1.informed_more, false);
  assert.equal(a1.informed_outlet_count, 3);
  assert.equal(a1.informed_publisher_domain, 'a1.example.com');

  const [, , , a4, b1] = stories;
  assert.equal(a4!.informed_more, true);
  assert.equal(b1!.informed_topic_name, 'Gas prices');
  assert.equal(b1!.category, 'Gas prices');
  // NEWS-572: no summary, full story, citation mark or scoring label on any card.
  const text = JSON.stringify(stories);
  for (const gone of ['summary', 'talking_points', 'timeline', 'perspectives', 'quote', 'primary_image', 'labels', 'citation']) {
    assert.equal(text.includes(gone), false, gone);
  }
});

test('topicBriefToKiteStories omits informed_publisher_domain when the story has none', () => {
  const brief: TopicBrief = {
    boundaryAt: null,
    sections: [{ topic: CORE, stories: [briefStory('nodomain', { publisherDomain: null })] }],
    quiet: [],
  };
  const [story] = topicBriefToKiteStories(brief);
  assert.ok(story);
  assert.equal('informed_publisher_domain' in story, false);
});

test('topicBriefToKiteStories omits informed_publisher_domain when the domain is not hostname-like', () => {
  const brief: TopicBrief = {
    boundaryAt: null,
    sections: [
      {
        topic: CORE,
        stories: [
          briefStory('dotless', { publisherDomain: 'localhost' }),
          briefStory('abbrev', { publisherDomain: 'u.s.' }),
          briefStory('bbc', { publisherDomain: 'bbc.co.uk' }),
        ],
      },
    ],
    quiet: [],
  };
  const [dotless, abbrev, bbc] = topicBriefToKiteStories(brief);
  assert.equal('informed_publisher_domain' in dotless!, false);
  assert.equal('informed_publisher_domain' in abbrev!, false);
  assert.equal(bbc!.informed_publisher_domain, 'bbc.co.uk');
});

test('topic Brief categories/stories/batch responses: one world "Brief" category, all stories', () => {
  const now = new Date('2026-09-30T12:00:00.000Z');
  const lastSuccess = refreshRun('2026-09-30T11:00:00.000Z');
  const brief = topicBrief();

  const categories = buildTopicBriefCategoriesResponse(brief, { now, lastSuccess });
  assert.equal(categories.batchId, OWNED_BATCH_ID);
  assert.equal(categories.categories.length, 1);
  assert.equal(categories.categories[0]!.id, OWNED_CATEGORY_UUID);
  assert.equal(categories.categories[0]!.categoryId, 'world');
  assert.equal(categories.categories[0]!.categoryName, 'Brief');
  assert.equal(categories.categories[0]!.clusterCount, 5);
  assert.equal(categories.categories[0]!.timestamp, Date.parse(lastSuccess.completedAt) / 1000);

  const stories = buildTopicBriefStoriesResponse(brief, 'world', { now, lastSuccess });
  assert.ok(stories);
  assert.equal(stories!.categoryId, OWNED_CATEGORY_UUID);
  assert.equal(stories!.categoryName, 'Brief');
  assert.equal(stories!.stories.length, 5);
  assert.equal(stories!.totalStories, 5);
  assert.equal(stories!.timestamp, Date.parse(lastSuccess.completedAt) / 1000);
  assert.ok(buildTopicBriefStoriesResponse(brief, OWNED_CATEGORY_UUID, { now }));
  assert.ok(buildTopicBriefStoriesResponse(brief, 'latest', { now }));
  assert.equal(buildTopicBriefStoriesResponse(brief, 'sports', { now }), null);

  const noRefresh = buildTopicBriefStoriesResponse(brief, 'world', { now, lastSuccess: null });
  assert.equal(noRefresh!.timestamp, now.getTime() / 1000);

  const batch = buildTopicBriefBatchInfo(brief, now);
  assert.equal(batch.id, OWNED_BATCH_ID);
  assert.equal(batch.totalReadCount, 5);
});

test('topic Brief with no stories → zero stories, category still world / Brief', () => {
  const empty: TopicBrief = { boundaryAt: null, sections: [], quiet: [] };
  const categories = buildTopicBriefCategoriesResponse(empty);
  assert.equal(categories.categories[0]!.categoryId, 'world');
  assert.equal(categories.categories[0]!.categoryName, 'Brief');
  assert.equal(categories.categories[0]!.clusterCount, 0);
  assert.deepEqual(buildTopicBriefStoriesResponse(empty, 'world')!.stories, []);
});

test('buildBriefOverview: sections with More split, quiet, and a notice only for an unreadable store', () => {
  const overview = buildBriefOverview({ brief: topicBrief() });
  assert.deepEqual(overview, {
    ok: true,
    notices: [],
    sections: [
      { topicId: 't1', name: 'Iran', level: 'core', storyIds: ['a1', 'a2', 'a3'], moreIds: ['a4'] },
      { topicId: 't2', name: 'Gas prices', level: 'watch', storyIds: ['b1'], moreIds: [] },
    ],
    quiet: [{ id: 't3', name: 'Palantir', level: 'watch' }],
  });
  assert.deepEqual(buildBriefOverview({ brief: topicBrief(), degraded: ['seen'] }).notices, [
    'Read history unavailable (brief-seen.json unreadable)',
  ]);
});
