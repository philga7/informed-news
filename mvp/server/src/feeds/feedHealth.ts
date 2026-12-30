import type { FeedReportRow } from '../store/postgres/feedReports.js';
import type { FeedRecord } from './sourceRecords.js';

/**
 * How each feed is doing (NEWS-551), worked out when it is read, so it never depends on the
 * feed that died.
 *
 *   failing   the last reading or post failed
 *   stopped   no report since a scheduled run that is three hours past
 *   unread    it runs, but has not read its source for five days
 *   waiting   no report yet, or none that read the source yet
 *   ok        the last reading worked, even with nothing new to post
 */
export type FeedState = 'failing' | 'stopped' | 'unread' | 'waiting' | 'ok';

export type FeedHealth = {
  id: string;
  name: string;
  agent: string;
  state: FeedState;
  reportedAt: string | null;
  failingSince: string | null;
  failureReason: string | null;
  lastGoodAt: string | null;
  rows: number | null;
  atLeast: number | null;
  coversTo: string | null;
  sources: FeedRecord['sources'];
};

const MINUTE_MS = 60_000;
/** How long after a scheduled run its report may take before the feed reads as stopped. */
const GRACE_MS = 3 * 60 * MINUTE_MS;
/**
 * How old the last reading may be while runs keep skipping. Market skips on days with no trading,
 * and one of its two daily runs always skips; a holiday weekend is four days between readings.
 */
const UNREAD_MS = 5 * 24 * 60 * MINUTE_MS;
/** No schedule here leaves a longer gap than this between runs. */
const LOOK_BACK_MINUTES = 8 * 24 * 60;

/** One cron field (`*`, every 15th, `10,11`, `1-5`) as the values it matches from 0 to `max`. */
function fieldValues(field: string, max: number): Set<number> {
  const values = new Set<number>();
  for (const part of field.split(',')) {
    const match = /^(?:\*(?:\/(\d+))?|(\d+)(?:-(\d+))?)$/.exec(part);
    if (match === null) throw new Error(`cron field ${field} is not one this server reads`);
    const [, step, from, to] = match;
    const first = from === undefined ? 0 : Number(from);
    const last = from === undefined ? max : Number(to ?? from);
    for (let value = first; value <= last; value += Number(step ?? 1)) values.add(value);
  }
  return values;
}

/** The last scheduled run at or before `at`, in UTC as cron runs on the VPS, or null with none in 8 days. */
export function lastRunDue(cron: string, at: Date): Date | null {
  const [minute, hour, dayOfMonth, month, weekday, ...rest] = cron.split(' ');
  if (!minute || !hour || !weekday || dayOfMonth !== '*' || month !== '*' || rest.length > 0) {
    throw new Error(`cron ${cron} is not one this server reads`);
  }
  const minutes = fieldValues(minute, 59);
  const hours = fieldValues(hour, 23);
  const weekdays = fieldValues(weekday, 6);
  let time = Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS;
  for (let i = 0; i < LOOK_BACK_MINUTES; i += 1, time -= MINUTE_MS) {
    const run = new Date(time);
    if (minutes.has(run.getUTCMinutes()) && hours.has(run.getUTCHours()) && weekdays.has(run.getUTCDay())) return run;
  }
  return null;
}

function stateOf(feed: FeedRecord, row: FeedReportRow | undefined, now: Date): FeedState {
  if (row === undefined) return 'waiting';
  const due = lastRunDue(feed.cron, new Date(now.getTime() - GRACE_MS));
  if (due !== null && row.reportedAt < due) return 'stopped';
  if (row.failingSince !== null) return 'failing';
  if (row.lastGoodAt === null) return 'waiting';
  return now.getTime() - row.lastGoodAt.getTime() > UNREAD_MS ? 'unread' : 'ok';
}

const ORDER: readonly FeedState[] = ['failing', 'stopped', 'unread', 'waiting', 'ok'];

/** Every feed in the records, problems first. A stored row whose feed left the records is not shown. */
export function feedHealth(records: readonly FeedRecord[], rows: readonly FeedReportRow[], now: Date): FeedHealth[] {
  return records
    .map((feed) => {
      const row = rows.find((candidate) => candidate.feed === feed.id);
      return {
        id: feed.id,
        name: feed.name,
        agent: feed.agent,
        state: stateOf(feed, row, now),
        reportedAt: row?.reportedAt.toISOString() ?? null,
        failingSince: row?.failingSince?.toISOString() ?? null,
        failureReason: row?.failureReason ?? null,
        lastGoodAt: row?.lastGoodAt?.toISOString() ?? null,
        rows: row?.rows ?? null,
        atLeast: row?.atLeast ?? null,
        coversTo: row?.coversTo ?? null,
        sources: feed.sources,
      };
    })
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
}
