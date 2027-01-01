import type { Article } from '../types/article.js';

/** Tiny English stop words so title overlap is not noise. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'by',
  'with',
  'from',
  'as',
  'it',
  'its',
  'this',
  'that',
  'after',
  'over',
  'into',
  'about',
  'says',
  'said',
]);

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"')\]]+/gi;

/** Strip trailing slash, lowercase host, drop www., ignore hash. */
export function normalizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    const path = u.pathname.replace(/\/+$/, '') || '';
    return `${u.protocol}//${host}${path}${u.search}`.toLowerCase();
  } catch {
    return null;
  }
}

export function titleTokens(title: string): Set<string> {
  const tokens = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP_WORDS.has(t));
  return new Set(tokens);
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const t of a) {
    if (b.has(t)) shared += 1;
  }
  return shared / (a.size + b.size - shared);
}

export function sharedTokenCount(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const t of a) {
    if (b.has(t)) shared += 1;
  }
  return shared;
}

/** URLs this article "owns" for overlap matching. */
export function articleOwnedUrls(article: Article): Set<string> {
  const urls = new Set<string>();
  const add = (raw: string | null | undefined) => {
    if (!raw) return;
    const n = normalizeUrl(raw);
    if (n) urls.add(n);
  };
  add(article.canonicalUrl);
  add(article.publisherUrl);
  for (const c of article.citations) {
    add(c.url);
  }
  return urls;
}

/** URLs mentioned in tweet/snippet text (legacy xcancel ↔ publisher link). */
function urlsInText(...texts: Array<string | null | undefined>): Set<string> {
  const urls = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.matchAll(URL_IN_TEXT_RE)) {
      const n = normalizeUrl(match[0]);
      if (n) urls.add(n);
    }
  }
  return urls;
}

function setsIntersect(a: Set<string>, b: Set<string>): boolean {
  for (const v of a) {
    if (b.has(v)) return true;
  }
  return false;
}

/** URLs mentioned in this article's snippet, body, or title. */
export function articleMentionedUrls(article: Article): Set<string> {
  return urlsInText(article.snippet, article.bodyText, article.title);
}

/** Shared URL identity, or one side mentions the other's URL (precomputed sets). */
export function urlSetsLink(
  ownedA: Set<string>,
  mentionedA: Set<string>,
  ownedB: Set<string>,
  mentionedB: Set<string>,
): boolean {
  return (
    setsIntersect(ownedA, ownedB) ||
    setsIntersect(ownedA, mentionedB) ||
    setsIntersect(ownedB, mentionedA)
  );
}
