/**
 * Brief cleanup (NEWS-88, NEWS-572): the timer's one job. It fetches nothing and calls no AI;
 * it prunes old articles and triage records (NEWS-117) and records the run in `meta.refresh`.
 * A story marked read leaves the Brief after the next run. Single-flight per process: a call
 * while a run is going joins it.
 */
import { readMeta, updateMeta } from '../store/index.js';
import type { StoreMeta } from '../types/article.js';
import type { RefreshRun, RefreshTrigger } from '../types/brief.js';
import { pruneArticleStore, type ArticleRetentionResult } from './articleRetention.js';

export type RefreshResult = ArticleRetentionResult & { startedAt: string; completedAt: string };

export type RefreshRunnerDeps = {
  pruneArticleStore?: (options: { now: Date }) => Promise<ArticleRetentionResult>;
  readMeta?: () => Promise<StoreMeta>;
  updateMeta?: (patch: Partial<StoreMeta>) => Promise<unknown>;
  now?: () => Date;
  log?: (message: string) => void;
};

export type RefreshRunner = {
  /** Never rejects: what failed is logged, returned in `errors` and recorded as a failed run. */
  run(trigger: RefreshTrigger): Promise<RefreshResult>;
  isRunning(): boolean;
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createRefreshRunner(deps: RefreshRunnerDeps = {}): RefreshRunner {
  const prune = deps.pruneArticleStore ?? ((options) => pruneArticleStore(options));
  const readServerMeta = deps.readMeta ?? (() => readMeta());
  const updateServerMeta = deps.updateMeta ?? ((patch: Partial<StoreMeta>) => updateMeta(patch));
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((message: string) => console.error(message));

  let inFlight: Promise<RefreshResult> | null = null;

  /** Meta write failures are logged; they never fail a run. */
  const recordRun = async (run: RefreshRun): Promise<void> => {
    try {
      const lastSuccess = run.ok ? run : ((await readServerMeta()).refresh?.lastSuccess ?? null);
      await updateServerMeta({ refresh: { last: run, lastSuccess } });
    } catch (err) {
      log(`Cleanup meta write failed: ${errorMessage(err)}`);
    }
  };

  const runOnce = async (trigger: RefreshTrigger): Promise<RefreshResult> => {
    const startedAt = now().toISOString();
    let pruned: ArticleRetentionResult;
    try {
      pruned = await prune({ now: now() });
    } catch (err) {
      pruned = { articles: 0, records: 0, errors: [errorMessage(err)] };
    }
    for (const error of pruned.errors) log(`Brief cleanup failed: ${error}`);
    const completedAt = now().toISOString();
    await recordRun({
      trigger,
      startedAt,
      completedAt,
      ok: pruned.errors.length === 0,
      error: pruned.errors[0] ?? null,
    });
    return { ...pruned, startedAt, completedAt };
  };

  return {
    run(trigger) {
      inFlight ??= runOnce(trigger).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
    isRunning() {
      return inFlight !== null;
    },
  };
}
