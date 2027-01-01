import type { BriefRunMeta, RefreshMeta } from './brief.js';
import type { SearchProvider, TopicSearchMeta } from './topicSearch.js';
import type { TriageRunMeta } from './triage.js';

/** How close a source is to the event; the refresh counts each tier. */
export type SourceTier = 'primary' | 'sensor';

/** `xcancel` is legacy only (NEWS-123); refresh no longer creates these rows. */
export type SourceKind = 'cfp' | 'xcancel' | 'rss' | 'manual' | 'search';

/** Publisher body scrape / tweet-as-body status. */
export type BodyStatus =
  | 'ok'
  | 'unavailable'
  | 'blocked'
  | 'not_applicable'
  | 'pending';

/** Soft cap for stored body text (~8–12k chars). */
export const BODY_TEXT_MAX_CHARS = 10_000;

export type ArticleCitation = {
  label: string;
  url: string;
};

export type Article = {
  /** Stable hash of canonicalUrl */
  id: string;
  title: string;
  sourceKind: SourceKind;
  /** Primary or sensor source. Undefined treated as 'sensor'. */
  sourceTier?: SourceTier;
  /** CFP item URL or tweet URL; input to the id hash */
  canonicalUrl: string;
  citations: ArticleCitation[];
  publisherUrl: string | null;
  publisherDomain: string | null;
  /** X handle; null for CFP items */
  handle: string | null;
  publishedAt: string | null;
  /** RSS description/content only for MVP */
  snippet: string;
  /**
   * Truncated original text when available.
   * CFP: from publisher scrape. Legacy xcancel: tweet text (bodyStatus not_applicable).
   */
  bodyText: string | null;
  bodyStatus: BodyStatus;
  /** Publisher page title / og:title when scraped; null until then */
  publisherTitle: string | null;
  /** Absolute image URL from publisher og/twitter meta when scraped; null if none. */
  imageUrl: string | null;
  /** Optional caption from og:image:alt / twitter:image:alt when present. */
  imageCaption: string | null;
  /** Optional credit string (e.g. site name); not a license grant. */
  imageCredit: string | null;
  /**
   * Crude same-event group id from URL/title overlap.
   * null = ungrouped (flat list). Shared id when related; not a truth verdict.
   */
  clusterId: string | null;
  fetchedAt: string;
  /** Desired topics whose search found this article; absent when never found by topic search */
  topicIds?: string[];
  /** Search providers that returned this article; absent when never found by topic search */
  searchProviders?: SearchProvider[];
  /** Google News article link (query stripped) when Google returned it; null/absent otherwise */
  googleNewsUrl?: string | null;
  /**
   * Last time topic search returned this article after it was stored (search skips stored
   * stories, so fetchedAt doesn't move); read by article retention only. Absent when never.
   */
  searchSeenAt?: string;
};

export function truncateBodyText(
  text: string,
  maxChars: number = BODY_TEXT_MAX_CHARS,
): string {
  if (text.length <= maxChars) {
    return text;
  }
  return text.slice(0, maxChars);
}

type ArticleBody = Pick<Article, 'bodyStatus' | 'bodyText'>;

/**
 * The body text usable for framing, trimmed: publisher scrape `ok` or legacy xcancel tweet-as-body
 * (`not_applicable`) with non-blank text; otherwise null.
 */
export function usableBodyText(article: ArticleBody): string | null {
  if (article.bodyStatus !== 'ok' && article.bodyStatus !== 'not_applicable') {
    return null;
  }
  return article.bodyText?.trim() || null;
}

/** Optional fetch/run metadata stored alongside articles */
export type StoreMeta = {
  lastFetchAt: string | null;
  lastError: string | null;
  /** Per-provider topic search status from the last refresh */
  topicSearch?: TopicSearchMeta | null;
  /** Triage run summary from the last refresh */
  triage?: TriageRunMeta | null;
  /** Last refresh attempt and last successful refresh (manual, timer or startup) */
  refresh?: RefreshMeta | null;
  /** Brief summary run from the last refresh */
  brief?: BriefRunMeta | null;
};
