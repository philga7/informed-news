import type { Pool } from 'pg';
import { mayAddressStory } from '../../dashboard/storyAccess.js';
import type { DashboardViewer } from './dashboardRead.js';
import { readStory, readStoryEntry } from './dashboardStore.js';
import { followState, type EntryLabel, type EntryPrecision, type StoryRole, type StoryStatus } from './vocabulary.js';
import { readMarker } from './readMarkerStore.js';
import { listEntryTags, listStoryCategories } from './storyDetailStore.js';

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

  const idRows = await pool.query<{ id: string }>(
    `SELECT id FROM story_entries WHERE story_id = $1 ORDER BY occurred_at DESC, id DESC`,
    [storyId],
  );

  const entries: StoryTimelineEntry[] = [];
  for (const { id } of idRows.rows) {
    const entry = await readStoryEntry(pool, id);
    if (!entry) continue;
    const tags = await listEntryTags(pool, id);
    entries.push({
      id: entry.id,
      occurredAt: entry.occurredAt,
      occurredUntil: entry.occurredUntil,
      precision: entry.precision,
      label: entry.label,
      headline: entry.headline,
      body: entry.body,
      changes: entry.changes,
      citations: entry.sources.map((source) => ({ outlet: source.label, url: source.url })),
      tags: tags.map((tag) => ({ slug: tag.slug, name: tag.name })),
    });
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