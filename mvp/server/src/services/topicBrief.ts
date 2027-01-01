/**
 * Topic Brief (NEWS-88): one section per desired topic (Core then Watch, topics-store order), holding
 * the stories added to it by hand, newest first. Nothing else is shown: the scoring that kept found
 * stories was retired (NEWS-572). Read stories are hidden after the next cleanup run. Pure: no store
 * reads, no network, no clock.
 */
import type { MuteRule } from '../store/muteRulesStore.js';
import type { Article } from '../types/article.js';
import type {
  BriefSeenEntry,
  BriefSeenStore,
  RefreshMeta,
} from '../types/brief.js';
import type { Topic } from '../types/topic.js';
import type { TriageRecord, TriageStore } from '../types/triage.js';
import { isAddedStory } from './addedStories.js';
import { BRIEF_SEEN_RETENTION_DAYS, BRIEF_TOP_N } from './briefConfig.js';
import { TRIAGE_WINDOW_HOURS } from './triageConfig.js';
import { muteReason, normalizeOutletDomain } from './triageKeywords.js';

export type BriefStory = {
  articleId: string;
  topicId: string;
  /** 1-based within the section */
  rank: number;
  /** rank > BRIEF_TOP_N */
  more: boolean;
  title: string;
  /** The original: the first address given when the story was added */
  link: string;
  domain: string | null;
  /** The article's `publisherDomain`, normalized; no URL fallback (outlet blocks match on it) */
  publisherDomain: string | null;
  publishedAt: string | null;
  fetchedAt: string;
  outletCount: number;
  /** ISO time the reader marked it read; omitted when unread (NEWS-206) */
  seenAt?: string;
};

export type BriefTopicRef = { id: string; name: string; level: 'core' | 'watch' };
export type BriefSection = { topic: BriefTopicRef; stories: BriefStory[] };
export type TopicBrief = {
  /** startedAt of the last successful cleanup; seen entries before it hide stories */
  boundaryAt: string | null;
  /** Topics with at least one visible story, in section order */
  sections: BriefSection[];
  /** Desired topics with no visible story, in section order */
  quiet: BriefTopicRef[];
};

export type ComposeTopicBriefInput = {
  topics: Topic[];
  muteRules: MuteRule[];
  articles: Article[];
  triage: TriageStore;
  seen: BriefSeenStore;
  refresh: RefreshMeta | null;
  now: Date;
};

const WINDOW_MS = TRIAGE_WINDOW_HOURS * 60 * 60 * 1000;

function articleTime(article: Article): number {
  return Date.parse(article.publishedAt ?? article.fetchedAt);
}

function inWindow(article: Article, now: Date): boolean {
  const time = articleTime(article);
  return !Number.isNaN(time) && now.getTime() - time <= WINDOW_MS;
}

function articleLink(article: Article): string {
  return article.publisherUrl || article.canonicalUrl;
}

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

function articleDomain(article: Article): string | null {
  const publisherDomain = article.publisherDomain?.replace(/^www\./, '');
  return publisherDomain || hostnameOf(articleLink(article));
}

/**
 * Record stories the operator read (ids not in the Brief are ignored; re-reading
 * overwrites). Entries older than BRIEF_SEEN_RETENTION_DAYS or no longer kept are pruned.
 */
export function markBriefSeen(input: {
  seen: BriefSeenStore;
  triage: TriageStore;
  articleIds: string[];
  now: Date;
}): { store: BriefSeenStore; recorded: number } {
  const seenAt = input.now.toISOString();
  const cutoff = input.now.getTime() - BRIEF_SEEN_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const isKept = (id: string) => isAddedStory(input.triage.records[id]);

  const seen: Record<string, BriefSeenEntry> = {};
  for (const [id, entry] of Object.entries(input.seen.seen)) {
    const time = Date.parse(entry.seenAt);
    if (isKept(id) && !Number.isNaN(time) && time >= cutoff) seen[id] = entry;
  }

  let recorded = 0;
  for (const id of new Set(input.articleIds)) {
    const record = input.triage.records[id];
    if (!isAddedStory(record)) continue;
    seen[id] = { seenAt, outletCount: record.outletCount, significance: record.significance };
    recorded += 1;
  }
  return { store: { seen, updatedAt: seenAt }, recorded };
}

/**
 * Clear the seen record for each id (mark as unread). Ids with no record are
 * ignored, so it is idempotent. Leaves the store untouched when nothing was cleared.
 */
export function unmarkBriefSeen(input: {
  seen: BriefSeenStore;
  articleIds: string[];
  now: Date;
}): { store: BriefSeenStore; cleared: number } {
  const seen = { ...input.seen.seen };
  let cleared = 0;
  for (const id of new Set(input.articleIds)) {
    if (!Object.hasOwn(seen, id)) continue;
    delete seen[id];
    cleared += 1;
  }
  if (cleared === 0) return { store: input.seen, cleared };
  return { store: { seen, updatedAt: input.now.toISOString() }, cleared };
}

/** Read before the last cleanup run began. */
function isHiddenAsSeen(
  record: TriageRecord,
  seen: BriefSeenStore,
  boundaryTime: number | null,
): boolean {
  if (boundaryTime === null || !Object.hasOwn(seen.seen, record.articleId)) return false;
  const seenTime = Date.parse(seen.seen[record.articleId]!.seenAt);
  return !Number.isNaN(seenTime) && seenTime < boundaryTime;
}

function topicRef(topic: Topic): BriefTopicRef {
  return { id: topic.id, name: topic.name, level: topic.level === 'watch' ? 'watch' : 'core' };
}

type Candidate = { record: TriageRecord; article: Article };

function compareNewestThenId(a: Candidate, b: Candidate): number {
  const timeA = articleTime(a.article);
  const timeB = articleTime(b.article);
  const time = (Number.isNaN(timeB) ? 0 : timeB) - (Number.isNaN(timeA) ? 0 : timeA);
  if (time !== 0) return time;
  return a.article.id < b.article.id ? -1 : a.article.id > b.article.id ? 1 : 0;
}

export function composeTopicBrief(input: ComposeTopicBriefInput): TopicBrief {
  const desired = input.topics.filter((t) => t.kind === 'desired');
  const undesired = input.topics.filter((t) => t.kind === 'undesired');
  const sectionTopics = [
    ...desired.filter((t) => t.level !== 'watch'),
    ...desired.filter((t) => t.level === 'watch'),
  ];
  const sectionIndexById = new Map(sectionTopics.map((t, i) => [t.id, i]));
  const articles = new Map(input.articles.map((a) => [a.id, a]));

  const boundaryAt = input.refresh?.lastSuccess?.startedAt ?? null;
  const parsedBoundary = boundaryAt === null ? Number.NaN : Date.parse(boundaryAt);
  const boundaryTime = Number.isNaN(parsedBoundary) ? null : parsedBoundary;

  const bySection: Candidate[][] = sectionTopics.map(() => []);
  for (const record of Object.values(input.triage.records)) {
    if (!isAddedStory(record)) continue;
    const article = articles.get(record.articleId);
    if (!article || !inWindow(article, input.now)) continue;
    const indexes = record.topicIds
      .map((id) => sectionIndexById.get(id))
      .filter((i): i is number => i !== undefined);
    if (indexes.length === 0) continue;
    if (muteReason(article, input.muteRules, undesired) !== null) continue;
    if (isHiddenAsSeen(record, input.seen, boundaryTime)) continue;
    bySection[Math.min(...indexes)]!.push({ record, article });
  }

  const sections: BriefSection[] = [];
  const quiet: BriefTopicRef[] = [];
  sectionTopics.forEach((topic, index) => {
    const candidates = bySection[index]!.sort(compareNewestThenId);
    if (candidates.length === 0) {
      quiet.push(topicRef(topic));
      return;
    }
    sections.push({
      topic: topicRef(topic),
      stories: candidates.map(({ record, article }, i) => {
        const seenAt = Object.hasOwn(input.seen.seen, article.id)
          ? input.seen.seen[article.id]!.seenAt
          : undefined;
        return {
          articleId: article.id,
          topicId: topic.id,
          rank: i + 1,
          more: i + 1 > BRIEF_TOP_N,
          title: article.title,
          link: articleLink(article),
          domain: articleDomain(article),
          publisherDomain: normalizeOutletDomain(article.publisherDomain),
          publishedAt: article.publishedAt,
          fetchedAt: article.fetchedAt,
          outletCount: record.outletCount ?? 1,
          ...(seenAt !== undefined ? { seenAt } : {}),
        };
      }),
    });
  });

  return { boundaryAt, sections, quiet };
}
