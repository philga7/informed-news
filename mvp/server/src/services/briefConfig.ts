/** Topic Brief (NEWS-88) constants and env readers. */

/** Cards shown per topic section before "More" */
export const BRIEF_TOP_N = 3;
export const BRIEF_SEEN_RETENTION_DAYS = 7;
export const DEFAULT_REFRESH_INTERVAL_HOURS = 3;
export const MIN_REFRESH_INTERVAL_HOURS = 0.25;
export const REFRESH_CHECK_MINUTES = 5;
/** Wait after a failed cleanup before the scheduler tries again */
export const REFRESH_RETRY_MINUTES = 30;

const DISABLED_VALUES = new Set(['false', '0', 'off', 'no']);
const DECIMAL = /^\d*\.?\d+$/;

/**
 * Cleanup interval from `REFRESH_INTERVAL_HOURS`.
 * null = timer and startup catch-up disabled; unset/invalid → default.
 */
export function resolveRefreshIntervalHours(
  env: NodeJS.ProcessEnv = process.env,
): number | null {
  const raw = env.REFRESH_INTERVAL_HOURS?.trim().toLowerCase();
  if (raw === undefined) return DEFAULT_REFRESH_INTERVAL_HOURS;
  if (DISABLED_VALUES.has(raw)) return null;
  const value = DECIMAL.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_REFRESH_INTERVAL_HOURS;
  return Math.max(value, MIN_REFRESH_INTERVAL_HOURS);
}
