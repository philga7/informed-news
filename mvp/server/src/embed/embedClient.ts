/**
 * The model server (NEWS-481): llama.cpp's llama-server with EmbeddingGemma 2, in its own
 * container on a private Docker network (compose.embed.yaml).
 */

/** The name the container serves the model under. A server with another model is refused. */
export const SERVED_MODEL = 'embeddinggemma-2-q8_0';
/** The model's own vector length, and the length stored. */
const FULL_DIMS = 768;
export const EMBED_DIMS = 256;
/** Eight article-length texts take about a minute on one thread. */
const EMBED_TIMEOUT_MS = 240_000;
const CHECK_TIMEOUT_MS = 10_000;

/** The server refused this request, gave no usable vectors or took too long, so a text in it may be the cause. */
export class EmbedRefusedError extends Error {}

/** The server can't be used now: no answer, still loading, or not the expected model. */
export class EmbedUnavailableError extends Error {}

export type Embedder = {
  /** Throws EmbedUnavailableError unless the expected model is being served. */
  check: () => Promise<void>;
  /** One vector of EMBED_DIMS values per text, in order. */
  embed: (texts: string[]) => Promise<number[][]>;
};

/**
 * The model server's address from EMBED_URL, or null when it is unset. Private stories are
 * embedded too, so only this machine or a Docker service name (no dots) is accepted: a typo
 * can't send their text to an outside host.
 */
export function readEmbedUrl(env: NodeJS.ProcessEnv): string | null {
  const raw = env.EMBED_URL?.trim() ?? '';
  if (raw === '') return null;
  const url = URL.canParse(raw) ? new URL(raw) : null;
  const local = url !== null && (url.hostname === '127.0.0.1' || url.hostname === '[::1]' || /^[a-z0-9_-]+$/i.test(url.hostname));
  if (url === null || url.protocol !== 'http:' || !local || url.username !== '' || url.password !== '') {
    throw new Error('EMBED_URL must be http:// with a Docker service name or this machine');
  }
  return url.origin;
}

/** The first EMBED_DIMS values, normalised again: how this model's vectors are meant to be shortened. */
function shorten(full: number[]): number[] {
  const kept = full.slice(0, EMBED_DIMS);
  const norm = Math.hypot(...kept);
  if (!(norm > 0)) throw new EmbedRefusedError('the model server sent an empty vector');
  return kept.map((value) => value / norm);
}

function vectorsFrom(body: unknown, count: number): number[][] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data) || data.length !== count) {
    throw new EmbedRefusedError('the model server sent the wrong number of vectors');
  }
  const out: number[][] = [];
  for (const row of data as { index?: unknown; embedding?: unknown }[]) {
    const { index, embedding } = row;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= count || out[index] !== undefined) {
      throw new EmbedRefusedError('the model server sent vectors out of order');
    }
    if (!Array.isArray(embedding) || embedding.length !== FULL_DIMS || !embedding.every((v) => Number.isFinite(v))) {
      throw new EmbedRefusedError(`the model server sent a vector that is not ${FULL_DIMS} numbers`);
    }
    out[index] = shorten(embedding as number[]);
  }
  return out;
}

export type EmbedLimits = { checkMs: number; embedMs: number };

export function createEmbedder(
  baseUrl: string,
  fetchFn: typeof fetch = fetch,
  limits: EmbedLimits = { checkMs: CHECK_TIMEOUT_MS, embedMs: EMBED_TIMEOUT_MS },
): Embedder {
  async function call(path: string, timeoutMs: number, body?: unknown): Promise<unknown> {
    let res: Response;
    let text: string;
    try {
      res = await fetchFn(`${baseUrl}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        // The text must not follow a redirect to another host.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await res.text();
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') throw new EmbedRefusedError('the model server took too long');
      throw new EmbedUnavailableError('the model server does not answer');
    }
    // 503 is llama-server still loading the model.
    if (res.status === 503) throw new EmbedUnavailableError('the model server is loading');
    // Only the status: an error body can repeat the text.
    if (!res.ok) throw new EmbedRefusedError(`the model server answered ${res.status}`);
    try {
      return JSON.parse(text);
    } catch {
      throw new EmbedUnavailableError('the model server did not send JSON');
    }
  }

  return {
    check: async () => {
      let body: unknown;
      try {
        body = await call('/v1/models', limits.checkMs);
      } catch (error) {
        throw error instanceof EmbedRefusedError ? new EmbedUnavailableError(error.message) : error;
      }
      const data = (body as { data?: unknown } | null)?.data;
      const served = Array.isArray(data) && data.some((model: { id?: unknown } | null) => model?.id === SERVED_MODEL);
      if (!served) throw new EmbedUnavailableError(`the model server does not serve ${SERVED_MODEL}`);
    },
    embed: async (texts) => {
      if (texts.length === 0) return [];
      return vectorsFrom(await call('/v1/embeddings', limits.embedMs, { model: SERVED_MODEL, input: texts }), texts.length);
    },
  };
}
