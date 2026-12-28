import { createEmbedder, type Embedder, EmbedRefusedError, EmbedUnavailableError, readEmbedUrl } from './embedClient.js';

/**
 * Turns the words of a search into a vector (NEWS-533), or null when the model can't do it now:
 * the search box then shows word matches only. The words go to the model's own container and
 * nowhere else, and never into a log line.
 */
export type QueryVector = (query: string) => Promise<number[] | null>;

/** The embed worker can hold the model for a minute while it catches up, and a search can't wait for that. */
const LIMITS = { checkMs: 250, embedMs: 500 };
/** How long one look at which model is served is trusted. */
const CHECK_EVERY_MS = 60_000;

/** EmbeddingGemma 2's search prompt, the partner of the document prompt in embedText.ts. */
export function queryText(query: string): string {
  return `task: search result | query: ${query}`;
}

export function createQueryVector(
  embedder: Embedder,
  log: (message: string) => void = (message) => console.log(message),
  now: () => number = Date.now,
): QueryVector {
  let checkedAt = Number.NEGATIVE_INFINITY;
  /** The last problem logged, so an outage is one line and not one a search. */
  let problem: string | null = null;
  return async (query) => {
    try {
      if (now() - checkedAt >= CHECK_EVERY_MS) {
        await embedder.check();
        checkedAt = now();
      }
      const [vector] = await embedder.embed([queryText(query)]);
      if (problem !== null) log('Search by meaning: working again');
      problem = null;
      return vector ?? null;
    } catch (error) {
      checkedAt = Number.NEGATIVE_INFINITY;
      const known = error instanceof EmbedUnavailableError || error instanceof EmbedRefusedError;
      const reason = known ? error.message : 'unexpected error';
      if (reason !== problem) log(`Search by meaning: word matches only (${reason})`);
      problem = reason;
      return null;
    }
  };
}

/** Undefined when EMBED_URL is unset or refused; the embed worker logs which. */
export function openQueryVector(env: NodeJS.ProcessEnv): QueryVector | undefined {
  try {
    const url = readEmbedUrl(env);
    return url === null ? undefined : createQueryVector(createEmbedder(url, fetch, LIMITS));
  } catch {
    return undefined;
  }
}
