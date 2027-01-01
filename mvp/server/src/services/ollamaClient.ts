import { Ollama } from 'ollama';

const OLLAMA_HOST = 'https://ollama.com';
const DEFAULT_MODEL = 'glm-5.3-flash';

let client: Ollama | null | undefined;
let modelName = DEFAULT_MODEL;
let loggedInit = false;

function resolveModel(): string {
  return process.env.OLLAMA_MODEL?.trim() || DEFAULT_MODEL;
}

/**
 * Lazy-init Ollama Cloud client. Returns null when API key is missing.
 */
export function getOllamaClient(): Ollama | null {
  if (client !== undefined) {
    return client;
  }

  const apiKey = process.env.OLLAMA_API_KEY?.trim();
  modelName = resolveModel();

  if (!apiKey) {
    if (!loggedInit) {
      console.warn(
        'WARNING: OLLAMA_API_KEY not configured - Brief summaries and full stories disabled',
      );
      loggedInit = true;
    }
    client = null;
    return client;
  }

  try {
    client = new Ollama({
      host: OLLAMA_HOST,
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    if (!loggedInit) {
      console.log('Ollama Cloud API configured (API key present)');
      console.log(`   Host: ${OLLAMA_HOST}`);
      console.log(`   Model: ${modelName}`);
      loggedInit = true;
    }
  } catch (err) {
    console.error('Failed to initialize Ollama client:', err);
    client = null;
  }

  return client;
}

/**
 * Fresh Ollama Cloud client whose HTTP requests carry `signal` (NEWS-211).
 * ollama 0.6.3 cannot abort `chat({ stream: false })` itself and `Ollama.abort()`
 * only cancels streamed calls, so the signal is attached in a `fetch` wrapper.
 * Never touches the shared client used by refresh/auto. Null without an API key.
 */
export function createAbortableOllamaClient(
  signal: AbortSignal,
  baseFetch: typeof fetch = fetch,
): Ollama | null {
  const apiKey = process.env.OLLAMA_API_KEY?.trim();
  if (!apiKey) return null;
  return new Ollama({
    host: OLLAMA_HOST,
    headers: { Authorization: `Bearer ${apiKey}` },
    fetch: ((input: string | URL | Request, init?: RequestInit) =>
      baseFetch(input, { ...init, signal })) as typeof fetch,
  });
}

export function getOllamaModelName(): string {
  modelName = resolveModel();
  return modelName;
}
