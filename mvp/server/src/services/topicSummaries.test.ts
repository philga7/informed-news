import assert from 'node:assert/strict';
import test from 'node:test';
import type { Topic } from '../types/topic.js';
import type { TriageRecord, TriageStore } from '../types/triage.js';
import { buildTopicSummaries } from './topicSummaries.js';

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

test('buildTopicSummaries: Brief order, shown from the section, newest added story', () => {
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
      record('scored', { status: 'kept', reason: null, topicIds: ['fed'], triagedAt: '2026-11-11T09:06:00.000Z' }),
      record('k1', { status: 'kept', reason: null, stage: 'manual', topicIds: ['fed'], triagedAt: '2026-11-10T09:06:00.000Z' }),
      record('k2', { status: 'kept', reason: null, stage: 'manual', topicIds: ['fed'], triagedAt: '2026-11-09T09:06:00.000Z' }),
    ]),
  });
  assert.deepEqual(summaries, [
    {
      topicId: 'iran',
      name: 'Iran war',
      level: 'core',
      shown: 3,
      lastNewAt: null,
      keywords: ['Iran', 'Hormuz'],
    },
    {
      topicId: 'fed',
      name: 'Fed & rates',
      level: 'watch',
      shown: 0,
      lastNewAt: '2026-11-10T09:06:00.000Z',
      keywords: ['FOMC', 'CPI'],
    },
    {
      topicId: 'other',
      name: 'Other',
      level: 'core',
      shown: 0,
      lastNewAt: null,
      keywords: [],
    },
  ]);
});

test('buildTopicSummaries: a desired topic with no level reads as core, as the Brief does', () => {
  const summaries = buildTopicSummaries({
    topics: [topic('x', { level: null })],
    sections: [],
    quiet: [],
    triage: store([]),
  });
  assert.equal(summaries[0]?.level, 'core');
});
