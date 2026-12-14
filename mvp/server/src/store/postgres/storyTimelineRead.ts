import type { Pool } from 'pg';
import { mayAddressStory } from '../../dashboard/storyAccess.js';
import type { DashboardViewer } from './dashboardRead.js';
import { readStory } from './dashboardStore.js';
import { removalNote, removedDetail, type RemovedDetail } from './softRemove.js';
import {
  entryLabel,
  entryPrecision,
  followState,
  type EntryLabel,
  type EntryPrecision,
  type StoryRole,
  type StoryStatus,
} from './vocabulary.js';
import { readMarker } from './readMarkerStore.js';
import { listStoryCategories } from './storyDetailStore.js';

export type StoryTimelineCitation = { outlet: string; url: string | null };

export type StoryTimelineEntry = {
  id: string;
  occurredAt: string;
  occurredUntil: string | null;
  precision: EntryPrecision;
  label: EntryLabel;
  headline: string;
  body: string | null;
  changes: string[];
  citations: StoryTimelineCitation[];
  tags: { slug: string; name: string }[];
  /** The entry this one corrects, or null. */
  corrects: string | null;
  /** The unremoved entry whose `corrects` is this id, or null. Not a column. */
  correctedBy: string | null;
  /** Set only when this entry is removed. Live entries omit it. */
  removed?: RemovedDetail;
};

/** A reader sees this in place of a removed entry. No headline, body, changes, citations, or tags. */
export type StoryTimelineEntryStub = { id: string; removed: true; text: string };

export type StoryTimelineSlot = StoryTimelineEntry | StoryTimelineEntryStub;

export type StoryTimeline = {
  id: string;
  role: StoryRole;
  status: StoryStatus;
  title: string;
  nowSummary: string | null;
  nowUpdatedAt: string | null;
  cadence: string | null;
  unchangedNote: string | null;
  earlierSummary: string | null;
  hubId: string | null;
  hubTitle: string | null;
  /** Set only for the admin when the hub is removed. A live hub omits it. */
  hubRemoved?: { text: string };
  /** False only when a reader's hub is removed: the title shows as plain text (NEWS-337). */
  hubLink?: false;
  categories: { id: string; name: string }[];
  private: boolean;
  hasAccount: boolean;
  followState: 'follow' | 'hide' | null;
  readUpTo: string | null;
  lastOpenedAt: string | null;
  entries: StoryTimelineSlot[];
  /** Set only when this story is removed. Live stories omit it. */
  removed?: RemovedDetail;
  /** ISO time the story was closed; set only on a closed story (NEWS-404). */
  closedAt?: string;
};

/** A reader sees this instead of a removed story: no title, no entries. */
export type RemovedStoryStub = { removed: true; text: string };

type RemovalRow = { removed_at: Date | string | null; removed_reason: string | null };

async function storyRemoval(db: Pick<Pool, 'query'>, storyId: string): Promise<RemovalRow | null> {
  const result = await db.query<RemovalRow>(
    `SELECT removed_at, removed_reason FROM stories WHERE id = $1`,
    [storyId],
  );
  return result.rows[0] ?? null;
}

function hasAccount(viewer: DashboardViewer): boolean {
  return typeof viewer.userId === 'string' && viewer.userId.trim() !== '';
}

type TimelineEntryRow = {
  id: string;
  occurred_at: Date;
  occurred_until: Date | null;
  occurred_precision: string;
  headline: string;
  label: string;
  body: string | null;
  changes: string[];
  corrects: string | null;
  removed_at: Date | string | null;
  removed_reason: string | null;
};

/** Every entry of a story, newest first, with citations and tags, in three queries. */
export async function listStoryTimelineEntries(
  db: Pick<Pool, 'query'>,
  storyId: string,
  admin: boolean,
  now: Date = new Date(),
): Promise<StoryTimelineSlot[]> {
  // An entry dated after now stays out until its time comes, as it does from the rows,
  // the header, Breaking and Sources (NEWS-344; DECISIONS 2026-12-08).
  const rows = await db.query<TimelineEntryRow>(
    `SELECT id, occurred_at, occurred_until, occurred_precision, headline, label, body, changes,
            corrects, removed_at, removed_reason
     FROM story_entries WHERE story_id = $1 AND occurred_at <= $2
     ORDER BY occurred_at DESC, id DESC`,
    [storyId, now.toISOString()],
  );
  if (rows.rows.length === 0) return [];
  const ids = rows.rows.map((row) => row.id);

  const sources = await db.query<{ entry_id: string; url: string | null; label: string }>(
    `SELECT entry_id, url, label FROM story_entry_sources
     WHERE entry_id = ANY($1::text[]) ORDER BY entry_id, position, id`,
    [ids],
  );
  const tags = await db.query<{ entry_id: string; slug: string; name: string }>(
    `SELECT et.entry_id, t.slug, t.name
     FROM entry_tags et JOIN story_tags t ON t.id = et.tag_id
     WHERE et.entry_id = ANY($1::text[]) ORDER BY et.entry_id, t.slug`,
    [ids],
  );

  const citationsByEntry = new Map<string, StoryTimelineCitation[]>();
  for (const row of sources.rows) {
    const list = citationsByEntry.get(row.entry_id) ?? [];
    list.push({ outlet: row.label, url: row.url });
    citationsByEntry.set(row.entry_id, list);
  }
  const tagsByEntry = new Map<string, { slug: string; name: string }[]>();
  for (const row of tags.rows) {
    const list = tagsByEntry.get(row.entry_id) ?? [];
    list.push({ slug: row.slug, name: row.name });
    tagsByEntry.set(row.entry_id, list);
  }

  const correctedBy = new Map<string, string>();
  for (const row of rows.rows) {
    if (row.corrects !== null && row.removed_at === null) correctedBy.set(row.corrects, row.id);
  }

  return rows.rows.map((row) => {
    const detail = removedDetail(row.removed_at, row.removed_reason);
    if (detail !== undefined && !admin) return { id: row.id, removed: true as const, text: detail.text };
    const entry: StoryTimelineEntry = {
      id: row.id,
      occurredAt: row.occurred_at.toISOString(),
      occurredUntil: row.occurred_until === null ? null : row.occurred_until.toISOString(),
      precision: entryPrecision(row.occurred_precision),
      label: entryLabel(row.label),
      headline: row.headline,
      body: row.body,
      changes: row.changes,
      citations: citationsByEntry.get(row.id) ?? [],
      tags: tagsByEntry.get(row.id) ?? [],
      corrects: row.corrects,
      correctedBy: correctedBy.get(row.id) ?? null,
    };
    if (detail !== undefined) entry.removed = detail;
    return entry;
  });
}

/** The newest entry's occurred_at for a story, or null when it has no entries. */
export async function readNewestEntryTime(
  db: Pick<Pool, 'query'>,
  storyId: string,
): Promise<string | null> {
  const result = await db.query<{ newest: Date | null }>(
    'SELECT MAX(occurred_at) AS newest FROM story_entries WHERE story_id = $1',
    [storyId],
  );
  const newest = result.rows[0]?.newest;
  return newest ? newest.toISOString() : null;
}

export async function readStoryTimeline(
  pool: Pool,
  storyId: string,
  viewer: DashboardViewer,
  options: { now?: Date } = {},
): Promise<StoryTimeline | RemovedStoryStub | null> {
  const story = await readStory(pool, storyId);
  if (!story || !mayAddressStory(story.ownerUserId, viewer)) return null;
  const removal = await storyRemoval(pool, storyId);
  const detail = removedDetail(removal?.removed_at, removal?.removed_reason ?? null);
  if (detail !== undefined && !viewer.admin) return { removed: true, text: detail.text };

  const categories = (await listStoryCategories(pool, storyId)).map(({ id, name }) => ({
    id,
    name,
  }));

  let hubId: string | null = null;
  let hubTitle: string | null = null;
  let hubRemoved: { text: string } | undefined;
  let hubLink: false | undefined;
  if (story.role === 'branch' && story.hubId !== null) {
    hubId = story.hubId;
    const hub = await pool.query<{ title: string; removed_at: Date | string | null; removed_reason: string | null }>(
      `SELECT title, removed_at, removed_reason FROM stories WHERE id = $1`,
      [story.hubId],
    );
    const row = hub.rows[0];
    const note = removalNote(row?.removed_at, row?.removed_reason ?? null);
    if (note !== undefined) {
      // NEWS-337: a reader keeps the hub's name, with no link, date or reason. The operator is unchanged.
      hubTitle = row?.title ?? null;
      if (viewer.admin) hubRemoved = note;
      else hubLink = false;
    } else {
      hubTitle = row?.title ?? null;
    }
  }

  const entries = await listStoryTimelineEntries(pool, storyId, viewer.admin, options.now ?? new Date());

  let closedAt: string | undefined;
  if (story.status === 'closed') {
    const closed = await pool.query<{ closed_at: Date | null }>('SELECT closed_at FROM stories WHERE id = $1', [storyId]);
    const at = closed.rows[0]?.closed_at;
    if (at instanceof Date) closedAt = at.toISOString();
  }

  const account = hasAccount(viewer);
  let follow: 'follow' | 'hide' | null = null;
  let readUpTo: string | null = null;
  let lastOpenedAt: string | null = null;

  if (account && viewer.userId !== null) {
    const followRow = await pool.query<{ state: string }>(
      `SELECT state FROM user_follows
       WHERE user_id = $1 AND story_id = $2 AND topic_id IS NULL`,
      [viewer.userId, storyId],
    );
    const rawFollow = followRow.rows[0]?.state;
    if (rawFollow !== undefined) {
      const checked = followState(rawFollow);
      follow = checked;
    }

    const marker = await readMarker(pool, viewer.userId, { kind: 'story', storyId });
    readUpTo = marker?.readUpTo ?? null;
    lastOpenedAt = marker?.lastOpenedAt ?? null;
  }

  return {
    id: story.id,
    role: story.role,
    status: story.status,
    title: story.title,
    nowSummary: story.nowSummary,
    nowUpdatedAt: story.nowUpdatedAt,
    cadence: story.cadence,
    unchangedNote: story.unchangedNote,
    earlierSummary: story.earlierSummary,
    hubId,
    hubTitle,
    ...(hubRemoved === undefined ? {} : { hubRemoved }),
    ...(hubLink === undefined ? {} : { hubLink }),
    ...(closedAt === undefined ? {} : { closedAt }),
    categories,
    private: story.ownerUserId !== null,
    hasAccount: account,
    followState: follow,
    readUpTo,
    lastOpenedAt,
    entries,
    ...(detail === undefined ? {} : { removed: detail }),
  };
}