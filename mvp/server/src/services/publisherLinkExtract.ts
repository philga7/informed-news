import * as cheerio from 'cheerio';
import { MAX_PAGE_URL_CHARS } from './publisherBodyExtract.js';

const CONTENT_SELECTORS = [
  'article',
  '.entry-content',
  '.post-content',
  '.entry',
  'main',
  '#content',
];

function isExternalHttpLink(href: string | undefined, sourceDomain: string): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('mailto:')) return false;
  if (trimmed.startsWith('javascript:')) return false;
  if (trimmed.length > MAX_PAGE_URL_CHARS) return false;

  try {
    const absolute = new URL(trimmed, `https://${sourceDomain}`);
    if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') return false;
    const host = absolute.hostname.replace(/^www\./, '');
    return !host.includes(sourceDomain);
  } catch {
    return false;
  }
}

function resolveHref(href: string, pageUrl: string): string | null {
  try {
    const resolved = new URL(href, pageUrl).href;
    return resolved.length > MAX_PAGE_URL_CHARS ? null : resolved;
  } catch {
    return href.startsWith('http') ? href : null;
  }
}

/**
 * Find the first external http(s) link under a CSS selector (or document-wide when selector is null).
 */
function firstExternalLink(
  $: ReturnType<typeof cheerio.load>,
  pageUrl: string,
  sourceDomain: string,
  scopeSelector: string | null,
): string | null {
  const nodes = scopeSelector ? $(scopeSelector).first().find('a[href]') : $('a[href]');
  let found: string | null = null;

  nodes.each((_i, el) => {
    const href = $(el).attr('href');
    if (!isExternalHttpLink(href, sourceDomain) || !href) return;
    found = resolveHref(href, pageUrl);
    // Stop scanning once a link is found (returning false ends cheerio's each).
    return found ? false : undefined;
  });

  return found;
}

/** Pure HTML → first external link (no network). Used by the page parse worker. */
export function extractPublisherUrl(
  html: string,
  pageUrl: string,
  sourceDomain: string,
): string | null {
  const $ = cheerio.load(html);

  for (const selector of CONTENT_SELECTORS) {
    if ($(selector).length === 0) continue;
    const found = firstExternalLink($, pageUrl, sourceDomain, selector);
    if (found) return found;
  }

  return firstExternalLink($, pageUrl, sourceDomain, null);
}
