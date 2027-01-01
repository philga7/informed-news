import type { Pool } from 'pg';

/** How each feed's runs are going (NEWS-551): one row per feed, replaced by every report. */

/** What a whole reading of a source gave: rows over the whole feed, the fewest expected, the last date covered. */
/** `stories` (NEWS-562, Places only) are the ids whose page holds the list after the run. */
export type FeedReading = { rows: number; atLeast: number; coversTo: string; stories?: string[] };

/** A skipped run stopped before it read its source, so it says nothing about the source. */
export type FeedReport =
  | { outcome: 'worked'; reading: FeedReading }
  | { outcome: 'skipped' }
  | { outcome: 'failed'; reason: string; reading: FeedReading | null };

export type FeedReportRow = {
  feed: string;
  reportedAt: Date;
  failingSince: Date | null;
  failureReason: string | null;
  /** When the source was last read whole, whether or not the post that followed worked. */
  lastGoodAt: Date | null;
  rows: number | null;
  atLeast: number | null;
  /** YYYY-MM-DD */
  coversTo: string | null;
};

/**
 * Stores one run's report. A good run clears a failure; a skipped one leaves it, and the last
 * reading, as they were. A failure keeps the time the first one in the row was reported.
 *
 * A reading with `stories` sets those ids' check time and leaves the others theirs; a time never
 * goes back. A reading without `stories` clears them all (NEWS-562). An id no longer sent stays.
 */
export async function recordFeedReport(pool: Pool, feed: string, report: FeedReport, now: Date): Promise<void> {
  const reading = report.outcome === 'skipped' ? null : report.reading;
  await pool.query(
    `INSERT INTO feed_reports AS f
       (feed, reported_at, failing_since, failure_reason, last_good_at, rows_read, rows_expected, covers_to,
        stories_checked)
     VALUES ($1, $2, CASE WHEN $3::text IS NULL THEN NULL ELSE $2::timestamptz END, $3,
             CASE WHEN $4::integer IS NULL THEN NULL ELSE $2::timestamptz END, $4, $5, $6,
             CASE WHEN $8::text[] IS NULL THEN NULL
                  ELSE (SELECT COALESCE(jsonb_object_agg(id, $2::timestamptz), '{}') FROM unnest($8::text[]) AS id) END)
     ON CONFLICT (feed) DO UPDATE SET
       reported_at = excluded.reported_at,
       failing_since = CASE $7 WHEN 'worked' THEN NULL WHEN 'skipped' THEN f.failing_since
                               ELSE COALESCE(f.failing_since, excluded.failing_since) END,
       failure_reason = CASE $7 WHEN 'worked' THEN NULL WHEN 'skipped' THEN f.failure_reason
                                ELSE excluded.failure_reason END,
       last_good_at = COALESCE(excluded.last_good_at, f.last_good_at),
       rows_read = COALESCE(excluded.rows_read, f.rows_read),
       rows_expected = COALESCE(excluded.rows_expected, f.rows_expected),
       covers_to = COALESCE(excluded.covers_to, f.covers_to),
       stories_checked = CASE
         WHEN excluded.last_good_at IS NULL THEN f.stories_checked
         WHEN excluded.stories_checked IS NULL THEN NULL
         ELSE (SELECT COALESCE(jsonb_object_agg(story, checked), '{}')
               FROM (SELECT key AS story, max(value::timestamptz) AS checked
                     FROM (SELECT * FROM jsonb_each_text(f.stories_checked)
                           UNION ALL SELECT * FROM jsonb_each_text(excluded.stories_checked)) AS both_times
                     GROUP BY key) AS newest)
       END`,
    [
      feed,
      now,
      report.outcome === 'failed' ? report.reason : null,
      reading?.rows ?? null,
      reading?.atLeast ?? null,
      reading?.coversTo ?? null,
      report.outcome,
      reading?.stories ?? null,
    ],
  );
}

export async function listFeedReports(pool: Pool): Promise<FeedReportRow[]> {
  const result = await pool.query<FeedReportRow>(
    `SELECT feed, reported_at AS "reportedAt", failing_since AS "failingSince", failure_reason AS "failureReason",
            last_good_at AS "lastGoodAt", rows_read AS rows, rows_expected AS "atLeast",
            to_char(covers_to, 'YYYY-MM-DD') AS "coversTo"
     FROM feed_reports`,
  );
  return result.rows;
}

/**
 * A feed's last good reading, and each story's own check time (NEWS-562). `storiesChecked` is null
 * when the feed's last reading listed no stories.
 */
export async function readStoryChecks(
  pool: Pool,
  feed: string,
): Promise<{ lastGoodAt: Date | null; storiesChecked: Record<string, string> | null } | null> {
  const result = await pool.query<{ lastGoodAt: Date | null; checked: Record<string, string> | null }>(
    `SELECT last_good_at AS "lastGoodAt", stories_checked AS checked FROM feed_reports WHERE feed = $1`,
    [feed],
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  const storiesChecked =
    row.checked &&
    Object.fromEntries(Object.entries(row.checked).map(([id, at]) => [id, new Date(at).toISOString()]));
  return { lastGoodAt: row.lastGoodAt, storiesChecked };
}
