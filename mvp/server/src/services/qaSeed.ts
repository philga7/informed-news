/**
 * Sample stories for the QA site (NEWS-351): the records a refresh would leave, written without one,
 * so QA has cards, citation marks, full stories and Filtered cards while its provider keys are off.
 * Only the `qa-seed` command calls this, after its check that the instance is QA.
 */
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  DATA_DIR,
  articleIdFromCanonicalUrl,
  pruneBriefFullStories,
  pruneBriefSummaries,
  pruneCitationCheckLogs,
  putBriefFullStories,
  putBriefSummaries,
  putCitationCheckLog,
  readArticles,
  readBriefSeen,
  readFeedback,
  readMeta,
  readMuteRules,
  readTopics,
  readTriage,
  removeFeedback,
  updateArticles,
  updateBriefSeen,
  updateMeta,
  updateTriage,
} from '../store/index.js';
import { writeJsonAtomic } from '../store/jsonFileQueue.js';
import { UNCLASSIFIED, type Article } from '../types/article.js';
import type { BriefFullStoryEnrichment } from '../types/briefFullStory.js';
import type { CitationCheckLogEntry } from '../types/citationGuard.js';
import type { Topic } from '../types/topic.js';
import type { TriageRecord, TriageRunMeta, TriageStage, TriageStaticReason } from '../types/triage.js';
import { composeTopicBrief, summarySourceFor } from './topicBrief.js';

/** Every sample's address has this path on an example.com host; it is how `clear` knows a sample. */
const SAMPLE_URL = /^https:\/\/[a-z-]+\.example\.com\/qa-sample\//;
const SAMPLE_MODEL = 'qa-sample';
/** Keeps the run summary the samples replaced, so `clear` can put it back. */
const STATE_PATH = path.join(DATA_DIR, 'qa-seed.json');
const HOUR_MS = 60 * 60 * 1000;

type Mark = Pick<CitationCheckLogEntry, 'kind' | 'status' | 'display' | 'itemId' | 'url' | 'quote'>;
type Sample = {
  slug: string;
  outlet: string;
  title: string;
  /** 0 or 1: the first or second followed topic */
  topic: 0 | 1;
  hoursOld: number;
  /** Absent: the card says the full text is unavailable */
  body?: string;
};
type KeptSample = Sample & {
  significance: number;
  summary?: string;
  fullStory?: BriefFullStoryEnrichment;
  mark?: Mark;
  duplicate?: Sample;
};
type DroppedSample = Sample & { reason: TriageStaticReason; stage: TriageStage; why: string };

const KEPT: KeptSample[] = [
  {
    slug: 'ferry-timetable',
    outlet: 'harbor-wire',
    title: 'City council approves a longer ferry timetable',
    topic: 0,
    hoursOld: 1,
    significance: 1.8,
    body: 'The council voted seven to two for a longer timetable. Boats will run until midnight from the first Monday of next month, and the operator will report passenger numbers after ninety days.',
    summary: 'The council voted seven to two to run boats until midnight from next month, with a review of passenger numbers after ninety days.',
    fullStory: {
      talking_points: [
        'Later boats: service runs until midnight from the first Monday of next month.',
        'A review: the operator reports passenger numbers after ninety days.',
      ],
      timeline: [
        { date: 'This week', content: 'The council voted seven to two for the longer timetable.' },
        { date: 'Next month', content: 'The first midnight boats run.' },
      ],
      suggested_qna: [
        { question: 'Is the change permanent?', answer: 'Not yet. The council looks at it again after the ninety-day report.' },
      ],
    },
  },
  {
    slug: 'bridge-inspection',
    outlet: 'north-ledger',
    title: 'Engineers publish the inspection report for the old rail bridge',
    topic: 0,
    hoursOld: 2,
    significance: 1.5,
    body: 'The report lists forty-one repairs, nine of them due before winter. Trains keep running at reduced speed while the first repairs are made.',
    summary: 'The report lists forty-one repairs, nine due before winter. Trains keep running at reduced speed.',
    mark: {
      kind: 'quote',
      status: 'mismatch',
      display: 'unverified',
      itemId: 'quote:qa-sample-bridge',
      quote: 'The bridge will close for the whole winter.',
    },
  },
  {
    slug: 'water-plant',
    outlet: 'valley-courier',
    title: 'Water plant upgrade moves to its second phase',
    topic: 0,
    hoursOld: 3,
    significance: 1.2,
    body: 'The second phase replaces the pumps installed in 1987. The utility says the work is on budget and ends in the spring.',
    summary: 'The utility is replacing pumps installed in 1987 and says the work is on budget and ends in the spring.',
    mark: {
      kind: 'url',
      status: 'missing-source',
      display: 'unverified',
      itemId: 'https://missing.example.com/qa-sample/water-plant',
      url: 'https://missing.example.com/qa-sample/water-plant',
    },
  },
  {
    slug: 'library-hours',
    outlet: 'market-street-post',
    title: 'Library board opens a review of weekend hours',
    topic: 0,
    hoursOld: 4,
    significance: 0.8,
  },
  {
    slug: 'solar-roofs',
    outlet: 'daily-almanac',
    title: 'School district finishes its solar roof program',
    topic: 1,
    hoursOld: 2,
    significance: 1.6,
    body: 'All twenty-two schools now have panels. The district expects them to cover about a third of its yearly power use and will publish meter readings each quarter.',
    summary: 'All twenty-two schools now have panels, which the district expects to cover about a third of its yearly power use.',
    fullStory: {
      talking_points: ['All twenty-two schools now have panels.', 'The district will publish meter readings each quarter.'],
      timeline: [{ date: 'This week', content: 'The last school was connected.' }],
      suggested_qna: [
        { question: 'What should readers check?', answer: 'Whether the quarterly meter readings match the forecast.' },
      ],
    },
    mark: {
      kind: 'claim',
      status: 'missing-source',
      display: 'unconfirmed',
      itemId: 'claim:qa-sample-solar',
    },
    duplicate: {
      slug: 'solar-roofs-wire',
      outlet: 'county-wire',
      title: 'Every school in the district now has solar panels',
      topic: 1,
      hoursOld: 3,
    },
  },
];

const DROPPED: DroppedSample[] = [
  {
    slug: 'pastry-award',
    outlet: 'town-paper',
    title: 'Local bakery wins a regional pastry award',
    topic: 0,
    hoursOld: 3,
    reason: 'off_topic',
    stage: 'headline',
    why: 'Sample: not about the topic.',
  },
  {
    slug: 'one-trick',
    outlet: 'viral-hub',
    title: 'You will not believe this one parking trick',
    topic: 0,
    hoursOld: 4,
    reason: 'clickbait',
    stage: 'headline',
    why: 'Sample: the headline holds back what happened.',
  },
  {
    slug: 'columnist-parks',
    outlet: 'opinion-page',
    title: 'Why the park plan is a mistake',
    topic: 1,
    hoursOld: 4,
    reason: 'opinion',
    stage: 'headline',
    why: 'Sample: a column, not a report.',
  },
  {
    slug: 'garden-sale',
    outlet: 'shopper-news',
    title: 'Ten garden tools on sale this weekend',
    topic: 1,
    hoursOld: 5,
    reason: 'sponsored',
    stage: 'headline',
    why: 'Sample: an advertisement.',
  },
];

const urlOf = (sample: Sample) => `https://${sample.outlet}.example.com/qa-sample/${sample.slug}`;
const idOf = (sample: Sample) => articleIdFromCanonicalUrl(urlOf(sample));
const SAMPLE_IDS = [...KEPT, ...KEPT.flatMap((s) => s.duplicate ?? []), ...DROPPED].map(idOf);

function articleFor(sample: Sample, topicId: string, now: Date): Article {
  const url = urlOf(sample);
  const at = new Date(now.getTime() - sample.hoursOld * HOUR_MS).toISOString();
  return {
    id: idOf(sample),
    title: `[Sample] ${sample.title}`,
    sourceKind: 'search',
    canonicalUrl: url,
    citations: [{ label: 'Publisher', url }],
    publisherUrl: url,
    publisherDomain: new URL(url).hostname,
    handle: null,
    publishedAt: at,
    snippet: 'A made-up story for testing this site.',
    bodyText: sample.body ?? null,
    bodyStatus: sample.body ? 'ok' : 'unavailable',
    publisherTitle: null,
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
    clusterId: null,
    fetchedAt: at,
    ...UNCLASSIFIED,
    topicIds: [topicId],
  };
}

function recordFor(
  sample: Sample,
  topicId: string,
  at: string,
  rest: Pick<TriageRecord, 'status' | 'reason' | 'stage' | 'reasonText' | 'criteriaRef'> & Partial<TriageRecord>,
): TriageRecord {
  return {
    articleId: idOf(sample),
    final: true,
    topicIds: [topicId],
    labels: [],
    duplicateOf: null,
    memberIds: [],
    outletCount: null,
    significance: null,
    bodyChecked: false,
    jevCalls: 0,
    triagedAt: at,
    verdict: rest.status === 'kept' ? 'approved' : 'filtered',
    confidence: 0.9,
    ...rest,
  };
}

/** The first two followed topics in page order: core, then watch. */
function firstTwoTopics(topics: readonly Topic[]): [Topic, Topic] {
  const followed = topics.filter((t) => t.kind === 'desired');
  const [first, second] = [
    ...followed.filter((t) => t.level !== 'watch'),
    ...followed.filter((t) => t.level === 'watch'),
  ];
  if (!first || !second) throw new Error('The samples need two followed topics. Add them on Edit topics, then run seed again.');
  return [first, second];
}

type SeedState = { at: string; previousRun: TriageRunMeta | null };

async function readState(): Promise<SeedState | null> {
  try {
    return JSON.parse(await readFile(STATE_PATH, 'utf8')) as SeedState;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** Removes the samples and everything recorded against them: read marks, Likes and Not relevants. */
export async function clearQaSamples(): Promise<{ articles: number; feedback: number }> {
  // Ids by address too, so samples an older release wrote go as well.
  const stored = (await readArticles()).filter((a) => SAMPLE_URL.test(a.canonicalUrl)).map((a) => a.id);
  const ids = new Set([...SAMPLE_IDS, ...stored]);

  const feedback = (await readFeedback()).entries.filter((entry) => ids.has(entry.itemId));
  for (const entry of feedback) await removeFeedback(entry.id);
  if (Object.keys((await readBriefSeen()).seen).some((id) => ids.has(id))) {
    await updateBriefSeen((store) => ({
      ...store,
      seen: Object.fromEntries(Object.entries(store.seen).filter(([id]) => !ids.has(id))),
    }));
  }
  await pruneBriefSummaries((record) => !ids.has(record.articleId));
  await pruneBriefFullStories((record) => !ids.has(record.articleId));
  await pruneCitationCheckLogs((record) => ids.has(record.articleId));
  if (Object.keys((await readTriage()).records).some((id) => ids.has(id))) {
    await updateTriage((store) => ({
      ...store,
      records: Object.fromEntries(Object.entries(store.records).filter(([id]) => !ids.has(id))),
    }));
  }
  if (stored.length > 0) await updateArticles((articles) => articles.filter((a) => !ids.has(a.id)));

  const state = await readState();
  if (state) {
    // A refresh since then wrote its own summary, which stays.
    if ((await readMeta()).triage?.at === state.at) await updateMeta({ triage: state.previousRun });
    await rm(STATE_PATH, { force: true });
  }
  return { articles: stored.length, feedback: feedback.length };
}

export type QaSeedResult = {
  topics: string[];
  kept: number;
  filtered: number;
  /** Titles this QA's own mute rules or undesired topics keep off the page */
  hidden: string[];
};

/** Replaces any samples with a fresh set dated from `now`. Leaves the last fetch and refresh times alone. */
export async function seedQaSamples(now: Date): Promise<QaSeedResult> {
  const { topics } = await readTopics();
  const pair = firstTwoTopics(topics);
  const topicOf = (sample: Sample) => pair[sample.topic].id;
  await clearQaSamples();

  const at = now.toISOString();
  const articles: Article[] = [];
  const records: TriageRecord[] = [];
  for (const sample of KEPT) {
    const { duplicate } = sample;
    articles.push(articleFor(sample, topicOf(sample), now));
    records.push(
      recordFor(sample, topicOf(sample), at, {
        status: 'kept',
        reason: null,
        stage: 'survivor',
        significance: sample.significance,
        memberIds: duplicate ? [idOf(duplicate)] : [],
        outletCount: duplicate ? 2 : 1,
        reasonText: 'Sample: kept for the topic.',
        criteriaRef: `topic:${topicOf(sample)}`,
      }),
    );
    if (!duplicate) continue;
    articles.push(articleFor(duplicate, topicOf(duplicate), now));
    records.push(
      recordFor(duplicate, topicOf(duplicate), at, {
        status: 'dropped',
        reason: 'duplicate',
        stage: 'dedupe',
        duplicateOf: idOf(sample),
        reasonText: 'Sample: the same story from another outlet.',
        criteriaRef: 'rule:duplicate',
      }),
    );
  }
  for (const sample of DROPPED) {
    articles.push(articleFor(sample, topicOf(sample), now));
    records.push(
      recordFor(sample, topicOf(sample), at, {
        status: 'dropped',
        reason: sample.reason,
        stage: sample.stage,
        reasonText: sample.why,
        criteriaRef: 'global',
      }),
    );
  }

  // Filtered lists only the last run's drops, so the samples need a run of their own.
  const dropped = records.filter((r) => r.status === 'dropped');
  const byReason: Record<string, number> = {};
  for (const { reason } of dropped) byReason[reason!] = (byReason[reason!] ?? 0) + 1;
  const run: TriageRunMeta = {
    at,
    skipped: false,
    candidates: records.length,
    kept: KEPT.length,
    dropped: dropped.length,
    byReason,
    jev: { budget: 0, used: 0, errors: 0 },
    summaryBudget: 0,
    errors: [],
  };
  const state: SeedState = { at, previousRun: (await readMeta()).triage ?? null };
  await writeJsonAtomic(STATE_PATH, state);

  const stored = await updateArticles((current) => [...current, ...articles]);
  const triage = await updateTriage((store) => ({
    records: { ...store.records, ...Object.fromEntries(records.map((r) => [r.articleId, r])) },
    updatedAt: at,
  }));
  const byId = new Map(articles.map((a) => [a.id, a]));
  await putBriefSummaries(
    KEPT.flatMap((sample) => {
      const source = summarySourceFor(triage.records[idOf(sample)]!, byId, triage);
      if (!source || !sample.summary) return [];
      return [{
        articleId: idOf(sample),
        status: 'ok' as const,
        text: sample.summary,
        sourceArticleId: source.sourceArticleId,
        sourceHash: source.hash,
        model: SAMPLE_MODEL,
        error: null,
        generatedAt: at,
        trigger: 'refresh' as const,
      }];
    }),
  );
  await putBriefFullStories(
    KEPT.flatMap((sample) =>
      sample.fullStory
        ? [{
            articleId: idOf(sample),
            status: 'ok' as const,
            enrichment: sample.fullStory,
            deterministic: {},
            sourceHash: SAMPLE_MODEL,
            topicSections: [],
            model: SAMPLE_MODEL,
            error: null,
            generatedAt: at,
            trigger: 'refresh' as const,
          }]
        : [],
    ),
  );
  for (const sample of KEPT) {
    if (!sample.mark) continue;
    await putCitationCheckLog({
      articleId: idOf(sample),
      runId: at,
      updatedAt: at,
      entries: [{ ...sample.mark, checkedAt: at, runId: at }],
    });
  }
  await updateMeta({ triage: run });

  const brief = composeTopicBrief({
    topics,
    muteRules: (await readMuteRules()).rules,
    articles: stored,
    triage,
    seen: { seen: {}, updatedAt: null },
    summaries: { summaries: {}, updatedAt: null },
    refresh: null,
    now,
  });
  const shown = new Set(brief.sections.flatMap((s) => s.stories.map((story) => story.articleId)));
  return {
    topics: pair.map((t) => t.name),
    kept: KEPT.length,
    filtered: dropped.length,
    hidden: KEPT.filter((s) => !shown.has(idOf(s))).map((s) => s.title),
  };
}
