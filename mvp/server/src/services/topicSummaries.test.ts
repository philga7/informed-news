import assert from 'node:assert/strict';
import test from 'node:test';
import type { Topic } from '../types/topic.js';
import type { TriageRecord, TriageStore } from '../types/triage.js';
import { buildTopicSummaries } from './topicSummaries.js';

const NOW = new Date('2026-11-12T22:00:00.000Z');

function topic(id: string, fields: Partial<Topic> = {}): Topic {
  return {
    id,
    name: id,
    kind: 'desired',
    level: 'core',
    description: '',
    keywords: [],
    searchQuery: '',
    sections: [],
    notes: '',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...fields,
  };
}

function record(articleId: string, fields: Partial<TriageRecord>): TriageRecord {
  return {
    articleId,
    status: 'dropped',
    reason: 'off_topic',
    stage: 'keyword',
    final: true,
    topicIds: [],
    labels: [],
    duplicateOf: null,
    memberIds: [],
    outletCount: null,
    significance: null,
    bodyChecked: false,
    jevCalls: 0,
    triagedAt: '2026-11-12T20:00:00.000Z',
    ...fields,
  };
}

function store(records: TriageRecord[]): TriageStore {
  return { records: Object.fromEntries(records.map((r) => [r.articleId, r])), updatedAt: null };
}

test('buildTopicSummaries: Brief order, shown from the section, filtered out in the 48-hour window', () => {
  const summaries = buildTopicSummaries({
    topics: [
      topic('fed', { name: 'Fed & rates', level: 'watch', keywords: ['FOMC', 'CPI'] }),
      topic('iran', { name: 'Iran war', keywords: ['Iran', 'Hormuz'] }),
      topic('spam', { name: 'Spam', kind: 'undesired', level: null }),
      topic('other', { name: 'Other' }),
    ],
    sections: [{ topicId: 'iran', storyIds: ['a', 'b'], moreIds: ['c'] }],
    quiet: [{ id: 'fed' }],
    triage: store([
      record('d1', { topicIds: ['iran'] }),
      record('d2', { topicIds: ['iran', 'fed'] }),
      record('d3', { topicIds: ['iran'], triagedAt: '2026-11-10T21:59:00.000Z' }),
      record('d4', { topicIds: [] }),
      record('k1', { status: 'kept', reason: null, topicIds: ['fed'], triagedAt: '2026-11-10T09:06:00.000Z' }),
      record('k2', { status: 'kept', reason: null, topicIds: ['fed'], triagedAt: '2026-11-09T09:06:00.000Z' }),
    ]),
    signedIn: true,
    now: NOW,
  });
  assert.deepEqual(summaries, [
    {
      topicId: 'iran',
      name: 'Iran war',
      level: 'core',
      shown: 3,
      filteredOut: 2,
      lastNewAt: null,
      keywords: ['Iran', 'Hormuz'],
    },
    {
      topicId: 'fed',
      name: 'Fed & rates',
      level: 'watch',
      shown: 0,
      filteredOut: 1,
      lastNewAt: '2026-11-10T09:06:00.000Z',
      keywords: ['FOMC', 'CPI'],
    },
    {
      topicId: 'other',
      name: 'Other',
      level: 'core',
      shown: 0,
      filteredOut: 0,
      lastNewAt: null,
      keywords: [],
    },
  ]);
});

test('buildTopicSummaries: signed out gets no keywords', () => {
  const summaries = buildTopicSummaries({
    topics: [topic('iran', { keywords: ['Iran'] })],
    sections: [],
    quiet: [],
    triage: store([]),
    signedIn: false,
    now: NOW,
  });
  assert.deepEqual(summaries.map((s) => s.keywords), [[]]);
});

test('buildTopicSummaries: a desired topic with no level reads as core, as the Brief does, and a drop counts once per topic', () => {
  const summaries = buildTopicSummaries({
    topics: [topic('x', { level: null })],
    sections: [],
    quiet: [],
    triage: store([record('d1', { topicIds: ['x', 'x'] }), record('bad', { topicIds: ['x'], triagedAt: 'nope' })]),
    signedIn: true,
    now: NOW,
  });
  assert.equal(summaries[0]?.level, 'core');
  assert.equal(summaries[0]?.filteredOut, 1);
});
