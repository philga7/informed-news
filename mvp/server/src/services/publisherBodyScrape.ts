import { isRetryableNetworkError } from './isRetryableNetworkError.js';
import { logSafe } from './logSafe.js';
import { PageParseError, pageParser } from './pageParse.js';
import { hostnameOf, type PublisherBodyResult } from './publisherBodyExtract.js';
import { USER_AGENT } from './userAgent.js';

export { extractPublisherBodyFromHtml, type PublisherBodyResult } from './publisherBodyExtract.js';

const FETCH_TIMEOUT_MS = 15_000;
const MAX_RETRIES = 1;

const BLOCKED_HTTP = new Set([401, 402, 403]);

function emptyResult(bodyStatus: 'unavailable' | 'blocked'): PublisherBodyResult {
  return {
    bodyText: null,
    bodyStatus,
    publisherTitle: null,
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
    publishedAt: null,
  };
}

/** Do not scrape X / Twitter pages (legacy xcancel rows already carry tweet text). */
export function isBlockedPublisherHost(url: string): boolean {
  const host = hostnameOf(url);
  if (!host) return true;
  return (
    host === 'x.com' ||
    host === 'twitter.com' ||
    host === 'mobile.twitter.com' ||
    host.endsWith('.x.com') ||
    host.endsWith('.twitter.com')
  );
}

async function fetchHtml(
  url: string,
  retryCount: number,
  signal: AbortSignal,
  maxRetries: number,
): Promise<Response> {
  try {
    return await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal,
      redirect: 'follow',
    });
  } catch (err) {
    if (!signal.aborted && isRetryableNetworkError(err) && retryCount < maxRetries) {
      console.warn(
        `Network error fetching body ${logSafe(url)}, retrying (${retryCount + 1}/${maxRetries})...`,
      );
      return fetchHtml(url, retryCount + 1, signal, maxRetries);
    }
    throw err;
  }
}

function parseBody(html: string, pageUrl: string): Promise<PublisherBodyResult> {
  return pageParser.parse({ kind: 'body', html, pageUrl });
}

function warnFailed(publisherUrl: string, err: unknown): void {
  console.warn(`Publisher body scrape failed for ${logSafe(publisherUrl)}: ${logSafe(err)}`);
}

/**
 * Best-effort publisher body scrape. Never throws for caller convenience —
 * failures become unavailable/blocked. Does not bypass paywalls.
 * `timeoutMs` bounds the download: headers, body, and any retry. The parse has its own limit (pageParse.ts).
 */
export async function scrapePublisherBody(
  publisherUrl: string | null | undefined,
  opts: { timeoutMs?: number; retries?: number } = {},
): Promise<PublisherBodyResult> {
  if (!publisherUrl || isBlockedPublisherHost(publisherUrl)) {
    return emptyResult('unavailable');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    const response = await fetchHtml(
      publisherUrl,
      0,
      controller.signal,
      opts.retries ?? MAX_RETRIES,
    );

    if (BLOCKED_HTTP.has(response.status)) {
      try {
        const extracted = await parseBody(await response.text(), publisherUrl);
        return { ...extracted, bodyText: null, bodyStatus: 'blocked' };
      } catch (err) {
        if (err instanceof PageParseError) warnFailed(publisherUrl, err);
        return emptyResult('blocked');
      }
    }

    if (!response.ok) {
      console.warn(`Publisher body HTTP ${response.status} for ${logSafe(publisherUrl)}`);
      return emptyResult('unavailable');
    }

    return await parseBody(await response.text(), publisherUrl);
  } catch (err) {
    warnFailed(publisherUrl, err);
    return emptyResult('unavailable');
  } finally {
    clearTimeout(timer);
    // Releases the socket of an error response whose body was never read.
    controller.abort();
  }
}
