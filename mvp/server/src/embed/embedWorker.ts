import type { IngestConfig } from '../ingest/openIngest.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import { createEmbedder, type Embedder, EmbedRefusedError, EmbedUnavailableError, readEmbedUrl } from './embedClient.js';
import { type EmbedItem, embedText } from './embedText.js';
import { itemKey, openVectorStore, type VectorStore } from './vectorStore.js';

/**
 * Gives story entries, Breaking items and CFP items a vector (NEWS-481;
 * docs/decisions/2026-12-27-embed-worker-design.md). There is no queue: once a minute it looks
 * for items with no vector and works through them, newest first, so old items are caught up the
 * same way and an outage loses nothing. It never throws, and ingest does not know about it.
 */

export const EMBED_CHECK_MS = 60_000;
const BATCH = 8;
/** A text the model server refuses is left alone this long, so it can't hold up the others. */
const SKIP_MS = 60 * 60_000;
const PROBE = 'title: none | text: test';

type Log = (message: string) => void;

/** Short and safe to log: never an item's text or a database message, which can carry values. */
function reasonOf(error: unknown): string {
  if (error instanceof EmbedUnavailableError || error instanceof EmbedRefusedError) return error.message;
  return `database or network error ${pgErrorCode(error) ?? 'with no code'}`;
}

/** One pass at a time. Call the returned function to run a pass; it resolves when nothing more can be done now. */
export function createEmbedPass(deps: {
  ready: () => Promise<void>;
  openStore: () => Promise<VectorStore | null>;
  embedder: Embedder;
  log: Log;
  now?: () => number;
}): () => Promise<void> {
  const now = deps.now ?? Date.now;
  const skipUntil = new Map<string, number>();
  let running = false;
  /** The last problem logged, so an outage is one line and not one a minute. */
  let problem: string | null = null;

  const embedAndSave = async (store: VectorStore, items: EmbedItem[]) =>
    store.save(items, await deps.embedder.embed(items.map(embedText)));

  /** Embeds and stores a batch, leaving out for an hour any text the server refuses. */
  async function embedBatch(store: VectorStore, items: EmbedItem[]): Promise<void> {
    try {
      return await embedAndSave(store, items);
    } catch (error) {
      if (!(error instanceof EmbedRefusedError)) throw error;
    }
    // One text can fail the whole request. A plain word tells whether the server is at fault instead.
    try {
      await deps.embedder.embed([PROBE]);
    } catch (error) {
      throw error instanceof EmbedRefusedError ? new EmbedUnavailableError(`it refuses every text: ${error.message}`) : error;
    }
    for (const item of items) {
      try {
        await embedAndSave(store, [item]);
      } catch (error) {
        if (!(error instanceof EmbedRefusedError)) throw error;
        skipUntil.set(itemKey(item), now() + SKIP_MS);
        deps.log(`Embed worker: skipped ${itemKey(item)} for an hour (${error.message})`);
      }
    }
  }

  async function pass(): Promise<number> {
    await deps.ready();
    const store = await deps.openStore();
    if (store === null) throw new EmbedUnavailableError('pgvector is not installed in this database');
    let done = 0;
    let checked = false;
    for (;;) {
      for (const [key, until] of skipUntil) if (until <= now()) skipUntil.delete(key);
      const items = await store.waiting(BATCH, [...skipUntil.keys()]);
      if (items.length === 0) return done;
      if (!checked) await deps.embedder.check();
      checked = true;
      await embedBatch(store, items);
      done += items.length;
    }
  }

  return async () => {
    if (running) return;
    running = true;
    try {
      const done = await pass();
      if (problem !== null) deps.log('Embed worker: working again');
      problem = null;
      if (done > BATCH) deps.log(`Embed worker: caught up, ${done} items`);
    } catch (error) {
      const reason = reasonOf(error);
      if (reason !== problem) deps.log(`Embed worker: waiting (${reason}); tries again every minute`);
      problem = reason;
    } finally {
      running = false;
    }
  };
}

/** Starts the worker when EMBED_URL is set and there is a database. Returns whether it is on. */
export function startEmbedWorker(
  env: NodeJS.ProcessEnv,
  ingest: IngestConfig,
  log: Log = (message) => console.log(message),
): boolean {
  let url: string | null;
  try {
    url = readEmbedUrl(env);
  } catch (error) {
    log(`Embed worker off (${error instanceof Error ? error.message : String(error)})`);
    return false;
  }
  const { pool } = ingest;
  if (url === null || pool === null) {
    log(`Embed worker off (${url === null ? 'EMBED_URL is not set' : 'no database'})`);
    return false;
  }
  const pass = createEmbedPass({
    ready: ingest.ready,
    openStore: () => openVectorStore(pool),
    embedder: createEmbedder(url),
    log,
  });
  log('Embed worker on');
  void pass();
  setInterval(() => void pass(), EMBED_CHECK_MS).unref();
  return true;
}
