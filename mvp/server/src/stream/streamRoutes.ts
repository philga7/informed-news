import { Router, type Request, type Response } from 'express';
import type { AdminRule } from '../auth/admin.js';
import { viewerFrom } from '../dashboard/dashboardRoutes.js';
import { morningOn } from '../dashboard/morningAccess.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import { createChangeFeed, type ChangeFeed, type ChangeKind } from './changeFeed.js';

/**
 * `GET /api/stream` (NEWS-384): server-sent events for Home. Mounted after the API session
 * guard, so a signed-out request gets 401 and the session (and the account behind it) is
 * checked on connect; one that could not be checked gets 503 (NEWS-526). Each event names only the kinds that changed; the page re-reads
 * `/api/dashboard`. A keep-alive comment goes out every 25 s, so a proxy idle timeout longer
 * than that never closes the stream (NEWS-381). After `maxAgeMs` the server says `bye` and
 * closes; the page reconnects at once, which checks the session again, so a stream left open
 * by a session that was signed out (NEWS-371) ends then. A session without Morning (NEWS-446)
 * never hears `morning`: it is taken out of each event, and an event left with no kinds is not sent. That is decided on connect, so a
 * changed Morning setting applies from the next connect.
 */

export const KEEP_ALIVE_MS = 25_000;
export const STREAM_MAX_AGE_MS = 10 * 60_000;

export type StreamOptions = {
  keepAliveMs?: number;
  maxAgeMs?: number;
  /** A test may pass its own feed. */
  feed?: ChangeFeed | null;
};

export function createStreamRouter(
  ingest: IngestConfig | undefined,
  /** Who reads Morning (NEWS-446): the admin rule, required so no caller skips the decision. */
  rule: AdminRule,
  options: StreamOptions = {},
): Router {
  const router = Router();
  const keepAliveMs = options.keepAliveMs ?? KEEP_ALIVE_MS;
  const maxAgeMs = options.maxAgeMs ?? STREAM_MAX_AGE_MS;
  const feed: ChangeFeed | null = options.feed !== undefined ? options.feed : ingest?.pool ? createChangeFeed(ingest.pool) : null;

  router.get('/stream', (req, res: Response) => {
    if (feed === null) {
      res.status(503).json({ ok: false, error: 'live push needs the database' });
      return;
    }
    void openStream(req, res, feed);
  });

  /** NEWS-446: whether this session hears `morning`. A failed read means no (fail closed). */
  async function hearsMorning(req: Request, res: Response): Promise<boolean> {
    const pool = ingest?.pool ?? null;
    try {
      if (pool !== null && ingest) await ingest.ready();
      return await morningOn(pool, viewerFrom(req, res, rule.operatorEmail), req, res, rule);
    } catch (error: unknown) {
      const name = error instanceof Error ? error.name : typeof error;
      console.error(`Stream Morning check failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
      return false;
    }
  }

  async function openStream(req: Request, res: Response, feed: ChangeFeed): Promise<void> {
    // Listen at once and hold what arrives while the setting is read, so no change is lost.
    const held: ChangeKind[][] = [];
    let deliver: ((changed: ChangeKind[]) => void) | null = null;
    const unsubscribe = feed.subscribe((changed) => {
      if (deliver) deliver(changed);
      else held.push(changed);
    });
    const morning = await hearsMorning(req, res);
    // The page may have gone while the setting was read: then there is nothing to open.
    if (req.destroyed || res.closed || res.writableEnded) {
      unsubscribe();
      return;
    }
    res.status(200);
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // nginx and similar proxies: pass each event through at once.
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    req.socket.setKeepAlive(true);
    req.socket.setNoDelay(true);
    req.socket.setTimeout(0);

    let open = true;
    const write = (chunk: string): void => {
      if (open) res.write(chunk);
    };
    // A comment first, so a proxy that waits for the first bytes sends the headers on.
    write(': connected\n\n');

    deliver = (changed) => {
      const kinds = morning ? changed : changed.filter((kind) => kind !== 'morning');
      if (kinds.length === 0) return;
      write(`event: change\ndata: ${JSON.stringify({ kinds })}\n\n`);
    };
    for (const changed of held.splice(0)) deliver(changed);
    const keepAlive = setInterval(() => write(': keep-alive\n\n'), keepAliveMs);
    const maxAge = setTimeout(() => {
      write('event: bye\ndata: {}\n\n');
      finish();
      res.end();
    }, maxAgeMs);

    function finish(): void {
      if (!open) return;
      open = false;
      clearInterval(keepAlive);
      clearTimeout(maxAge);
      unsubscribe();
    }

    req.on('close', finish);
    res.on('close', finish);
  }

  return router;
}
