import type { Notification, Pool, PoolClient } from 'pg';
import { pgErrorCode } from '../store/postgres/storeSupport.js';

/**
 * Live push (NEWS-384): after an ingest write commits, the server sends a Postgres NOTIFY on
 * one channel. The stream route listens on that channel and tells each open page which kinds
 * of data changed. No content goes out: the page re-reads `/api/dashboard`, which applies the
 * private, hidden and removed rules. No schema change and no broker.
 */

export const CHANGE_CHANNEL = 'informed_news_changes';

/**
 * The channel in use. Channels are database-wide, so a test file sets its own through
 * INFORMED_NEWS_CHANGE_CHANNEL (a plain identifier) and does not hear other files' posts.
 */
export function changeChannel(): string {
  const configured = process.env.INFORMED_NEWS_CHANGE_CHANNEL?.trim();
  return configured && /^[a-z_][a-z0-9_]{0,62}$/.test(configured) ? configured : CHANGE_CHANNEL;
}

export const CHANGE_KINDS = ['story', 'entry', 'breaking', 'cfp', 'morning'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

type Log = (message: string) => void;

/** The ingest kinds map onto the change kinds; both CFP kinds are `cfp`, and an artifact shows on stories. */
export function changeKindOf(ingestKind: string): ChangeKind | null {
  if (ingestKind === 'cfp_item' || ingestKind === 'cfp_day_note') return 'cfp';
  if (ingestKind === 'artifact') return 'story';
  return (CHANGE_KINDS as readonly string[]).includes(ingestKind) ? (ingestKind as ChangeKind) : null;
}

/** A NOTIFY payload: the sorted, unique kinds, and nothing else. */
export function changePayload(kinds: Iterable<ChangeKind>): string {
  return JSON.stringify({ kinds: [...new Set(kinds)].sort() });
}

/** Reads a payload back; anything else (another sender, a bad shape) is ignored. */
export function parseChangePayload(payload: string | undefined): ChangeKind[] | null {
  if (payload === undefined) return null;
  try {
    const value: unknown = JSON.parse(payload);
    if (typeof value !== 'object' || value === null || !('kinds' in value)) return null;
    const { kinds } = value as { kinds: unknown };
    if (!Array.isArray(kinds) || kinds.length === 0) return null;
    if (!kinds.every((kind) => typeof kind === 'string' && changeKindOf(kind) === kind)) return null;
    return kinds as ChangeKind[];
  } catch {
    return null;
  }
}

/**
 * Called after a write has committed. A failed notify is logged and never fails the write:
 * open pages still catch up on their 5-minute re-check.
 */
export async function notifyChange(pool: Pool, kinds: Iterable<ChangeKind>, warn: Log = console.error): Promise<void> {
  const list = [...new Set(kinds)];
  if (list.length === 0) return;
  try {
    await pool.query('SELECT pg_notify($1, $2)', [changeChannel(), changePayload(list)]);
  } catch (error) {
    warn(`Live push notify failed (${pgErrorCode(error) ?? (error instanceof Error ? error.name : 'error')})`);
  }
}

export type ChangeListener = (kinds: ChangeKind[]) => void;

export type ChangeFeed = {
  /** Starts listening on the first subscriber. Returns the unsubscribe. */
  subscribe: (listener: ChangeListener) => () => void;
  /** Subscribers right now (for tests). */
  size: () => number;
  close: () => Promise<void>;
};

const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/**
 * One LISTEN connection for the whole server, held only while a page is listening. It is a
 * pooled client kept out of the pool; it goes back when the last subscriber leaves. A lost
 * connection is reopened with backoff; pages keep their stream meanwhile and catch up on
 * their own re-check.
 */
export function createChangeFeed(pool: Pool, options: { warn?: Log; retryMs?: readonly number[] } = {}): ChangeFeed {
  const warn = options.warn ?? ((message) => console.error(message));
  const retryMs = options.retryMs ?? RETRY_MS;
  const listeners = new Set<ChangeListener>();
  const channel = changeChannel();
  let client: PoolClient | null = null;
  let opening: Promise<void> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  let closed = false;

  const onNotification = (message: Notification): void => {
    if (message.channel !== channel) return;
    const kinds = parseChangePayload(message.payload);
    if (kinds === null) return;
    for (const listener of [...listeners]) {
      try {
        listener(kinds);
      } catch {
        // One page's failed write must not stop the others.
      }
    }
  };

  /** Our own error handler on each client, so release removes only ours (pg-pool keeps its own). */
  const errorHandlers = new WeakMap<PoolClient, (error: Error) => void>();

  function drop(held: PoolClient, broken?: Error): void {
    held.removeListener('notification', onNotification);
    const handler = errorHandlers.get(held);
    if (handler !== undefined) held.removeListener('error', handler);
    errorHandlers.delete(held);
    held.release(broken);
  }

  function scheduleRetry(): void {
    if (closed || listeners.size === 0 || retryTimer !== null) return;
    const wait = retryMs[Math.min(failures, retryMs.length - 1)] ?? 30_000;
    failures += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void open();
    }, wait);
    retryTimer.unref?.();
  }

  async function open(): Promise<void> {
    if (closed || client !== null || listeners.size === 0) return;
    opening ??= (async () => {
      let held: PoolClient | null = null;
      try {
        held = await pool.connect();
        held.on('notification', onNotification);
        const current = held;
        const onError = (error: Error): void => {
          warn(`Live push listener lost its connection (${pgErrorCode(error) ?? error.name})`);
          if (client === current) {
            client = null;
            drop(current, error);
          }
          scheduleRetry();
        };
        errorHandlers.set(held, onError);
        held.on('error', onError);
        await held.query(`LISTEN ${channel}`);
        if (closed || listeners.size === 0) {
          await held.query(`UNLISTEN ${channel}`).catch(() => undefined);
          drop(held);
          return;
        }
        client = held;
        // After a lost connection, notifications in the gap were missed: tell every page to read.
        const recovered = failures > 0;
        failures = 0;
        if (recovered) onNotification({ channel, payload: changePayload(CHANGE_KINDS), processId: 0 });
      } catch (error) {
        warn(`Live push listener could not start (${pgErrorCode(error) ?? (error instanceof Error ? error.name : 'error')})`);
        if (held !== null) drop(held, error instanceof Error ? error : new Error(String(error)));
        scheduleRetry();
      }
    })().finally(() => {
      opening = null;
    });
    return opening;
  }

  async function stop(): Promise<void> {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    await opening;
    // A page subscribed while the connect was finishing: keep listening for it.
    if (listeners.size > 0 && !closed) return;
    const held = client;
    client = null;
    if (held === null) return;
    try {
      await held.query(`UNLISTEN ${channel}`);
      drop(held);
    } catch (error) {
      drop(held, error instanceof Error ? error : new Error(String(error)));
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      void open();
      return () => {
        if (!listeners.delete(listener)) return;
        if (listeners.size === 0) void stop();
      };
    },
    size: () => listeners.size,
    async close() {
      closed = true;
      listeners.clear();
      await stop();
    },
  };
}
