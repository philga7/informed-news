import type { Pool } from 'pg';
import { mayAddressStory } from '../../dashboard/storyAccess.js';
import { listStoryArtifacts, type ShownArtifact } from './artifactStore.js';
import type { DashboardViewer } from './dashboardRead.js';
import { readStory } from './dashboardStore.js';
import { removalNote, removedDetail, type RemovedDetail } from './softRemove.js';
import { readStoryAssociations, type StoryAssociations } from './storyAssociationsRead.js';
import { checkPanelPayload } from './jsonShapes.js';
import type { JsonObject } from './storeSupport.js';

/**
 * The story page's right rail (NEWS-281): seat panels, next dates, source
 * counts by outlet, and related stories. It is a sibling of the timeline read
 * and writes nothing. A reader of a removed story gets only `{ removed: true, text }`.
 * An admin gets this rail plus `removed`. Source counts for a non-admin skip
 * citations on removed entries. An admin still counts every entry. A related
 * link whose target story is removed is absent unless the viewer is admin. An
 * admin link keeps its title and note and adds `removed`. The rail also carries
 * the site's own associations (NEWS-455): `branches`, `breaking`, `cfp` and `alsoIn`,
 * and the story modules the agent sent (NEWS-456): `modules`.
 */

/** A bloc as the rail shows it; `parties` is present only when the agent sent a readable list (NEWS-443). */
export type StoryRailSeatsSegment = {
  name: string;
  value: number;
  parties?: { name: string; value: number }[];
};

export type StoryRailSeatsPanel = {
  title: string;
  segments: StoryRailSeatsSegment[];
  threshold: number | null;
  /** The chamber's size when the agent sent one (NEWS-330). Null: the bar is the segments' sum. */
  total: number | null;
  note: string | null;
  /** Set only on the story's lead panel (NEWS-454): the page draws it above the timeline. */
  lead?: true;
};

/** The story module kinds the rail carries (NEWS-454, NEWS-456). */
export const STORY_MODULE_KINDS = ['fronts', 'claims', 'figures', 'actors', 'watch'] as const;
export type StoryModuleKind = (typeof STORY_MODULE_KINDS)[number];

/**
 * One story module as the page draws it: the panel's payload as checked on the way in
 * (`{ rows }`, or `{ items }` for watch), without the stored lead flag.
 */
export type StoryRailModule = {
  id: string;
  kind: StoryModuleKind;
  title: string;
  payload: JsonObject;
  /** Set only on the story's lead panel. */
  lead?: true;
};

export type StoryRailDate = { startsOn: string; endsOn: string | null; label: string };

export type StoryRailOutlet = { name: string; count: number; url: string | null };

/** `label` is null for the untitled group. */
export type StoryRailSourceGroup = { label: string | null; outlets: StoryRailOutlet[] };

export type StoryRailRelated = {
  id: string;
  title: string;
  note: string;
  /** Set only when the target story is removed. Live links omit it. */
  removed?: { text: string };
};

export type StoryRail = StoryAssociations & {
  seats: StoryRailSeatsPanel[];
  modules: StoryRailModule[];
  dates: StoryRailDate[];
  /** The primary records behind the story, newest first (NEWS-515). */
  artifacts: ShownArtifact[];
  sources: { groups: StoryRailSourceGroup[]; note: string | null };
  related: StoryRailRelated[];
  /** Set only when this story is removed. Live stories omit it. */
  removed?: RemovedDetail;
};

/** A reader sees this instead of a removed story: no seats, dates, sources, or related. */
export type RemovedStoryStub = { removed: true; text: string };

const MAX_DATES = 5;

/** Today's calendar date in New York as YYYY-MM-DD, whatever the process timezone. */
export function todayInNewYork(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const pick = (type: 'year' | 'month' | 'day'): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

type SeatsPanelRow = { title: string; payload: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A segment's parties, or undefined when absent or not a list of name and number rows (read leniently). */
function partiesFrom(raw: unknown): { name: string; value: number }[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const parties: { name: string; value: number }[] = [];
  for (const entry of raw as unknown[]) {
    if (!isRecord(entry)) return undefined;
    const { name, value } = entry;
    if (typeof name !== 'string' || typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    parties.push({ name, value });
  }
  return parties;
}

/** A seats panel as the rail shows it, or null when the stored payload is not the seats shape. */
function seatsFromRow(row: SeatsPanelRow): StoryRailSeatsPanel | null {
  const payload = row.payload;
  if (!isRecord(payload) || !Array.isArray(payload.segments)) return null;
  const segments: StoryRailSeatsSegment[] = [];
  for (const raw of payload.segments as unknown[]) {
    if (!isRecord(raw)) return null;
    const { name, value } = raw;
    if (typeof name !== 'string' || typeof value !== 'number' || !Number.isFinite(value)) return null;
    const parties = partiesFrom(raw.parties);
    segments.push(parties === undefined ? { name, value } : { name, value, parties });
  }
  const { threshold, total, note } = payload;
  if (threshold !== undefined && threshold !== null && (typeof threshold !== 'number' || !Number.isFinite(threshold))) {
    return null;
  }
  if (total !== undefined && total !== null && (typeof total !== 'number' || !Number.isFinite(total))) return null;
  if (note !== undefined && note !== null && typeof note !== 'string') return null;
  const panel: StoryRailSeatsPanel = {
    title: row.title,
    segments,
    threshold: typeof threshold === 'number' ? threshold : null,
    total: typeof total === 'number' ? total : null,
    note: typeof note === 'string' ? note : null,
  };
  if (payload.lead === true) panel.lead = true;
  return panel;
}

async function listSeats(pool: Pool, storyId: string): Promise<StoryRailSeatsPanel[]> {
  const result = await pool.query<SeatsPanelRow>(
    `SELECT title, payload FROM story_panels
     WHERE story_id = $1 AND kind = 'seats' ORDER BY sort, id`,
    [storyId],
  );
  const seats: StoryRailSeatsPanel[] = [];
  for (const row of result.rows) {
    const panel = seatsFromRow(row);
    if (panel !== null) seats.push(panel);
  }
  return seats;
}

type ModuleRow = { id: string; kind: string; title: string; payload: unknown };

/**
 * The story's module panels in sort then id order (NEWS-456). A stored payload that no
 * longer passes its kind's check (stored before NEWS-454 checked it) is left out, so the
 * page never draws a shape it cannot read.
 */
async function listModules(pool: Pool, storyId: string): Promise<StoryRailModule[]> {
  const result = await pool.query<ModuleRow>(
    `SELECT id, kind, title, payload FROM story_panels
     WHERE story_id = $1 AND kind = ANY($2::text[]) ORDER BY sort, id`,
    [storyId, [...STORY_MODULE_KINDS]],
  );
  const modules: StoryRailModule[] = [];
  for (const row of result.rows) {
    if (!isRecord(row.payload)) continue;
    const { lead, ...payload } = row.payload as JsonObject;
    try {
      checkPanelPayload(row.kind, payload);
    } catch {
      continue;
    }
    const module: StoryRailModule = { id: row.id, kind: row.kind as StoryModuleKind, title: row.title, payload };
    if (lead === true) module.lead = true;
    modules.push(module);
  }
  return modules;
}

async function listUpcomingDates(pool: Pool, storyId: string, today: string): Promise<StoryRailDate[]> {
  const result = await pool.query<{ starts_on: string; ends_on: string | null; label: string }>(
    `SELECT starts_on::text AS starts_on, ends_on::text AS ends_on, label
     FROM story_dates
     WHERE story_id = $1 AND COALESCE(ends_on, starts_on) >= $2::date
     ORDER BY starts_on, id
     LIMIT $3`,
    [storyId, today, MAX_DATES],
  );
  return result.rows.map((row) => ({ startsOn: row.starts_on, endsOn: row.ends_on, label: row.label }));
}

type CitationRow = {
  label: string;
  url: string | null;
  source_id: string | null;
  group_label: string | null;
};

type OutletAcc = { name: string; count: number; url: string | null; minSourceId: string | null };
type GroupAcc = { label: string | null; minSourceId: string | null; outlets: Map<string, OutletAcc> };

/** The timeline chips link only http(s). The rail uses the same rule. */
function httpUrl(url: string | null): string | null {
  if (url === null) return null;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}

function lowerId(current: string | null, candidate: string | null): string | null {
  if (candidate === null) return current;
  if (current === null || candidate < current) return candidate;
  return current;
}

function compareIds(a: string | null, b: string | null): number {
  const left = a ?? '';
  const right = b ?? '';
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Outlets that have a source id first, by that id; the rest keep first-seen order. */
function orderOutlets(outlets: Map<string, OutletAcc>): StoryRailOutlet[] {
  const all = [...outlets.values()];
  const withId = all
    .filter((outlet) => outlet.minSourceId !== null)
    .sort((a, b) => compareIds(a.minSourceId, b.minSourceId));
  const without = all.filter((outlet) => outlet.minSourceId === null);
  return [...withId, ...without].map(({ name, count, url }) => ({ name, count, url }));
}

async function listSourceGroups(pool: Pool, storyId: string, admin: boolean, now: Date): Promise<StoryRailSourceGroup[]> {
  const result = await pool.query<CitationRow>(
    `SELECT c.label, c.url, s.id AS source_id, s.group_label
     FROM story_entry_sources c
     JOIN story_entries e ON e.id = c.entry_id
     LEFT JOIN story_sources s ON s.id = c.source_id AND s.story_id = e.story_id
     WHERE e.story_id = $1
       AND ($2::boolean OR e.removed_at IS NULL)
       AND e.occurred_at <= $3
     ORDER BY e.occurred_at DESC, e.id DESC, c.position, c.id`,
    [storyId, admin, now.toISOString()],
  );

  const named = new Map<string, GroupAcc>();
  const untitled: GroupAcc = { label: null, minSourceId: null, outlets: new Map() };
  for (const row of result.rows) {
    const groupLabel = row.group_label?.trim() ?? '';
    let group = untitled;
    if (groupLabel !== '') {
      group = named.get(groupLabel) ?? { label: groupLabel, minSourceId: null, outlets: new Map() };
      named.set(groupLabel, group);
    }
    group.minSourceId = lowerId(group.minSourceId, row.source_id);
    const outlet = group.outlets.get(row.label) ?? {
      name: row.label,
      count: 0,
      url: null,
      minSourceId: null,
    };
    outlet.count += 1;
    if (outlet.url === null) outlet.url = httpUrl(row.url);
    outlet.minSourceId = lowerId(outlet.minSourceId, row.source_id);
    group.outlets.set(row.label, outlet);
  }

  const groups: StoryRailSourceGroup[] = [...named.values()]
    .sort((a, b) => compareIds(a.minSourceId, b.minSourceId))
    .map((group) => ({ label: group.label, outlets: orderOutlets(group.outlets) }));
  if (untitled.outlets.size > 0) groups.push({ label: null, outlets: orderOutlets(untitled.outlets) });
  return groups;
}

type RelatedRow = {
  to_story_id: string;
  note: string;
  title: string;
  owner_user_id: string | null;
  removed_at: Date | string | null;
  removed_reason: string | null;
};

function hasAccount(viewer: DashboardViewer): viewer is DashboardViewer & { userId: string } {
  return typeof viewer.userId === 'string' && viewer.userId.trim() !== '';
}

async function listRelated(pool: Pool, storyId: string, viewer: DashboardViewer): Promise<StoryRailRelated[]> {
  const result = await pool.query<RelatedRow>(
    `SELECT l.to_story_id, l.note, s.title, s.owner_user_id, s.removed_at, s.removed_reason
     FROM story_links l JOIN stories s ON s.id = l.to_story_id
     WHERE l.from_story_id = $1
     ORDER BY l.to_story_id`,
    [storyId],
  );
  const visible = result.rows.filter(
    (row) => mayAddressStory(row.owner_user_id, viewer) && (viewer.admin || row.removed_at === null),
  );
  if (visible.length === 0) return [];

  const hidden = new Set<string>();
  if (hasAccount(viewer)) {
    const hides = await pool.query<{ story_id: string }>(
      `SELECT story_id FROM user_follows
       WHERE user_id = $1 AND state = 'hide' AND topic_id IS NULL AND story_id = ANY($2::text[])`,
      [viewer.userId, visible.map((row) => row.to_story_id)],
    );
    for (const row of hides.rows) hidden.add(row.story_id);
  }
  return visible
    .filter((row) => !hidden.has(row.to_story_id))
    .map((row) => {
      const link: StoryRailRelated = { id: row.to_story_id, title: row.title, note: row.note };
      const removed = removalNote(row.removed_at, row.removed_reason);
      if (removed !== undefined) link.removed = removed;
      return link;
    });
}

type RemovalRow = { removed_at: Date | string | null; removed_reason: string | null };

async function storyRemoval(db: Pick<Pool, 'query'>, storyId: string): Promise<RemovalRow | null> {
  const result = await db.query<RemovalRow>(
    `SELECT removed_at, removed_reason FROM stories WHERE id = $1`,
    [storyId],
  );
  return result.rows[0] ?? null;
}

export async function readStoryRail(
  pool: Pool,
  storyId: string,
  viewer: DashboardViewer,
  options: { now?: Date; matchKinds?: readonly string[] } = {},
): Promise<StoryRail | RemovedStoryStub | null> {
  const story = await readStory(pool, storyId);
  if (!story || !mayAddressStory(story.ownerUserId, viewer)) return null;
  const removal = await storyRemoval(pool, storyId);
  const detail = removedDetail(removal?.removed_at, removal?.removed_reason ?? null);
  if (detail !== undefined && !viewer.admin) return { removed: true, text: detail.text };

  const now = options.now ?? new Date();
  const today = todayInNewYork(now);
  return {
    ...(await readStoryAssociations(pool, story, viewer, now, options.matchKinds)),
    seats: await listSeats(pool, storyId),
    modules: await listModules(pool, storyId),
    dates: await listUpcomingDates(pool, storyId, today),
    artifacts: await listStoryArtifacts(pool, storyId, viewer.admin, now),
    sources: { groups: await listSourceGroups(pool, storyId, viewer.admin, now), note: story.sourcesNote },
    related: await listRelated(pool, storyId, viewer),
    ...(detail === undefined ? {} : { removed: detail }),
  };
}
