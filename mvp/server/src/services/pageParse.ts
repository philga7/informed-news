import { Worker } from 'node:worker_threads';
import type { PageParseJob, PageParseResults } from './pageParseWorker.js';

/**
 * Fetched pages are parsed in a worker thread (NEWS-561). Parsing never yields, and a page built to
 * be slow can keep it busy for minutes, so on the main thread it would freeze the whole server.
 */
export const PAGE_PARSE_LIMIT_MS = 3_000;
export const PAGE_PARSE_MAX_WORKERS = 2;
/** Old generation of the worker's heap. A --max-old-space-size flag on the server would override it. */
export const PAGE_PARSE_MAX_HEAP_MB = 256;
/**
 * The most of one page a worker is handed, ten times what it parses after dropping scripts
 * (htmlParseGuard.ts). Needed for the memory limit to be safe: a page near the worker's whole heap
 * does not end the worker, it aborts the server with it. It also bounds the copy made here. The cut
 * comes before scripts are dropped, so an article behind more than this much script is not found.
 */
export const PAGE_PARSE_MAX_HANDOVER_CHARS = 10_000_000;

/** tsx runs the .ts files (dev, tests); the built server runs dist's .js files. */
const WORKER_URL = new URL(
  import.meta.url.endsWith('.ts') ? './pageParseWorker.ts' : './pageParseWorker.js',
  import.meta.url,
);

/** The page was given up on: too slow, too much memory, or the parser crashed. */
export class PageParseError extends Error {
  override name = 'PageParseError';
}

export type PageParserOptions = {
  limitMs?: number;
  maxWorkers?: number;
  maxHeapMb?: number;
  workerUrl?: URL;
};

export type PageParser = {
  /** Parses one page in its own worker. Rejects with PageParseError when the page is given up on. */
  parse<J extends PageParseJob>(job: J): Promise<PageParseResults[J['kind']]>;
};

export function createPageParser(options: PageParserOptions = {}): PageParser {
  const limitMs = options.limitMs ?? PAGE_PARSE_LIMIT_MS;
  const maxWorkers = options.maxWorkers ?? PAGE_PARSE_MAX_WORKERS;
  const maxHeapMb = options.maxHeapMb ?? PAGE_PARSE_MAX_HEAP_MB;
  const workerUrl = options.workerUrl ?? WORKER_URL;

  let running = 0;
  const waiting: Array<() => void> = [];

  async function takeTurn(): Promise<void> {
    if (running < maxWorkers) running += 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
  }

  function freeTurn(): void {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }

  function runWorker(job: PageParseJob): Promise<unknown> {
    return new Promise((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(workerUrl, {
          workerData: { ...job, html: job.html.slice(0, PAGE_PARSE_MAX_HANDOVER_CHARS) },
          resourceLimits: { maxOldGenerationSizeMb: maxHeapMb },
        });
      } catch (err) {
        freeTurn();
        reject(new PageParseError(`page parser did not start: ${reasonOf(err)}`));
        return;
      }

      let settled = false;
      const settle = (finish: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        finish();
        void worker.terminate();
      };
      const giveUp = (reason: string): void => settle(() => reject(new PageParseError(reason)));

      // After a busy spell on the main thread the timer fires before a result that is already here.
      // setImmediate lets that result in first.
      const timer = setTimeout(() => {
        setImmediate(() => giveUp(`page parse stopped after ${limitMs} ms`));
      }, limitMs);

      worker.on('message', (result: unknown) => settle(() => resolve(result)));
      worker.on('messageerror', (err) => giveUp(`page parse failed: ${reasonOf(err)}`));
      // A crash can be told before a result that was posted ahead of it, so 'exit' decides.
      let crash: string | undefined;
      worker.on('error', (err) => {
        crash = `page parse failed: ${reasonOf(err)}`;
      });
      // Always the last event, whatever ended the worker. Only now is its turn free.
      worker.on('exit', (code) => {
        giveUp(crash ?? `page parser exited with code ${code} and no result`);
        freeTurn();
      });
    });
  }

  return {
    async parse<J extends PageParseJob>(job: J) {
      await takeTurn();
      return (await runWorker(job)) as PageParseResults[J['kind']];
    },
  };
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The server's one parser: every fetched page goes through it, so the worker limit is for all of them. */
export const pageParser = createPageParser();
