import net from 'node:net';

/**
 * Sign-in rate limiting (NEWS-422). Only failed sign-ins count. A key that has
 * reached its limit is refused until its window ends, even with the right
 * password, so the answer gives nothing away. Counters live in memory: the API
 * is one process on the VPS.
 *
 * Keys: one per client IP (an IPv6 client by its /64, which one host usually
 * holds whole), and one per account. The account key is kept separately for the
 * public host and for every other host, so failures on the public name cannot
 * lock the operator out over Tailscale. A successful sign-in clears that
 * account key but not the IP's, so one working account cannot reset an IP that
 * is guessing others.
 *
 * Each try is counted when it starts (`attempt`), before the password check
 * awaits, so tries sent at once cannot all pass the check. `settle` then keeps
 * the count for a failure and takes it back for anything else.
 */

export type SignInLimits = {
  /** Failed sign-ins allowed per IP in one window. */
  perIp: number;
  /** Failed sign-ins allowed per account (per door) in one window. */
  perAccount: number;
  /** Window length in ms, counted from a key's first failure. */
  windowMs: number;
  /** Most keys held at once; the oldest is dropped past this. */
  maxKeys: number;
};

export const DEFAULT_SIGN_IN_LIMITS: SignInLimits = {
  perIp: 10,
  perAccount: 20,
  windowMs: 15 * 60 * 1000,
  maxKeys: 10_000,
};

/** The account key for a password-only sign-in, which always means the operator. */
export const PASSWORD_ONLY_ACCOUNT = 'operator (password only)';

/** Longest email accepted for sign-in (RFC 5321's path limit); longer is a 400. */
export const MAX_EMAIL_LENGTH = 254;

export type SignInKeys = { ip: string; account: string; publicHost: boolean };

/** How a counted try ended: a wrong password or unknown account, a sign-in, or neither. */
export type SignInOutcome = 'failure' | 'success' | 'not-counted';

type Counter = { failures: number; startedAt: number };

export interface SignInLimiter {
  /**
   * Seconds until this sign-in may be tried again, or 0 when it may go ahead,
   * in which case the try is counted now. Every 0 must be followed by `settle`.
   */
  attempt(keys: SignInKeys): number;
  settle(keys: SignInKeys, outcome: SignInOutcome): void;
}

/** The IP part of the key: IPv4 as is (IPv4-mapped IPv6 too), IPv6 by its /64. */
export function ipBucket(raw: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(raw);
  if (mapped) return mapped[1]!;
  if (net.isIP(raw) !== 6) return raw;
  // Expand :: so the first four groups are always there.
  const [head = '', tail = ''] = raw.toLowerCase().split('::');
  const left = head === '' ? [] : head.split(':');
  const right = raw.includes('::') ? (tail === '' ? [] : tail.split(':')) : [];
  const groups = raw.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export function createSignInLimiter(
  limits: Partial<SignInLimits> = {},
  now: () => number = Date.now,
): SignInLimiter {
  const config = { ...DEFAULT_SIGN_IN_LIMITS, ...limits };
  // A Map keeps insertion order. A key is re-inserted when its window restarts,
  // so the first key is always the one with the oldest window.
  const counters = new Map<string, Counter>();

  const ipKey = (keys: SignInKeys) => `ip:${ipBucket(keys.ip)}`;
  const accountKey = (keys: SignInKeys) =>
    `account:${keys.publicHost ? 'public' : 'private'}:${keys.account.trim().toLowerCase()}`;

  function live(key: string, at: number): Counter | undefined {
    const counter = counters.get(key);
    if (counter && at - counter.startedAt >= config.windowMs) {
      counters.delete(key);
      return undefined;
    }
    return counter;
  }

  function wait(key: string, limit: number, at: number): number {
    const counter = live(key, at);
    if (!counter || counter.failures < limit) return 0;
    return Math.max(1, Math.ceil((counter.startedAt + config.windowMs - at) / 1000));
  }

  function bump(key: string, at: number): void {
    const counter = live(key, at);
    if (counter) {
      counter.failures += 1;
      return;
    }
    counters.set(key, { failures: 1, startedAt: at });
    // Past the cap the oldest key goes, even a held one. Filling 10,000 keys
    // takes about 1,000 IPs, each of which already gets its own 10 tries.
    while (counters.size > config.maxKeys) {
      const oldest = counters.keys().next().value;
      if (oldest === undefined) break;
      counters.delete(oldest);
    }
  }

  // If a key's window ends and a new one starts while a try is in flight, the
  // try's refund comes off the new window: at worst one failure goes uncounted.
  function refund(key: string): void {
    const counter = counters.get(key);
    if (!counter) return;
    counter.failures -= 1;
    if (counter.failures <= 0) counters.delete(key);
  }

  return {
    attempt(keys) {
      const at = now();
      const seconds = Math.max(
        wait(ipKey(keys), config.perIp, at),
        wait(accountKey(keys), config.perAccount, at),
      );
      if (seconds > 0) return seconds;
      bump(ipKey(keys), at);
      bump(accountKey(keys), at);
      return 0;
    },
    settle(keys, outcome) {
      if (outcome === 'failure') return;
      refund(ipKey(keys));
      if (outcome === 'success') counters.delete(accountKey(keys));
      else refund(accountKey(keys));
    },
  };
}
