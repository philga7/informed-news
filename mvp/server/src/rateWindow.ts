/** Counts per key in fixed windows, in memory: the API is one process. */
export interface RateWindow {
  /** Counts one more for this key. Seconds to wait when it is over the limit (and not counted), else 0. */
  take(key: string, at: number): number;
  /** Seconds to wait when this key has no more left, else 0. Counts nothing. */
  wait(key: string, at: number): number;
}

/**
 * At most `limit` per key in a window that starts at the key's first count. Past `maxKeys` the
 * oldest window is dropped, so very many keys can reset others' windows.
 */
export function createRateWindow(limit: number, windowMs = 60_000, maxKeys = 10_000): RateWindow {
  // A Map keeps insertion order, and a key is re-inserted when its window restarts, so the first
  // key is always the oldest window.
  const windows = new Map<string, { count: number; startedAt: number }>();

  function wait(key: string, at: number): number {
    const window = windows.get(key);
    if (window === undefined || at - window.startedAt >= windowMs || window.count < limit) return 0;
    return Math.max(1, Math.ceil((window.startedAt + windowMs - at) / 1000));
  }

  return {
    wait,
    take(key, at) {
      const seconds = wait(key, at);
      if (seconds > 0) return seconds;
      const window = windows.get(key);
      if (window !== undefined && at - window.startedAt < windowMs) {
        window.count += 1;
        return 0;
      }
      windows.delete(key);
      windows.set(key, { count: 1, startedAt: at });
      while (windows.size > maxKeys) {
        const oldest = windows.keys().next().value;
        if (oldest === undefined) break;
        windows.delete(oldest);
      }
      return 0;
    },
  };
}
