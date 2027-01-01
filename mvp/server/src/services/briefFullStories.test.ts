import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ON_DEMAND_OLLAMA_RETRIES, ON_DEMAND_OLLAMA_TIMEOUT_MS } from './briefConfig.js';
import type { Article, StoreMeta } from '../types/article.js';
import type { BriefFullStoryRecord, BriefFullStoriesStore } from '../types/briefFullStory.js';
import type { BriefSeenStore, BriefSummariesStore, RefreshRun } from '../types/brief.js';
import type { Topic } from '../types/topic.js';
import type { TriageRecord, TriageStore } from '../types/triage.js';
import { enrichFullStory, FULL_STORY_PARSE_ERROR } from './briefFullStoryEnrichment.js';
import {
  createFullStoryOnDemandLimiter,
  generateFullStory,
  generateRefreshFullStories,
  mergeLivingFullStory,
  sourceHashForMembers,
  type BriefFullStoryDeps,
} from './briefFullStories.js';

const NOW = new Date('2026-10-01T12:00:00.000Z');
const ISO = '2026-10-01T11:00:00.000Z';

function article(id: string, overrides: Partial<Article> = {}): Article {
  return {
    id,
    title: `Headline ${id}`,
    sourceKind: 'rss',
    canonicalUrl: `https://example.com/${id}`,
    citations: [],
    publisherUrl: `https://${id}.example.com/story`,
    publisherDomain: `${id}.example.com`,
    handle: null,
    publishedAt: ISO,
    snippet: 'A sufficiently long snippet is available when the publisher body is unavailable for this story.',
    bodyText: `Publisher body for ${id}.`,
    bodyStatus: 'ok',
    publisherTitle: null,
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
    clusterId: null,
    fetchedAt: ISO,
    ...overrides,
  };
}

function kept(id: string, memberIds: string[] = []): TriageRecord {
  return {
    articleId: id,
    status: 'kept',
    reason: null,
    stage: 'headline',
    final: true,
    topicIds: ['topic'],
    labels: [],
    duplicateOf: null,
    memberIds,
    outletCount: 2,
    significance: 1.5,
    bodyChecked: true,
    jevCalls: 1,
    triagedAt: ISO,
  };
}

function duplicate(id: string): TriageRecord {
  return {
    ...kept(id),
    status: 'dropped',
    reason: 'duplicate',
    topicIds: [],
    duplicateOf: 'main',
    memberIds: [],
  };
}

function topic(sections: Topic['sections'] = ['business', 'map']): Topic {
  return {
    id: 'topic',
    name: 'Topic',
    kind: 'desired',
    level: 'core',
    description: '',
    keywords: [],
    searchQuery: 'topic',
    sections,
    notes: '',
    createdAt: ISO,
    updatedAt: ISO,
  };
}

function refresh(): RefreshRun {
  return { trigger: 'manual', startedAt: ISO, completedAt: ISO, ok: true, error: null };
}

type Harness = {
  deps: BriefFullStoryDeps;
  calls: number;
  puts: BriefFullStoryRecord[];
  store: BriefFullStoriesStore;
};

function harness(
  articles: Article[] = [article('main'), article('duplicate')],
  records: TriageRecord[] = [kept('main', ['duplicate']), duplicate('duplicate')],
  override: Partial<BriefFullStoryDeps> = {},
): Harness {
  const store: BriefFullStoriesStore = { fullStories: {}, updatedAt: null };
  const puts: BriefFullStoryRecord[] = [];
  let calls = 0;
  const triage: TriageStore = {
    records: Object.fromEntries(records.map((record) => [record.articleId, record])),
    updatedAt: null,
  };
  const deps: BriefFullStoryDeps = {
    readTopics: async () => ({ topics: [topic()] }),
    readMuteRules: async () => ({ rules: [] }),
    readArticles: async () => articles,
    readTriage: async () => triage,
    readBriefSeen: async (): Promise<BriefSeenStore> => ({ seen: {}, updatedAt: null }),
    readBriefSummaries: async (): Promise<BriefSummariesStore> => ({ summaries: {}, updatedAt: null }),
    readMeta: async (): Promise<StoreMeta> => ({
      lastFetchAt: null,
      lastError: null,
      refresh: { last: refresh(), lastSuccess: refresh() },
    }),
    readBriefFullStories: async () => store,
    putBriefFullStories: async (next) => {
      for (const record of next) {
        puts.push(record);
        store.fullStories[record.articleId] = record;
      }
    },
    ollamaAvailable: () => true,
    modelName: () => 'test-model',
    enrich: async () => {
      calls += 1;
      return {
        talking_points: ['Point'],
        timeline: [{ date: 'Today', content: 'Event' }],
        suggested_qna: [{ question: 'What to verify?', answer: 'Check sources.' }],
      };
    },
    // Default: no-op guard so unit tests do not write citation stores under MVP_DATA_DIR.
    runCitationGuard: async () => [],
    ...override,
  };
  return {
    deps,
    get calls() { return calls; },
    puts,
    store,
  };
}

test('not in Brief returns not_in_brief without enrichment', async () => {
  const h = harness();
  const result = await generateFullStory('absent', { now: NOW }, h.deps);
  assert.deepEqual(result, {
    ok: false,
    code: 'not_in_brief',
    error: 'Story is not in the current Brief',
  });
  assert.equal(h.calls, 0);
});

const LATER = '2026-10-01T11:30:00.000Z';

test('NEWS-206 a seen story still listed (seen after the refresh boundary) generates a full story', async () => {
  const h = harness(undefined, undefined, {
    readBriefSeen: async () => ({
      seen: { main: { seenAt: LATER, outletCount: 2, significance: 1.5 } },
      updatedAt: LATER,
    }),
  });
  const result = await generateFullStory('main', { now: NOW }, h.deps);
  assert.equal(result.ok, true);
});

test('NEWS-206 a story seen before the boundary but significantly updated is still found', async () => {
  const h = harness(undefined, undefined, {
    readBriefSeen: async () => ({
      seen: { main: { seenAt: '2026-10-01T10:00:00.000Z', outletCount: 2, significance: 0.5 } },
      updatedAt: null,
    }),
  });
  const result = await generateFullStory('main', { now: NOW }, h.deps);
  assert.equal(result.ok, true);
});

test('NEWS-206 the next successful refresh still hides a seen story', async () => {
  const h = harness(undefined, undefined, {
    readBriefSeen: async () => ({
      seen: { main: { seenAt: '2026-10-01T10:00:00.000Z', outletCount: 2, significance: 1.5 } },
      updatedAt: null,
    }),
  });
  const result = await generateFullStory('main', { now: NOW }, h.deps);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'not_in_brief');
});

test('no usable member text persists unavailable without Ollama', async () => {
  const h = harness([article('main', { bodyStatus: 'unavailable', bodyText: null, snippet: 'short' })], [kept('main')]);
  const result = await generateFullStory('main', { now: NOW }, h.deps);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.record.status, 'unavailable');
  assert.equal(h.calls, 0);
  assert.equal(h.puts[0]!.topicSections.includes('map'), false);
});

test('matching cached full story is reused without enrichment or limiter', async () => {
  const h = harness();
  const hash = sourceHashForMembers([
    {
      title: 'Headline main',
      publisherDomain: 'main.example.com',
      publishedAt: ISO,
      bodyOrSnippet: 'Publisher body for main.',
    },
    {
      title: 'Headline duplicate',
      publisherDomain: 'duplicate.example.com',
      publishedAt: ISO,
      bodyOrSnippet: 'Publisher body for duplicate.',
    },
  ], ['business']);
  const cached: BriefFullStoryRecord = {
    articleId: 'main', status: 'ok', enrichment: { talking_points: ['Cached'], timeline: [], suggested_qna: [] },
    deterministic: {}, sourceHash: hash, topicSections: ['business'], model: 'm', error: null,
    generatedAt: ISO, trigger: 'refresh',
  };
  h.store.fullStories.main = cached;
  const result = await generateFullStory('main', { now: NOW }, {
    ...h.deps,
    rateLimiter: { tryAcquire: () => false },
  });
  assert.deepEqual(result, { ok: true, record: cached });
  assert.equal(h.calls, 0);
});

test('on-demand limiter rejects uncached stories', async () => {
  const h = harness();
  const result = await generateFullStory('main', { now: NOW }, {
    ...h.deps,
    rateLimiter: { tryAcquire: () => false },
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'rate_limited');
  assert.equal(h.calls, 0);
});

test('an enrichment throw becomes a persisted error record', async () => {
  const h = harness(undefined, undefined, {
    enrich: async () => { throw new Error('bad model payload'); },
  });
  const result = await generateFullStory('main', { now: NOW }, h.deps);
  assert.deepEqual(result, { ok: false, code: 'error', error: 'bad model payload' });
  assert.equal(h.puts[0]!.status, 'error');
  assert.equal(h.puts[0]!.error, 'bad model payload');
});

test('concurrent calls for one article share one enrichment', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const h = harness(undefined, undefined, {
    enrich: async () => {
      await gate;
      return { talking_points: ['Point'], timeline: [], suggested_qna: [] };
    },
  });
  const first = generateFullStory('main', { now: NOW }, h.deps);
  const second = generateFullStory('main', { now: NOW }, h.deps);
  await new Promise((resolve) => setImmediate(resolve));
  release();
  const [one, two] = await Promise.all([first, second]);
  assert.deepEqual(one, two);
  assert.equal(h.puts.length, 1);
});

test('living merge appends new timeline events and sets a change summary', () => {
  const prior: BriefFullStoryRecord = {
    articleId: 'main', status: 'ok',
    enrichment: { talking_points: ['Old'], timeline: [{ date: 'Yesterday', content: 'Old event' }], suggested_qna: [] },
    deterministic: {}, sourceHash: 'old', topicSections: [], model: 'm', error: null, generatedAt: ISO, trigger: 'refresh',
  };
  const next: BriefFullStoryRecord = {
    ...prior,
    enrichment: { talking_points: ['New'], timeline: [{ date: 'Today', content: 'New event' }], suggested_qna: [] },
    sourceHash: 'new',
    generatedAt: NOW.toISOString(),
  };
  const merged = mergeLivingFullStory(prior, next);
  assert.deepEqual(merged.enrichment!.timeline, [
    { date: 'Yesterday', content: 'Old event' },
    { date: 'Today', content: 'New event' },
  ]);
  assert.match(merged.changeSummary ?? '', /timeline \+1/);
  assert.equal(merged.updatedAt, NOW.toISOString());
});

test('map is not requested and official search rows remain eligible', async () => {
  const search = article('main', {
    sourceKind: 'search',
    bodyStatus: 'unavailable',
    bodyText: null,
    snippet: 'Search result text '.repeat(12),
  });
  const record = { ...kept('main'), labels: ['official'] as TriageRecord['labels'] };
  let requested: string[] = [];
  const h = harness([search], [record], {
    readTopics: async () => ({ topics: [topic(['business', 'map'])] }),
    enrich: async (request) => {
      requested = request.requestedSections;
      return { talking_points: ['Allowed'], timeline: [], suggested_qna: [] };
    },
  });
  const result = await generateFullStory('main', { now: NOW }, h.deps);
  assert.equal(result.ok, true);
  assert.deepEqual(requested, ['business']);
});

test('full story limiter uses a one-hour sliding window', () => {
  let now = 0;
  const limiter = createFullStoryOnDemandLimiter(1, () => now);
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), false);
  now = 3_600_000;
  assert.equal(limiter.tryAcquire(), true);
});

test('refresh full stories selects targets and invokes the shared generator without rate limiting', async () => {
  const h = harness(undefined, [{ ...kept('main'), outletCount: 3 }]);
  const calls: Array<{ id: string; options: object }> = [];
  const meta = await generateRefreshFullStories({ now: NOW, boundaryAt: null }, {
    ...h.deps,
    generateFullStory: async (id, options) => {
      calls.push({ id, options });
      return {
        ok: true,
        record: {
          articleId: id,
          status: 'unavailable',
          enrichment: null,
          deterministic: {},
          sourceHash: null,
          topicSections: [],
          model: null,
          error: null,
          generatedAt: NOW.toISOString(),
          trigger: 'refresh',
        },
      };
    },
  });
  assert.deepEqual(calls, [{
    id: 'main',
    options: {
      now: NOW,
      trigger: 'refresh',
      skipRateLimit: true,
      forceRegenerate: false,
      runId: NOW.toISOString(),
    },
  }]);
  assert.deepEqual(meta, {
    budget: 5,
    used: 1,
    generated: 0,
    reused: 0,
    unavailable: 1,
    errors: [],
  });
});

test('refresh reuses an unchanged selected full story instead of forcing Ollama', async () => {
  const h = harness(undefined, [{ ...kept('main'), outletCount: 3 }]);
  const cached: BriefFullStoryRecord = {
    articleId: 'main',
    status: 'ok',
    enrichment: { talking_points: ['Cached'], timeline: [], suggested_qna: [] },
    deterministic: {},
    sourceHash: 'unchanged',
    topicSections: [],
    model: 'm',
    error: null,
    generatedAt: ISO,
    trigger: 'refresh',
    autoSnapshot: { outletCount: 1, significance: 1.5 },
  };
  h.store.fullStories.main = cached;
  const calls: Array<{ id: string; options: object }> = [];

  const meta = await generateRefreshFullStories({ now: NOW, boundaryAt: null }, {
    ...h.deps,
    generateFullStory: async (id, options) => {
      calls.push({ id, options });
      return { ok: true, record: cached };
    },
  });

  assert.deepEqual(calls, [{
    id: 'main',
    options: {
      now: NOW,
      trigger: 'refresh',
      skipRateLimit: true,
      forceRegenerate: false,
      runId: NOW.toISOString(),
    },
  }]);
  assert.equal(meta.reused, 1);
  assert.equal(meta.generated, 0);
});

test('citation guard errors are swallowed and generate still returns ok', async () => {
  let guardCalls = 0;
  const h = harness(undefined, undefined, {
    runCitationGuard: async () => {
      guardCalls += 1;
      throw new Error('guard boom');
    },
  });
  const result = await generateFullStory('main', { now: NOW }, h.deps);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.record.status, 'ok');
  assert.equal(guardCalls, 1);
  assert.equal(h.puts.length, 1);
});

test('citation guard still runs on cache-hit reuse', async () => {
  const h = harness();
  const hash = sourceHashForMembers([
    {
      title: 'Headline main',
      publisherDomain: 'main.example.com',
      publishedAt: ISO,
      bodyOrSnippet: 'Publisher body for main.',
    },
    {
      title: 'Headline duplicate',
      publisherDomain: 'duplicate.example.com',
      publishedAt: ISO,
      bodyOrSnippet: 'Publisher body for duplicate.',
    },
  ], ['business']);
  const cached: BriefFullStoryRecord = {
    articleId: 'main', status: 'ok', enrichment: { talking_points: ['Cached'], timeline: [], suggested_qna: [] },
    deterministic: {}, sourceHash: hash, topicSections: ['business'], model: 'm', error: null,
    generatedAt: ISO, trigger: 'refresh',
  };
  h.store.fullStories.main = cached;
  let guardCalls = 0;
  const result = await generateFullStory('main', { now: NOW }, {
    ...h.deps,
    rateLimiter: { tryAcquire: () => false },
    runCitationGuard: async () => {
      guardCalls += 1;
      return [];
    },
  });
  assert.deepEqual(result, { ok: true, record: cached });
  assert.equal(guardCalls, 1);
  assert.equal(h.calls, 0);
});

test('NEWS-211 on-demand full story uses the longer on-demand timeout', async () => {
  const h = harness();
  const seen: Array<number | undefined> = [];
  const enrich: NonNullable<BriefFullStoryDeps['enrich']> = async (_req, d) => {
    seen.push(d?.timeoutMs);
    return { talking_points: ['Point'], timeline: [], suggested_qna: [] };
  };
  const result = await generateFullStory('main', { now: NOW }, { ...h.deps, enrich });
  assert.equal(result.ok, true);
  assert.deepEqual(seen, [ON_DEMAND_OLLAMA_TIMEOUT_MS]);
});

test('NEWS-211 on-demand full story retries once after a timeout and then succeeds', async () => {
  const h = harness();
  let calls = 0;
  const enrich: NonNullable<BriefFullStoryDeps['enrich']> = async () => {
    calls += 1;
    if (calls === 1) throw new Error('Ollama API request timed out');
    return { talking_points: ['Point'], timeline: [], suggested_qna: [] };
  };
  const result = await generateFullStory('main', { now: NOW }, { ...h.deps, enrich });
  assert.equal(calls, 2);
  assert.equal(result.ok, true);
});

test('NEWS-211 on-demand full story fails honestly when every attempt times out; other errors are not retried', async () => {
  const h = harness();
  let calls = 0;
  const enrich: NonNullable<BriefFullStoryDeps['enrich']> = async () => {
    calls += 1;
    throw new Error('Ollama API request timed out');
  };
  const result = await generateFullStory('main', { now: NOW }, { ...h.deps, enrich });
  assert.equal(calls, 1 + ON_DEMAND_OLLAMA_RETRIES);
  assert.equal(result.ok, false);

  const h2 = harness();
  let other = 0;
  const refused: NonNullable<BriefFullStoryDeps['enrich']> = async () => {
    other += 1;
    throw new Error('connect ECONNREFUSED');
  };
  await generateFullStory('main', { now: NOW }, { ...h2.deps, enrich: refused });
  assert.equal(other, 1);
});

test('NEWS-215 malformed enrichment JSON persists a parse-failure error record and is not retried', async () => {
  let chats = 0;
  const enrich: NonNullable<BriefFullStoryDeps['enrich']> = (req, d) =>
    enrichFullStory(req, {
      ...d,
      chat: async () => {
        chats += 1;
        return '{"talking_points": ["One" "Two"], "timeline": [], "suggested_qna": []}';
      },
    });
  const h = harness(undefined, undefined, { enrich });
  const result = await generateFullStory('main', { now: NOW }, h.deps);
  assert.deepEqual(result, { ok: false, code: 'parse_failed', error: FULL_STORY_PARSE_ERROR });
  assert.equal(chats, 1);
  assert.equal(h.puts[0]!.status, 'error');
  assert.equal(h.puts[0]!.error, FULL_STORY_PARSE_ERROR);
});

test('NEWS-215 a valid enrichment payload still produces an ok record', async () => {
  const h = harness();
  const result = await generateFullStory('main', { now: NOW }, h.deps);
  assert.equal(result.ok, true);
  assert.equal(h.puts[0]!.status, 'ok');
});

// NEWS-569: these hashes were taken from main before the framing summary left the prompt input.
// A change here means every saved full story is written again by the AI.
const MAIN_HASH_ONE_MEMBER = '3cf79e1602f325ab';
const MAIN_HASH_TWO_MEMBERS = '426290277c992f23';
/** The same two-member story on main, when its old rows carried a framing summary. */
const MAIN_HASH_TWO_MEMBERS_FRAMED = '24dc88b7818e429c';

function savedStory(sourceHash: string): BriefFullStoryRecord {
  return {
    articleId: 'main', status: 'ok', enrichment: { talking_points: ['Cached'], timeline: [], suggested_qna: [] },
    deterministic: {}, sourceHash, topicSections: ['business'], model: 'm', error: null,
    generatedAt: ISO, trigger: 'refresh',
  };
}

for (const [name, records, hash] of [
  ['one member', [kept('main')], MAIN_HASH_ONE_MEMBER],
  ['two members', [kept('main', ['duplicate']), duplicate('duplicate')], MAIN_HASH_TWO_MEMBERS],
] as const) {
  test(`NEWS-569 a full story saved before, with ${name}, is not written again`, async () => {
    const h = harness(undefined, [...records]);
    h.store.fullStories.main = savedStory(hash);
    const result = await generateFullStory('main', { now: NOW }, h.deps);
    assert.deepEqual(result, { ok: true, record: savedStory(hash) });
    assert.equal(h.calls, 0);
  });
}

test('NEWS-569 a story saved with an old framing summary is written once more, then reused', async () => {
  const h = harness();
  h.store.fullStories.main = savedStory(MAIN_HASH_TWO_MEMBERS_FRAMED);
  const first = await generateFullStory('main', { now: NOW }, h.deps);
  assert.equal(first.ok, true);
  if (first.ok) assert.equal(first.record.sourceHash, MAIN_HASH_TWO_MEMBERS);
  await generateFullStory('main', { now: NOW }, h.deps);
  assert.equal(h.calls, 1);
});
