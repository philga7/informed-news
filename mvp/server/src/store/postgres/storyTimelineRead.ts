import type { Pool } from 'pg';
import { mayAddressStory } from '../../dashboard/storyAccess.js';
import type { DashboardViewer } from './dashboardRead.js';
import { readStory } from './dashboardStore.js';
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
};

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
  categories: { id: string; name: string }[];
  private: boolean;
  hasAccount: boolean;
  followState: 'follow' | 'hide' | null;
  readUpTo: string | null;
  lastOpenedAt: string | null;
  entries: StoryTimelineEntry[];
};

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
};

/** Every entry of a story, newest first, with citations and tags, in three queries. */
export async function listStoryTimelineEntries(
  db: Pick<Pool, 'query'>,
  storyId: string,
): Promise<StoryTimelineEntry[]> {
  const rows = await db.query<TimelineEntryRow>(
    `SELECT id, occurred_at, occurred_until, occurred_precision, headline, label, body, changes
     FROM story_entries WHERE story_id = $1 ORDER BY occurred_at DESC, id DESC`,
    [storyId],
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

  return rows.rows.map((row) => ({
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
  }));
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
): Promise<StoryTimeline | null> {
  const story = await readStory(pool, storyId);
  if (!story || !mayAddressStory(story.ownerUserId, viewer)) return null;

  const categories = (await listStoryCategories(pool, storyId)).map(({ id, name }) => ({
    id,
    name,
  }));

  let hubId: string | null = null;
  let hubTitle: string | null = null;
  if (story.role === 'branch' && story.hubId !== null) {
    hubId = story.hubId;
    const hub = await readStory(pool, story.hubId);
    hubTitle = hub?.title ?? null;
  }

  const entries = await listStoryTimelineEntries(pool, storyId);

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
    categories,
    private: story.ownerUserId !== null,
    hasAccount: account,
    followState: follow,
    readUpTo,
    lastOpenedAt,
    entries,
  };
}