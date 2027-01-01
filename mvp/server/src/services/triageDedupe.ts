/** Whether two stories are the same, and a seed's outlets (NEWS-87). Pure — no I/O. */
import type { Article } from '../types/article.js';
import {
  articleMentionedUrls,
  articleOwnedUrls,
  jaccard,
  sharedTokenCount,
  titleTokens,
  urlSetsLink,
} from './clusterArticles.js';
import { publisherDomainFromUrl } from './publisherScrape.js';
import { normalizeTitleForMatch } from './searchUrl.js';
import { normalizeOutletDomain } from './triageKeywords.js';
import {
  SIMILAR_TITLE_JACCARD_MIN,
  SIMILAR_TITLE_MIN_SHARED_TOKENS,
  SYNDICATION_MIN_TITLE_TOKENS,
} from './triageConfig.js';

type DedupeCandidate = { article: Article; topicIds: string[] };

type DedupeFeatures = {
  topicIds: string[];
  normalizedTitle: string;
  tokens: Set<string>;
  ownedUrls: Set<string>;
  mentionedUrls: Set<string>;
};

function dedupeFeatures(c: DedupeCandidate): DedupeFeatures {
  return {
    topicIds: c.topicIds,
    normalizedTitle: normalizeTitleForMatch(c.article.title),
    tokens: titleTokens(c.article.title),
    ownedUrls: articleOwnedUrls(c.article),
    mentionedUrls: articleMentionedUrls(c.article),
  };
}

function featuresAreDuplicates(a: DedupeFeatures, b: DedupeFeatures): boolean {
  if (urlSetsLink(a.ownedUrls, a.mentionedUrls, b.ownedUrls, b.mentionedUrls)) return true;
  if (
    a.normalizedTitle !== '' &&
    a.normalizedTitle === b.normalizedTitle &&
    a.tokens.size >= SYNDICATION_MIN_TITLE_TOKENS
  ) {
    return true;
  }
  return (
    a.topicIds.some((id) => b.topicIds.includes(id)) &&
    sharedTokenCount(a.tokens, b.tokens) >= SIMILAR_TITLE_MIN_SHARED_TOKENS &&
    jaccard(a.tokens, b.tokens) >= SIMILAR_TITLE_JACCARD_MIN
  );
}

/**
 * Same story: shared/mentioned URL, syndication (identical normalized
 * headline of ≥ SYNDICATION_MIN_TITLE_TOKENS tokens on any outlet), or similar
 * headlines within a shared topic (same outlet or not).
 */
export function storiesAreDuplicates(a: DedupeCandidate, b: DedupeCandidate): boolean {
  return featuresAreDuplicates(dedupeFeatures(a), dedupeFeatures(b));
}

/** A manual seed's outlets: distinct hosts of its save-time URLs. Minimum 1. */
export function seedOutletCount(seed: Article): number {
  const outlets = new Set<string>();
  for (const { url } of seed.citations) {
    const domain = normalizeOutletDomain(publisherDomainFromUrl(url));
    if (domain) outlets.add(domain);
  }
  return Math.max(1, outlets.size);
}
