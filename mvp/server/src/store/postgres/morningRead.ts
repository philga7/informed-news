import type { Pool } from 'pg';
import { readBreakingForDay, type BreakingItemRow, type BreakingViewer } from './breakingRead.js';
import { DashboardStoreError, type JsonObject } from './storeSupport.js';
import { MORNING_KINDS, type MorningKind } from './vocabulary.js';

/**
 * The Morning detail read (NEWS-367): one card's post for one ET calendar day,
 * for the detail page `/shell/morning/<card>/<date>`.
 *
 * - The day of a post is the date in its id: the id ends `<card>:<YYYY-MM-DD>`,
 *   after any prefix ending in `:` (Grok Bot sends `grok:morning:osint:2026-11-12`),
 *   optionally followed by a correction suffix `:c<n>`. The card is the post's
 *   own card and the date a real calendar date. Any other id is stored as
 *   before but is not reachable by date. Two posts for one day: the latest
 *   posted_at is shown (then the greatest id), so a correction shows.
 * - Removed posts are skipped, as on the card.
 * - A day with no post shows the card's latest earlier post, with `asOf`.
 * - "Today" is the America/New_York date of the server clock; a later date,
 *   or one before the card's first post, is not found.
 * - BLUF also carries that day's Breaking items, under the dashboard's rules.
 *
 * It reads only. It writes no read marker and no read place.
 */

export const MORNING_ZONE = 'America/New_York';

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

export type MorningDayItem = {
  id: string;
  body: string;
  link: string | null;
  postedAt: string;
  data: JsonObject | null;
};

export type MorningDayAnswer = {
  card: MorningKind;
  requestedDate: string;
  date: string;
  asOf: boolean;
  item: MorningDayItem;
  writtenBy: { name: string } | null;
  prevDate: string | null;
  nextDate: string | null;
  sameDay: Partial<Record<MorningKind, string | null>>;
  /** BLUF only: the shown day's Breaking items, newest first. */
  breaking?: BreakingItemRow[];
};

export type MorningDayResult =
  | { status: 'ok'; answer: MorningDayAnswer }
  | { status: 'bad_date' }
  | { status: 'not_found' };

export function isMorningCard(value: string): value is MorningKind {
  return (MORNING_KINDS as readonly string[]).includes(value);
}

/** A real calendar date in the `YYYY-MM-DD` shape. */
export function isMorningDate(value: string): boolean {
  if (!DATE_SHAPE.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

/** The America/New_York calendar date of an instant, as `YYYY-MM-DD`. */
export function etDateOf(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MORNING_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

const ID_DAY = /^(?:.*:)?(bluf|weather|market|osint):(\d{4}-\d{2}-\d{2})(?::c[1-9]\d*)?$/;

/**
 * The day an id names for its card: `[<prefix>:]<card>:<YYYY-MM-DD>[:c<n>]`.
 * Null when the id has another shape, names another card, or an impossible date.
 */
export function morningDayOfId(card: MorningKind, id: string): string | null {
  const match = ID_DAY.exec(id);
  if (!match || match[1] !== card) return null;
  const day = match[2] ?? '';
  return isMorningDate(day) ? day : null;
}

type DayRow = { id: string; kind: string; posted_at: Date | string };

type DayPick = { id: string; postedAt: number };

/**
 * Each card's posted days: the unremoved post for each day, the latest
 * posted_at first and then the greatest id (as the card picks).
 */
async function postedDays(pool: Pool): Promise<Record<MorningKind, Map<string, DayPick>>> {
  const result = await pool.query<DayRow>(
    `SELECT id, kind, posted_at FROM morning_items
     WHERE removed_at IS NULL AND id LIKE '%' || kind || ':____-__-__%'`,
  );
  const days = Object.fromEntries(MORNING_KINDS.map((k) => [k, new Map<string, DayPick>()])) as Record<
    MorningKind,
    Map<string, DayPick>
  >;
  for (const row of result.rows) {
    if (!isMorningCard(row.kind)) continue;
    const day = morningDayOfId(row.kind, row.id);
    if (day === null) continue;
    const postedAt = new Date(row.posted_at).getTime();
    const held = days[row.kind].get(day);
    if (!held || postedAt > held.postedAt || (postedAt === held.postedAt && row.id > held.id)) {
      days[row.kind].set(day, { id: row.id, postedAt });
    }
  }
  return days;
}

/** The latest posted day on or before `date`, or null. */
function dayOnOrBefore(days: Iterable<string>, date: string): string | null {
  let best: string | null = null;
  for (const day of days) if (day <= date && (best === null || day > best)) best = day;
  return best;
}

type ItemRow = {
  id: string;
  body: string;
  link: string | null;
  posted_at: Date | string;
  data: JsonObject | null;
  agent_name: string | null;
  user_name: string | null;
};

export async function readMorningDay(
  pool: Pool,
  viewer: BreakingViewer,
  card: MorningKind,
  requestedDate: string,
  now: Date = new Date(),
): Promise<MorningDayResult> {
  if (!isMorningDate(requestedDate)) return { status: 'bad_date' };
  const today = etDateOf(now);
  if (requestedDate > today) return { status: 'not_found' };

  const days = await postedDays(pool);
  const own = [...days[card].keys()].filter((day) => day <= today);
  const date = dayOnOrBefore(own, requestedDate);
  if (date === null) return { status: 'not_found' };
  const pick = days[card].get(date);
  if (!pick) return { status: 'not_found' };

  const result = await pool.query<ItemRow>(
    `SELECT m.id, m.body, m.link, m.posted_at, m.data, a.name AS agent_name, u.display_name AS user_name
     FROM morning_items m
     LEFT JOIN agents a ON a.id = m.written_by_agent_id
     LEFT JOIN users u ON u.id = m.written_by_user_id
     WHERE m.id = $1 AND m.removed_at IS NULL`,
    [pick.id],
  );
  const row = result.rows[0];
  // Removed between the two reads: treat as not found rather than show it.
  if (!row) return { status: 'not_found' };
  const postedAt = new Date(row.posted_at);
  if (Number.isNaN(postedAt.getTime())) throw new DashboardStoreError('a morning item has no posted time');

  let prevDate: string | null = null;
  let nextDate: string | null = null;
  for (const day of own) {
    if (day < date && (prevDate === null || day > prevDate)) prevDate = day;
    if (day > date && (nextDate === null || day < nextDate)) nextDate = day;
  }

  const sameDay: Partial<Record<MorningKind, string | null>> = {};
  for (const other of MORNING_KINDS) {
    if (other === card) continue;
    sameDay[other] = dayOnOrBefore(
      [...days[other].keys()].filter((day) => day <= today),
      requestedDate,
    );
  }

  const name = row.agent_name ?? row.user_name;
  const answer: MorningDayAnswer = {
    card,
    requestedDate,
    date,
    asOf: date !== requestedDate,
    item: { id: row.id, body: row.body, link: row.link, postedAt: postedAt.toISOString(), data: row.data },
    writtenBy: name === null ? null : { name },
    prevDate,
    nextDate,
    sameDay,
  };
  if (card === 'bluf') answer.breaking = await readBreakingForDay(pool, viewer, date, now);
  return { status: 'ok', answer };
}
