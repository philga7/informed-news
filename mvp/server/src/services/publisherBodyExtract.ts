import * as cheerio from 'cheerio';
import type { BodyStatus } from '../types/article.js';
import { truncateBodyText } from '../types/article.js';

/** Below this, treat extracted text as empty/boilerplate. */
const MIN_BODY_CHARS = 200;

/**
 * The main thread reads these again whenever a story is added (the same-story check compares titles), so a
 * page must not be able to hand back a huge one (NEWS-561).
 */
export const MAX_TITLE_CHARS = 500;
export const MAX_PAGE_URL_CHARS = 2_048;

const CONTENT_SELECTORS = [
  'article',
  '[itemprop="articleBody"]',
  '.article-body',
  '.article-content',
  '.story-body',
  '.entry-content',
  '.post-content',
  '.post-body',
  '.entry',
  'main',
  '#content',
];

const STRIP_SELECTORS = [
  'script',
  'style',
  'noscript',
  'nav',
  'header',
  'footer',
  'aside',
  'iframe',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '.advertisement',
  '.ad',
  '.ads',
  '.social-share',
  '.share-buttons',
  '.newsletter',
  '.paywall',
  '.subscription',
];

const PAYWALL_PATTERNS = [
  /subscribe\s+to\s+(continue|read|unlock)/i,
  /sign\s+in\s+to\s+(continue|read)/i,
  /create\s+an?\s+account\s+to\s+(continue|read)/i,
  /already\s+a\s+subscriber/i,
  /this\s+article\s+is\s+for\s+subscribers/i,
  /metered\s+paywall/i,
  /remaining\s+free\s+articles/i,
];

export type PublisherBodyResult = {
  bodyText: string | null;
  bodyStatus: Extract<BodyStatus, 'ok' | 'unavailable' | 'blocked'>;
  publisherTitle: string | null;
  imageUrl: string | null;
  imageCaption: string | null;
  imageCredit: string | null;
  /** ISO publish time from page metadata; null when absent, invalid, or nothing was parsed. */
  publishedAt: string | null;
};

export function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveImageUrl(raw: string, baseUrl?: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (isHttpUrl(trimmed)) return trimmed;
  if (!baseUrl) return null;
  try {
    const u = new URL(trimmed, baseUrl);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function extractImageMeta(
  $: cheerio.CheerioAPI,
  baseUrl?: string,
): Pick<PublisherBodyResult, 'imageUrl' | 'imageCaption' | 'imageCredit'> {
  const rawUrl =
    $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    $('meta[name="twitter:image:src"]').attr('content') ||
    '';

  const imageUrl = rawUrl ? resolveImageUrl(rawUrl, baseUrl) : null;
  if (!imageUrl || imageUrl.length > MAX_PAGE_URL_CHARS) {
    return { imageUrl: null, imageCaption: null, imageCredit: null };
  }

  const rawCaption =
    $('meta[property="og:image:alt"]').attr('content') ||
    $('meta[name="twitter:image:alt"]').attr('content') ||
    null;
  const imageCaption = rawCaption && rawCaption.trim() ? shortText(rawCaption) : null;

  const imageCredit = baseUrl ? hostnameOf(baseUrl) : null;
  return { imageUrl, imageCaption, imageCredit };
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** One line of at most MAX_TITLE_CHARS, never cut through the middle of an emoji. */
function shortText(text: string): string {
  return normalizeWhitespace(text)
    .slice(0, MAX_TITLE_CHARS)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim();
}

function looksPaywalled(html: string, text: string): boolean {
  const haystack = `${html}\n${text}`;
  return PAYWALL_PATTERNS.some((re) => re.test(haystack));
}

function extractTitle($: cheerio.CheerioAPI): string | null {
  const og =
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content');
  if (og && og.trim()) {
    return shortText(og);
  }
  const title = $('title').first().text();
  if (title && title.trim()) {
    return shortText(title);
  }
  const h1 = $('h1').first().text();
  if (h1 && h1.trim()) {
    return shortText(h1);
  }
  return null;
}

const DATE_META_SELECTORS = [
  'meta[property="article:published_time"]',
  'meta[property="og:article:published_time"]',
  'meta[itemprop="datePublished"]',
  'meta[name="pubdate" i], meta[name="publishdate" i], meta[name="date" i], meta[name="dc.date" i]',
];

function normalizeDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const date = new Date(raw.trim());
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function jsonLdDatePublished(value: unknown): string | null {
  const nodes = Array.isArray(value) ? value : [value];
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const record = node as Record<string, unknown>;
    const own = normalizeDate(record.datePublished);
    if (own) return own;
    if (Array.isArray(record['@graph'])) {
      const fromGraph = jsonLdDatePublished(record['@graph']);
      if (fromGraph) return fromGraph;
    }
  }
  return null;
}

/** Must run before `extractMainText`, which strips scripts/headers from the document. */
function extractPublishedAt($: cheerio.CheerioAPI): string | null {
  for (const selector of DATE_META_SELECTORS) {
    let found: string | null = null;
    $(selector).each((_i, el) => {
      found = normalizeDate($(el).attr('content'));
      return found === null;
    });
    if (found) return found;
  }

  let fromJsonLd: string | null = null;
  $('script[type="application/ld+json"]').each((_i, el) => {
    try {
      fromJsonLd = jsonLdDatePublished(JSON.parse($(el).text()));
    } catch {
      fromJsonLd = null;
    }
    return fromJsonLd === null;
  });
  if (fromJsonLd) return fromJsonLd;

  return normalizeDate($('time[datetime]').first().attr('datetime'));
}

function stripSmallForms($: cheerio.CheerioAPI): void {
  // DotNetNuke (war.gov / defense.gov) wraps the whole page in <form id="Form">.
  // Keep forms that carry article-length text; drop login/search shells.
  $('form').each((_i, el) => {
    const $form = $(el);
    const text = normalizeWhitespace($form.text());
    if (text.length < MIN_BODY_CHARS) {
      $form.remove();
    }
  });
}

function extractMainText($: cheerio.CheerioAPI): string {
  const root = $.root();
  root.find(STRIP_SELECTORS.join(', ')).remove();
  stripSmallForms($);

  for (const selector of CONTENT_SELECTORS) {
    const node = $(selector).first();
    if (node.length === 0) continue;
    const text = normalizeWhitespace(node.text());
    if (text.length >= MIN_BODY_CHARS) {
      return text;
    }
  }

  // Fallback: concatenate paragraph text from the cleaned document.
  const paragraphs: string[] = [];
  $('p').each((_i, el) => {
    const t = normalizeWhitespace($(el).text());
    if (t.length > 40) {
      paragraphs.push(t);
    }
  });
  return normalizeWhitespace(paragraphs.join(' '));
}

/**
 * Pure HTML → body fields (no network). Used by the page parse worker + unit tests.
 */
export function extractPublisherBodyFromHtml(
  html: string,
  baseUrl?: string,
): PublisherBodyResult {
  const $ = cheerio.load(html);
  const publisherTitle = extractTitle($);
  const image = extractImageMeta($, baseUrl);
  const publishedAt = extractPublishedAt($);
  const rawText = extractMainText($);
  const bodyText = rawText ? truncateBodyText(rawText) : null;
  const meta = { publisherTitle, ...image, publishedAt };

  if (looksPaywalled(html, rawText) && (!bodyText || bodyText.length < MIN_BODY_CHARS * 2)) {
    return { bodyText: null, bodyStatus: 'blocked', ...meta };
  }

  if (!bodyText || bodyText.length < MIN_BODY_CHARS) {
    if (looksPaywalled(html, rawText)) {
      return { bodyText: null, bodyStatus: 'blocked', ...meta };
    }
    return { bodyText: null, bodyStatus: 'unavailable', ...meta };
  }

  return { bodyText, bodyStatus: 'ok', ...meta };
}
