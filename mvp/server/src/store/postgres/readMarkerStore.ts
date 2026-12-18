import type { Pool, PoolClient } from 'pg';
import { DashboardStoreError, asInstant, inTransaction, pgErrorCode, requiredText } from './storeSupport.js';
import { trackerKind, type TrackerKind } from './vocabulary.js';

/**
 * Per-user read markers (NEWS-254): how far a user has read on each tracker,
 * and when they last opened it. A story tracker names its story; CFP and
 * Weather are one tracker each per user. read_up_to only moves forward.
 */

export type Tracker =
  | { kind: 'story'; storyId: string }
  | { kind: 'cfp' }
  | { kind: 'weather' };

export type ReadMarkerRecord = {
  userId: string;
  tracker: Tracker;
  /** UTC ISO time of the newest item read, or null. */
  readUpTo: string | null;
  /** UTC ISO time, or null. */
  lastOpenedAt: string | null;
};

type MarkerRow = {
  user_id: string;
  tracker_kind: string;
  tracker_id: string | null;
  read_up_to: Date | null;
  last_opened_at: Date | null;
};

const FOREIGN_KEY_VIOLATION = '23503';
const MARKER_COLUMNS = 'user_id, tracker_kind, tracker_id, read_up_to, last_opened_at';

function trackerKey(tracker: Tracker): { kind: TrackerKind; id: string | null } {
  const kind = trackerKind(tracker.kind);
  switch (kind) {
    case 'story':
      if (tracker.kind !== 'story') throw new DashboardStoreError('unexpected tracker');
      return { kind, id: requiredText(tracker.storyId, 'storyId') };
    case 'cfp':
    case 'weather':
      if ('storyId' in tracker) {
        throw new DashboardStoreError(`a ${kind} tracker has no story id`);
      }
      return { kind, id: null };
    default: {
      const unexpected: never = kind;
      throw new DashboardStoreError(`unexpected tracker kind ${String(unexpected)}`);
    }
  }
}

function toTracker(kind: TrackerKind, id: string | null): Tracker {
  switch (kind) {
    case 'story':
      if (id === null) throw new DashboardStoreError('a story marker has no story id');
      return { kind, storyId: id };
    case 'cfp':
    case 'weather':
      return { kind };
    default: {
      const unexpected: never = kind;
      throw new DashboardStoreError(`unexpected tracker kind ${String(unexpected)}`);
    }
  }
}

function toRecord(row: MarkerRow): ReadMarkerRecord {
  return {
    userId: row.user_id,
    tracker: toTracker(trackerKind(row.tracker_kind), row.tracker_id),
    readUpTo: row.read_up_to === null ? null : row.read_up_to.toISOString(),
    lastOpenedAt: row.last_opened_at === null ? null : row.last_opened_at.toISOString(),
  };
}

async function upsert(
  pool: Pool | PoolClient,
  userId: string,
  tracker: Tracker,
  column: 'read_up_to' | 'last_opened_at',
  at: string,
  label: string,
): Promise<ReadMarkerRecord> {
  const user = requiredText(userId, 'userId');
  const key = trackerKey(tracker);
  const when = asInstant(at, label);
  try {
    // GREATEST ignores NULL, so the first write sets the value and a later,
    // earlier time leaves it where it is.
    const result = await pool.query<MarkerRow>(
      `INSERT INTO read_markers (user_id, tracker_kind, tracker_id, ${column})
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, tracker_kind, tracker_id)
       DO UPDATE SET ${column} = GREATEST(read_markers.${column}, EXCLUDED.${column})
       RETURNING ${MARKER_COLUMNS}`,
      [user, key.kind, key.id, when],
    );
    const row = result.rows[0];
    if (!row) throw new DashboardStoreError('read marker was not written');
    return toRecord(row);
  } catch (error) {
    if (pgErrorCode(error) === FOREIGN_KEY_VIOLATION) {
      throw new DashboardStoreError('read marker refers to a missing user or story', {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * Record that the user has read the tracker up to `readUpTo` (the time of the
 * newest item read). A time earlier than the stored one changes nothing.
 */
export function markRead(
  pool: Pool,
  userId: string,
  tracker: Tracker,
  readUpTo: string,
): Promise<ReadMarkerRecord> {
  return upsert(pool, userId, tracker, 'read_up_to', readUpTo, 'readUpTo');
}

/** Record that the user opened the tracker. An earlier time changes nothing. */
export function markOpened(
  pool: Pool,
  userId: string,
  tracker: Tracker,
  openedAt: string,
): Promise<ReadMarkerRecord> {
  return upsert(pool, userId, tracker, 'last_opened_at', openedAt, 'openedAt');
}

/**
 * Record both times in one transaction: if the second write fails, the first
 * is rolled back. Returns the marker after both writes.
 */
export function markReadAndOpened(
  pool: Pool,
  userId: string,
  tracker: Tracker,
  readUpTo: string,
  openedAt: string,
): Promise<ReadMarkerRecord> {
  return inTransaction(pool, async (client) => {
    await upsert(client, userId, tracker, 'read_up_to', readUpTo, 'readUpTo');
    return upsert(client, userId, tracker, 'last_opened_at', openedAt, 'openedAt');
  });
}

export async function readMarker(
  pool: Pool,
  userId: string,
  tracker: Tracker,
): Promise<ReadMarkerRecord | null> {
  const key = trackerKey(tracker);
  const result = await pool.query<MarkerRow>(
    `SELECT ${MARKER_COLUMNS} FROM read_markers
     WHERE user_id = $1 AND tracker_kind = $2 AND tracker_id IS NOT DISTINCT FROM $3`,
    [requiredText(userId, 'userId'), key.kind, key.id],
  );
  const row = result.rows[0];
  return row ? toRecord(row) : null;
}

/** Every marker the user has, stories first by id, then CFP, then Weather. */
export async function listReadMarkers(pool: Pool, userId: string): Promise<ReadMarkerRecord[]> {
  const result = await pool.query<MarkerRow>(
    `SELECT ${MARKER_COLUMNS} FROM read_markers WHERE user_id = $1
     ORDER BY array_position(ARRAY['story', 'cfp', 'weather'], tracker_kind), tracker_id`,
    [requiredText(userId, 'userId')],
  );
  return result.rows.map(toRecord);
}

/** How many of a story's latest entries a new follow starts with as new (NEWS-449). */
export const FOLLOW_START_NEW_ENTRIES = 3;

/**
 * Give a story the user has just followed a read place, so only its latest 3
 * entries count as new (NEWS-449). It does nothing when the user already has a
 * read_up_to for the story. Entries are counted as the dashboard counts them:
 * unremoved and dated at or before `now`. The place is the time of the 4th
 * newest entry; with 1 to 3 entries it is 1 ms before the oldest, so they all
 * count. With no entries nothing is written: a story with no read place counts
 * every entry, and every later entry is new to this follower.
 * Entries sharing the 4th newest entry's time are not counted as new.
 * Returns true when it wrote a place.
 */
export async function seedFollowReadPlace(
  pool: Pool,
  userId: string,
  storyId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const user = requiredText(userId, 'userId');
  const story = requiredText(storyId, 'storyId');
  const existing = await readMarker(pool, user, { kind: 'story', storyId: story });
  if (existing?.readUpTo != null) return false;
  const entries = await pool.query<{ occurred_at: Date }>(
    `SELECT occurred_at FROM story_entries
     WHERE story_id = $1 AND removed_at IS NULL AND occurred_at <= $2::timestamptz
     ORDER BY occurred_at DESC, id DESC
     LIMIT ${FOLLOW_START_NEW_ENTRIES + 1}`,
    [story, now.toISOString()],
  );
  const rows = entries.rows;
  let place: Date;
  if (rows.length > FOLLOW_START_NEW_ENTRIES) {
    place = rows[FOLLOW_START_NEW_ENTRIES]!.occurred_at;
  } else if (rows.length > 0) {
    place = new Date(rows[rows.length - 1]!.occurred_at.getTime() - 1);
  } else {
    return false;
  }
  await markRead(pool, user, { kind: 'story', storyId: story }, place.toISOString());
  return true;
}

/**
 * One-off backfill (NEWS-468): give every followed story with no read_up_to the
 * same latest-3 start a new follow gets (seedFollowReadPlace), so follows made
 * before NEWS-449 stop counting every entry as new. Hidden stories, topics and
 * existing read places are left alone, so running it again changes nothing.
 * `checked` is how many follows had no read place; `seeded` how many got one
 * (a story with no entries gets none).
 */
export async function seedFollowReadPlaces(
  pool: Pool,
  options: { userId?: string; now?: Date } = {},
): Promise<{ checked: number; seeded: number }> {
  const user = options.userId === undefined ? null : requiredText(options.userId, 'userId');
  const follows = await pool.query<{ user_id: string; story_id: string }>(
    `SELECT f.user_id, f.story_id FROM user_follows f
     WHERE f.state = 'follow' AND f.story_id IS NOT NULL
       AND ($1::text IS NULL OR f.user_id = $1)
       AND NOT EXISTS (
         SELECT 1 FROM read_markers m
         WHERE m.user_id = f.user_id AND m.tracker_kind = 'story'
           AND m.tracker_id = f.story_id AND m.read_up_to IS NOT NULL
       )
     ORDER BY f.user_id, f.story_id`,
    [user],
  );
  let seeded = 0;
  for (const row of follows.rows) {
    if (await seedFollowReadPlace(pool, row.user_id, row.story_id, options.now)) seeded += 1;
  }
  return { checked: follows.rows.length, seeded };
}
