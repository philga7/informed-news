import { Router } from 'express';
import { ipBucket } from '../auth/signInLimiter.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { readFeaturedStory, type FeaturedStory } from '../store/postgres/featuredRead.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';

/**
 * The public featured-story read (NEWS-486; docs/decisions/2026-12-19-public-featured-story.md).
 *
 *   GET /api/public/featured   200 with the featured story's public fields, or 204
 *
 * The one route anyone can call signed out. It is mounted ahead of the JSON
 * parser and the session middleware, so it reads no body and no cookie and makes
 * no session. Only GET is answered; any other method, and any other path under
 * /api/public, falls through to the session guard (401 signed out).
 *
 * Protection, from the grill (Phil, Dec 19):
 * - The answer (the 204 too) is cached in memory for 5 minutes. `clear()` drops
 *   it; the server calls it when the featured flag changes, after any admin
 *   story change, and after any agent write. A read that started before a clear
 *   does not refill the cache with what it read. Reads that arrive while the
 *   cache is being filled wait for that one database read.
 * - Each client IP may read 60 times a minute (a fixed window per IP; an IPv6
 *   client by its /64), then gets 429 with Retry-After. The IP is `req.ip`: with
 *   the app's `trust proxy` (isTrustedPeer), X-Forwarded-For is read only through
 *   the private-range proxies in front (Caddy, the Docker hop), so a client
 *   cannot pick its own key by sending that header. Counters live in memory: the
 *   API is one process. Past 10,000 keys the oldest window is dropped, so a client
 *   with very many addresses can reset others' windows: the limit is not a hard
 *   cap per client; the cache is what keeps load off the database.
 */

export const FEATURED_CACHE_MS = 5 * 60 * 1000;
export const FEATURED_READS_PER_MINUTE = 60;
const WINDOW_MS = 60 * 1000;
/** Most IP keys held at once; the oldest window is dropped past this. */
const MAX_KEYS = 10_000;

type Window = { count: number; startedAt: number };

export type PublicFeatured = {
  router: Router;
  /** Drops the cached answer, so the next read goes to the database. */
  clear: () => void;
};

export function createPublicFeaturedRouter(deps: {
  ingest?: IngestConfig;
  /** Milliseconds now, for the cache and the rate limit (tests move it). */
  clock?: () => number;
  /** The time entries are read as of. */
  now?: () => Date;
}): PublicFeatured {
  const clock = deps.clock ?? Date.now;
  const now = deps.now ?? (() => new Date());
  const router = Router();

  let cached: { story: FeaturedStory | null; until: number } | null = null;
  // One database read at a time fills the cache: reads that arrive while it runs share it.
  let pending: Promise<FeaturedStory | null> | null = null;
  let generation = 0;
  const clear = (): void => {
    cached = null;
    pending = null;
    generation += 1;
  };

  /** Reads the featured story once for everyone waiting, and caches it unless a clear came first. */
  function fill(config: IngestConfig & { pool: NonNullable<IngestConfig['pool']> }, at: number): Promise<FeaturedStory | null> {
    if (pending !== null) return pending;
    const started = generation;
    const read = (async () => {
      await config.ready();
      return readFeaturedStory(config.pool, now());
    })();
    pending = read;
    read.then(
      (story) => {
        if (generation === started) cached = { story, until: at + FEATURED_CACHE_MS };
      },
      () => undefined,
    ).finally(() => {
      if (pending === read) pending = null;
    });
    return read;
  }

  // A Map keeps insertion order, and a key is re-inserted when its window
  // restarts, so the first key is always the oldest window.
  const windows = new Map<string, Window>();
  /** Seconds to wait, or 0 when this read may go ahead (and is counted). */
  function take(ip: string, at: number): number {
    const key = ipBucket(ip);
    let window = windows.get(key);
    if (window !== undefined && at - window.startedAt >= WINDOW_MS) {
      windows.delete(key);
      window = undefined;
    }
    if (window === undefined) {
      windows.set(key, { count: 1, startedAt: at });
      while (windows.size > MAX_KEYS) {
        const oldest = windows.keys().next().value;
        if (oldest === undefined) break;
        windows.delete(oldest);
      }
      return 0;
    }
    if (window.count >= FEATURED_READS_PER_MINUTE) {
      return Math.max(1, Math.ceil((window.startedAt + WINDOW_MS - at) / 1000));
    }
    window.count += 1;
    return 0;
  }

  router.get('/featured', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const at = clock();
    const wait = take(req.ip ?? req.socket.remoteAddress ?? 'unknown', at);
    if (wait > 0) {
      res.status(429).set('Retry-After', String(wait)).json({ error: 'too many requests' });
      return;
    }
    try {
      let story: FeaturedStory | null;
      if (cached !== null && at < cached.until) {
        story = cached.story;
      } else {
        const config = deps.ingest;
        if (!config?.pool) {
          res.status(503).json({ error: 'data unavailable' });
          return;
        }
        story = await fill({ ...config, pool: config.pool }, at);
      }
      if (story === null) {
        res.status(204).end();
        return;
      }
      res.json(story);
    } catch (error) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Public featured read failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      if (!res.headersSent) res.status(503).json({ error: 'data unavailable' });
    }
  });

  return { router, clear };
}
