import type { RefreshRun } from '../types/brief.js';
import type { BriefStory, BriefTopicRef, TopicBrief } from './topicBrief.js';
import { isHostnameLike, normalizeOutletDomain } from './triageKeywords.js';

/** Stable batch id for the live owned brief (not a Kagi UUID). */
export const OWNED_BATCH_ID = 'owned-latest';

/** Fixed category UUID so stories routes stay stable across reloads. */
export const OWNED_CATEGORY_UUID = '00000000-0000-4000-8000-000000000001';

/**
 * Use slug `world` so Kite’s default `/world/latest` route (and its
 * default-enabled categories) shows owned stories. One category: the topic Brief.
 */
export const OWNED_CATEGORY_SLUG = 'world';
export const OWNED_CATEGORY_NAME = 'Brief';

export type KiteBriefArticle = {
  title: string;
  link: string;
  domain: string;
  date: string;
};

export type KiteBriefStory = {
  id: string;
  membership_key: string;
  cluster_number: number;
  category: string;
  title: string;
  articles: KiteBriefArticle[];
  domains: Array<{ name: string }>;
  /** Informed News topic Brief glue (NEWS-88) */
  informed_article_id: string;
  informed_topic_id: string;
  informed_topic_name: string;
  informed_more: boolean;
  informed_outlet_count: number;
  /** The article's normalized publisher domain ("Less like this" outlet block, NEWS-90). */
  informed_publisher_domain?: string;
  /** Every story is one the admin added (NEWS-98). */
  informed_added_by_you: true;
  /** Read by the reader (NEWS-206); omitted when unread. Changes the list ETag. */
  informed_seen?: true;
  informed_seen_at?: string;
};

export type KiteBatchInfo = {
  id: string;
  createdAt: string;
  dateSlug: string;
  totalReadCount: number;
};

export type KiteBatchCategoriesResponse = {
  batchId: string;
  createdAt: string;
  hasOnThisDay: boolean;
  categories: Array<{
    id: string;
    categoryId: string;
    categoryName: string;
    timestamp: number;
    readCount: number;
    clusterCount: number;
  }>;
};

export type KiteBatchStoriesResponse = {
  batchId: string;
  categoryId: string;
  categoryName: string;
  timestamp: number;
  stories: KiteBriefStory[];
  totalStories: number;
  domains: Array<{ name: string }>;
  readCount: number;
};

function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'unknown';
  }
}

function ownedBatchInfo(totalReadCount: number, now: Date): KiteBatchInfo {
  const createdAt = now.toISOString();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return {
    id: OWNED_BATCH_ID,
    createdAt,
    dateSlug: `${y}-${m}-${d}.1`,
    totalReadCount,
  };
}

function isOwnedCategoryId(categoryId: string): boolean {
  return (
    categoryId === OWNED_CATEGORY_UUID ||
    categoryId === OWNED_CATEGORY_SLUG ||
    categoryId === 'latest'
  );
}

export type KiteCategoryMetadataResponse = {
  categories: Array<{
    categoryId: string;
    categoryType: 'core' | 'community';
    isCore: boolean;
    displayName: string;
  }>;
};

/** Kite `/api/categories/metadata`: the single owned Brief category. */
export function buildOwnedCategoryMetadata(): KiteCategoryMetadataResponse {
  return {
    categories: [
      {
        categoryId: OWNED_CATEGORY_SLUG,
        categoryType: 'core',
        isCore: true,
        displayName: OWNED_CATEGORY_NAME,
      },
    ],
  };
}

function topicStoryToKite(
  story: BriefStory,
  topic: BriefTopicRef,
  clusterNumber: number,
): KiteBriefStory {
  const domain = story.domain ?? domainFromUrl(story.link);
  const kite: KiteBriefStory = {
    id: story.articleId,
    membership_key: story.articleId,
    cluster_number: clusterNumber,
    // Card label: topic name (NEWS-97). Category route slug stays OWNED_CATEGORY_SLUG (`world`).
    category: topic.name,
    title: story.title,
    articles: [
      { title: story.title, link: story.link, domain, date: story.publishedAt ?? story.fetchedAt },
    ],
    domains: [{ name: domain }],
    informed_article_id: story.articleId,
    informed_topic_id: topic.id,
    informed_topic_name: topic.name,
    informed_more: story.more,
    informed_outlet_count: story.outletCount,
    informed_added_by_you: true,
  };
  const publisherDomain = normalizeOutletDomain(story.publisherDomain);
  if (publisherDomain && isHostnameLike(publisherDomain)) {
    kite.informed_publisher_domain = publisherDomain;
  }
  if (story.seenAt !== undefined) {
    kite.informed_seen = true;
    kite.informed_seen_at = story.seenAt;
  }
  return kite;
}

/** Topic Brief stories in Brief order (sections in order, ranked within each). */
export function topicBriefToKiteStories(brief: TopicBrief): KiteBriefStory[] {
  return brief.sections
    .flatMap((section) => section.stories.map((story) => ({ topic: section.topic, story })))
    .map(({ topic, story }, index) => topicStoryToKite(story, topic, index + 1));
}

function topicBriefStoryCount(brief: TopicBrief): number {
  return brief.sections.reduce((n, section) => n + section.stories.length, 0);
}

/** Unix seconds of the last successful cleanup; `now` when there is none. */
function refreshTimestamp(lastSuccess: RefreshRun | null | undefined, now: Date): number {
  const completed = lastSuccess ? Date.parse(lastSuccess.completedAt) : Number.NaN;
  return Math.floor((Number.isNaN(completed) ? now.getTime() : completed) / 1000);
}

export type TopicBriefResponseOptions = {
  now?: Date;
  lastSuccess?: RefreshRun | null;
};

export function buildTopicBriefBatchInfo(
  brief: TopicBrief,
  now: Date = new Date(),
): KiteBatchInfo {
  return ownedBatchInfo(topicBriefStoryCount(brief), now);
}

export function buildTopicBriefCategoriesResponse(
  brief: TopicBrief,
  options: TopicBriefResponseOptions = {},
): KiteBatchCategoriesResponse {
  const now = options.now ?? new Date();
  const count = topicBriefStoryCount(brief);
  return {
    batchId: OWNED_BATCH_ID,
    createdAt: now.toISOString(),
    hasOnThisDay: false,
    categories: [
      {
        id: OWNED_CATEGORY_UUID,
        categoryId: OWNED_CATEGORY_SLUG,
        categoryName: OWNED_CATEGORY_NAME,
        timestamp: refreshTimestamp(options.lastSuccess, now),
        readCount: count,
        clusterCount: count,
      },
    ],
  };
}

/** Every visible story in Brief order; Kite's `limit` does not apply to the topic Brief. */
export function buildTopicBriefStoriesResponse(
  brief: TopicBrief,
  categoryId: string,
  options: TopicBriefResponseOptions = {},
): KiteBatchStoriesResponse | null {
  if (!isOwnedCategoryId(categoryId)) return null;
  const now = options.now ?? new Date();
  const stories = topicBriefToKiteStories(brief);
  const domains = [
    ...new Set(stories.flatMap((s) => s.articles.map((a) => a.domain))),
  ].map((name) => ({ name }));
  return {
    batchId: OWNED_BATCH_ID,
    categoryId: OWNED_CATEGORY_UUID,
    categoryName: OWNED_CATEGORY_NAME,
    timestamp: refreshTimestamp(options.lastSuccess, now),
    stories,
    totalStories: stories.length,
    domains,
    readCount: stories.length,
  };
}

export type BriefOverview = {
  ok: true;
  /** Plain-language lines about stores that could not be read. */
  notices: string[];
  sections: Array<{
    topicId: string;
    name: string;
    level: BriefTopicRef['level'];
    storyIds: string[];
    moreIds: string[];
  }>;
  quiet: BriefTopicRef[];
};

/** Brief stores that may be unreadable without failing the Brief (read as empty). */
export type BriefDegradedStore = 'seen';

const DEGRADED_NOTICES: Record<BriefDegradedStore, string> = {
  seen: 'Read history unavailable (brief-seen.json unreadable)',
};

export function buildBriefOverview(input: {
  brief: TopicBrief;
  degraded?: readonly BriefDegradedStore[];
}): BriefOverview {
  return {
    ok: true,
    notices: (input.degraded ?? []).map((store) => DEGRADED_NOTICES[store]),
    sections: input.brief.sections.map(({ topic, stories }) => ({
      topicId: topic.id,
      name: topic.name,
      level: topic.level,
      storyIds: stories.filter((s) => !s.more).map((s) => s.articleId),
      moreIds: stories.filter((s) => s.more).map((s) => s.articleId),
    })),
    quiet: input.brief.quiet,
  };
}
