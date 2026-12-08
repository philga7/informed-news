import { DashboardStoreError } from './storeSupport.js';
import type { EntryPrecision } from './vocabulary.js';

/**
 * One rule for times after now (NEWS-343, NEWS-352, NEWS-324; DECISIONS 2026-12-08).
 * "Now" is the server's clock. A new entry or Breaking item is refused when its
 * `occurredAt` is more than this far after now, so a sender learns at once instead of
 * its item staying out of every read until that time. Reads still leave out anything
 * after now (the NEWS-346 rule), so a time inside the tolerance shows once it comes.
 */
export const FUTURE_TOLERANCE_MS = 2 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Refuse a stored moment (UTC ISO) that is in the future. A 'day' moment is 00:00 UTC of
 * its calendar day, and a reader's local today can be one day ahead of the UTC day, so a
 * day is refused only when it is after the server's UTC day plus one.
 */
export function refuseFutureTime(occurredAt: string, precision: EntryPrecision, now: Date): void {
  const at = Date.parse(occurredAt);
  if (!Number.isFinite(at)) return;
  if (precision === 'day') {
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    if (at > today + DAY_MS) throw new DashboardStoreError('occurredAt is after today');
    return;
  }
  if (at > now.getTime() + FUTURE_TOLERANCE_MS) {
    throw new DashboardStoreError("occurredAt is more than 2 minutes after the server's time");
  }
}
