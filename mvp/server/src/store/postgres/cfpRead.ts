import type { Pool } from 'pg';
import { removedDetail } from './softRemove.js';
import { DashboardStoreError } from './storeSupport.js';
import { cfpStatus, type CfpStatus } from './vocabulary.js';

/**
 * The CFP block of the dashboard (NEWS-227): the newest items, the viewer's
 * +N and read place, and the latest day's footer. CFP is shared by everyone,
 * so the list and footer do not depend on the viewer; only +N and readUpTo do.
 * A removed item stays in its list position as a stub. The footer is the
 * latest day that is not removed. newCount leaves removed items out for every
 * viewer (NEWS-336).
 */

export const CFP_ITEM_LIMIT = 100;

export type CfpItemLive = {
  id: string;
  roundupAt: string;
  title: string;
  url: string | null;
  topic: string | null;
  sourceName: string | null;
  status: CfpStatus | null;
};

/** A removed roundup item, in its old list position. Other item fields are omitted. */
export type CfpItemStub = { id: string; removed: true; text: string };

export type CfpItemRow = CfpItemLive | CfpItemStub;

export type CfpRead = {
  items: CfpItemRow[];
  newCount: number;
  readUpTo: string | null;
  footer: { day: string; stillWorking: string | null; dropped: string | null } | null;
};

type ItemSql = {
  id: string;
  roundup_at: Date | string;
  title: string;
  url: string | null;
  topic: string | null;
  source_name: string | null;
  status: string | null;
  removed_at: Date | string | null;
  removed_reason: string | null;
};

function isoTime(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new DashboardStoreError('a CFP time is not a timestamp');
  return parsed.toISOString();
}

/** Newest roundup first; inside a roundup `:2` comes before `:10`. */
const ITEMS_SQL = `SELECT id, roundup_at, title, url, topic, source_name, status, removed_at, removed_reason
FROM cfp_roundup_items
ORDER BY roundup_at DESC, length(id), id
LIMIT ${CFP_ITEM_LIMIT}`;

export async function readCfp(pool: Pool, userId: string | null): Promise<CfpRead> {
  const items = await pool.query<ItemSql>(ITEMS_SQL);
  const footerRows = await pool.query<{ day: string; still_working: string | null; dropped: string | null }>(
    `SELECT day::text AS day, still_working, dropped FROM cfp_day_notes
     WHERE removed_at IS NULL ORDER BY day DESC LIMIT 1`,
  );
  let newCount = 0;
  let readUpTo: string | null = null;
  if (userId !== null) {
    const counted = await pool.query<{ read_up_to: Date | string | null; new_count: number | string }>(
      `SELECT m.read_up_to,
         (SELECT COUNT(*) FROM cfp_roundup_items i
          WHERE i.removed_at IS NULL
            AND (m.read_up_to IS NULL OR i.roundup_at > m.read_up_to))::int AS new_count
       FROM (SELECT $1::text AS user_id) u
       LEFT JOIN read_markers m ON m.user_id = u.user_id AND m.tracker_kind = 'cfp'`,
      [userId],
    );
    const row = counted.rows[0];
    if (row) {
      newCount = Number(row.new_count);
      if (!Number.isInteger(newCount) || newCount < 0) {
        throw new DashboardStoreError('newCount is not a whole number');
      }
      readUpTo = row.read_up_to === null ? null : isoTime(row.read_up_to);
    }
  }
  const note = footerRows.rows[0];
  return {
    items: items.rows.map((row) => {
      const detail = removedDetail(row.removed_at, row.removed_reason);
      if (detail !== undefined) return { id: row.id, removed: true as const, text: detail.text };
      return {
        id: row.id,
        roundupAt: isoTime(row.roundup_at),
        title: row.title,
        url: row.url,
        topic: row.topic,
        sourceName: row.source_name,
        status: row.status === null ? null : cfpStatus(row.status),
      };
    }),
    newCount,
    readUpTo,
    footer: note ? { day: note.day, stillWorking: note.still_working, dropped: note.dropped } : null,
  };
}

/** UTC ISO time of the newest CFP roundup, or null when there are no items. */
export async function readNewestCfpRoundupTime(pool: Pool): Promise<string | null> {
  const result = await pool.query<{ newest: Date | string | null }>(
    'SELECT MAX(roundup_at) AS newest FROM cfp_roundup_items',
  );
  const newest = result.rows[0]?.newest ?? null;
  return newest === null ? null : isoTime(newest);
}
