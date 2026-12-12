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
  /** This card's posted days in the 7 days ending at requestedDate, oldest first (NEWS-368). */
  recentDays: string[];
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

const ID_DAY = /^(?:.*:)?(bluf|weather|market|osint):([1-9]\d{3}-\d{2}-\d{2})(?::c[1-9]\d*)?$/;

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

/**
 * Posts with their day, worked out in SQL by the same rule as morningDayOfId
 * (NEWS-370): unremoved, the id ending `<kind>:<YYYY-MM-DD>` after any `…:`
 * prefix with an optional `:c<n>`, a real calendar date, and not after today
 * ($1). The calendar check builds the date from its month's first day, so an
 * impossible date such as Feb 30 is dropped without a cast error. The queries
 * below return a handful of rows; the scan stays in Postgres.
 */
const POSTED_DAYS = `posted AS (
  SELECT m.id, m.kind, m.posted_at, d.day
  FROM morning_items m
  CROSS JOIN LATERAL (
    SELECT substring(m.id FROM '(?:^|:)' || m.kind || ':([1-9][0-9]{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01]))(?::c[1-9][0-9]*)?$') AS raw
  ) r
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN r.raw IS NOT NULL
       AND to_char((substr(r.raw, 1, 8) || '01')::date + (substr(r.raw, 9, 2)::int - 1), 'YYYY-MM-DD') = r.raw
      THEN r.raw END AS day
  ) d
  WHERE m.removed_at IS NULL AND d.day IS NOT NULL AND d.day <= $1
)`;

/** Each card's latest posted day on or before the requested date ($2). */
const DAY_PER_CARD_SQL = `WITH ${POSTED_DAYS}
SELECT kind, max(day) AS day FROM posted WHERE day <= $2 GROUP BY kind`;

/**
 * For one card ($3) and its shown day ($2): the shown post (latest posted_at,
 * then greatest id), its writer, the nearest posted days either side, and the
 * card's posted days from $4 to $5 (the 7 days ending at the requested date).
 */
const SHOWN_SQL = `WITH ${POSTED_DAYS},
pick AS (
  SELECT id FROM posted WHERE kind = $3 AND day = $2 ORDER BY posted_at DESC, id COLLATE "C" DESC LIMIT 1
)
SELECT m.id, m.body, m.link, m.posted_at, m.data, a.name AS agent_name, u.display_name AS user_name,
  (SELECT max(day) FROM posted WHERE kind = $3 AND day < $2) AS prev_date,
  (SELECT min(day) FROM posted WHERE kind = $3 AND day > $2) AS next_date,
  ARRAY(SELECT DISTINCT day FROM posted WHERE kind = $3 AND day >= $4 AND day <= $5 ORDER BY day) AS recent_days
FROM pick
JOIN morning_items m ON m.id = pick.id
LEFT JOIN agents a ON a.id = m.written_by_agent_id
LEFT JOIN users u ON u.id = m.written_by_user_id`;

type ItemRow = {
  id: string;
  body: string;
  link: string | null;
  posted_at: Date | string;
  data: JsonObject | null;
  agent_name: string | null;
  user_name: string | null;
  prev_date: string | null;
  next_date: string | null;
  recent_days: string[];
};

/** The first of the 7 days ending at `date` (YYYY-MM-DD), as a calendar date. */
function weekStart(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 6);
  return day.toISOString().slice(0, 10);
}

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

  const perCard = await pool.query<{ kind: string; day: string }>(DAY_PER_CARD_SQL, [today, requestedDate]);
  const dayOf: Partial<Record<MorningKind, string>> = {};
  for (const row of perCard.rows) if (isMorningCard(row.kind)) dayOf[row.kind] = row.day;
  const date = dayOf[card];
  if (date === undefined) return { status: 'not_found' };

  const result = await pool.query<ItemRow>(SHOWN_SQL, [today, date, card, weekStart(requestedDate), requestedDate]);
  const row = result.rows[0];
  // Removed between the two reads: treat as not found rather than show it.
  if (!row) return { status: 'not_found' };
  const postedAt = new Date(row.posted_at);
  if (Number.isNaN(postedAt.getTime())) throw new DashboardStoreError('a morning item has no posted time');

  const sameDay: Partial<Record<MorningKind, string | null>> = {};
  for (const other of MORNING_KINDS) if (other !== card) sameDay[other] = dayOf[other] ?? null;

  const name = row.agent_name ?? row.user_name;
  const answer: MorningDayAnswer = {
    card,
    requestedDate,
    date,
    asOf: date !== requestedDate,
    item: { id: row.id, body: row.body, link: row.link, postedAt: postedAt.toISOString(), data: row.data },
    writtenBy: name === null ? null : { name },
    prevDate: row.prev_date,
    nextDate: row.next_date,
    sameDay,
    recentDays: row.recent_days,
  };
  if (card === 'bluf') answer.breaking = await readBreakingForDay(pool, viewer, date, now);
  return { status: 'ok', answer };
}

/** The quotes the Market card shows, in the card's order (NEWS-380). */
export const MARKET_SERIES_LABELS = ['S&P', 'Nasdaq', 'VIX'] as const;

export type MarketSeries = {
  /** The posted Market days (ET, `YYYY-MM-DD`), oldest first. Days with no post are not here. */
  days: string[];
  /** One entry per card quote; `values[i]` is its value on `days[i]`, or null when that day's post lacks it. */
  quotes: Array<{ label: string; values: Array<number | null> }>;
  /** False when fewer than 2 days were posted, so there is no line to draw. */
  enough: boolean;
};

/**
 * The last N posted Market days ($2), each day's shown post by the same rule as the
 * detail read: latest posted_at, then greatest id, so a correction replaces its day.
 * Only the picked rows are read back; the day scan stays in Postgres (NEWS-370).
 */
const MARKET_SERIES_SQL = `WITH ${POSTED_DAYS},
pick AS (
  SELECT DISTINCT ON (day) id, day FROM posted WHERE kind = 'market'
  ORDER BY day DESC, posted_at DESC, id COLLATE "C" DESC
),
last AS (SELECT id, day FROM pick ORDER BY day DESC LIMIT $2)
SELECT last.day, m.data FROM last JOIN morning_items m ON m.id = last.id ORDER BY last.day ASC`;

function quoteValue(data: JsonObject | null, label: string): number | null {
  const list = data === null ? undefined : data.quotes;
  if (!Array.isArray(list)) return null;
  for (const raw of list) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const quote = raw as JsonObject;
    if (quote.label === label && typeof quote.value === 'number' && Number.isFinite(quote.value)) return quote.value;
  }
  return null;
}

/**
 * The Market quote series (NEWS-380): for S&P, Nasdaq and VIX, the value on each of
 * the last `days` posted Market days, oldest first. Removed posts and days after
 * today (ET) are left out. It reads only.
 */
export async function readMarketSeries(pool: Pool, days: number, now: Date = new Date()): Promise<MarketSeries> {
  const result = await pool.query<{ day: string; data: JsonObject | null }>(MARKET_SERIES_SQL, [etDateOf(now), days]);
  return {
    days: result.rows.map((row) => row.day),
    quotes: MARKET_SERIES_LABELS.map((label) => ({
      label,
      values: result.rows.map((row) => quoteValue(row.data, label)),
    })),
    enough: result.rows.length >= 2,
  };
}
