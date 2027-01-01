import { isRetryableNetworkError } from './isRetryableNetworkError.js';
import { logSafe } from './logSafe.js';
import { pageParser } from './pageParse.js';
import { USER_AGENT } from './userAgent.js';

const DEFAULT_SOURCE_DOMAIN = 'citizenfreepress.com';
const FETCH_TIMEOUT_MS = 15_000;
const MAX_RETRIES = 1;

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

async function fetchPublisherPage(
  pageUrl: string,
  retryCount: number,
  signal: AbortSignal,
  maxRetries: number,
): Promise<Response> {
  try {
    return await fetch(pageUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal,
    });
  } catch (err) {
    if (!signal.aborted && isRetryableNetworkError(err) && retryCount < maxRetries) {
      console.warn(
        `Network error scraping ${logSafe(pageUrl)}, retrying (${retryCount + 1}/${maxRetries})...`,
      );
      return fetchPublisherPage(pageUrl, retryCount + 1, signal, maxRetries);
    }
    throw err;
  }
}

/**
 * Scrape a CFP (aggregator) article page for the original publisher URL.
 * Prefers links inside common content containers; falls back to first page-wide external link.
 * Returns null when no external publisher link is found (caller keeps canonicalUrl).
 * `timeoutMs` bounds the download: headers, body, and any retry. A timeout is never retried.
 * The parse has its own limit (pageParse.ts).
 */
export async function scrapePublisherUrl(
  pageUrl: string,
  sourceDomain: string = DEFAULT_SOURCE_DOMAIN,
  opts: { timeoutMs?: number; retries?: number } = {},
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? FETCH_TIMEOUT_MS);

  try {
    const response = await fetchPublisherPage(
      pageUrl,
      0,
      controller.signal,
      opts.retries ?? MAX_RETRIES,
    );
    if (!response.ok) {
      console.warn(`Publisher scrape HTTP ${response.status} for ${logSafe(pageUrl)}`);
      return null;
    }

    return await pageParser.parse({
      kind: 'link',
      html: await response.text(),
      pageUrl,
      sourceDomain,
    });
  } catch (err) {
    console.warn(`Publisher scrape failed for ${logSafe(pageUrl)}: ${logSafe(err)}`);
    return null;
  } finally {
    clearTimeout(timer);
    // Releases the socket of an error response whose body was never read.
    controller.abort();
  }
}

/** Derive publisher domain from a resolved publisher URL, or null. */
export function publisherDomainFromUrl(publisherUrl: string | null): string | null {
  if (!publisherUrl) return null;
  return hostnameOf(publisherUrl);
}
