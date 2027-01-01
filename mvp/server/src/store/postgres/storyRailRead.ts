import type { Pool } from 'pg';
import { mayAddressStory } from '../../dashboard/storyAccess.js';
import { listStoryArtifacts, type ShownArtifact } from './artifactStore.js';
import type { DashboardViewer } from './dashboardRead.js';
import { readStory } from './dashboardStore.js';
import { readStoryChecks } from './feedReports.js';
import { removalNote, removedDetail, type RemovedDetail } from './softRemove.js';
import { readStoryAssociations, type StoryAssociations } from './storyAssociationsRead.js';
import { briefCitedIds, checkPanelPayload, type CheckPayload } from './jsonShapes.js';
import { asInstant, type JsonObject } from './storeSupport.js';
import { ENTRY_LABELS, entryLabel, entryPrecision, weakestLabel, type EntryLabel, type EntryPrecision } from './vocabulary.js';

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
export const STORY_MODULE_KINDS = ['fronts', 'claims', 'figures', 'actors', 'watch', 'quakes'] as const;
export type StoryModuleKind = (typeof STORY_MODULE_KINDS)[number];

/**
 * One story module as the page draws it: the panel's payload as checked on the way in
 * (such as `{ rows }`, or `{ items }` for watch), without the stored lead flag.
 */
export type StoryRailModule = {
  id: string;
  kind: StoryModuleKind;
  title: string;
  payload: JsonObject;
  /** Set only on the story's lead panel. */
  lead?: true;
  /** On `quakes` only: when the card last matched its source, or null when no run said so (NEWS-556). */
  checkedAt?: string | null;
};

/** One point of the story's brief, with the entries it rests on in the order cited. */
export type StoryBriefPoint = {
  text: string;
  /** The weakest label among the cited entries, worked out here and never sent by the writer. */
  label: EntryLabel;
  entries: { id: string; occurredAt: string; precision: EntryPrecision }[];
};

/** The AI-written brief in the story's NOW box (NEWS-482). */
export type StoryBrief = {
  writtenAt: string;
  points: StoryBriefPoint[];
  /** How many entries it was written from. */
  entryCount: number;
  /** Entries on the timeline that the writer had not read, not counting ones older than all it read. */
  newerCount: number;
};

/** One entry the state line rests on, with the outlets it cites. */
export type StoryCheckEntry = {
  id: string;
  occurredAt: string;
  precision: EntryPrecision;
  headline: string;
  label: EntryLabel;
  outlets: string[];
};

/**
 * What the top of an open story's NOW box is drawn from (NEWS-523): when the story was last
 * checked, what that check recorded, and the labels on its newest entries.
 */
export type StoryRailCheck = {
  /** Null when the site has no record of a check. */
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  /** What the last check looked at, or null when the agent that made it did not record it. */
  recorded: { searches: number; sites: string[]; entriesAdded: number } | null;
  /** Where the story stands, as that check wrote it. Null while an entry it cites is off the timeline. */
  line: { text: string; label: EntryLabel; entries: StoryCheckEntry[] } | null;
  /** Up to `NEWEST_LABELS` newest entries, counted by label, strongest label first. */
  labels: { label: EntryLabel; count: number }[];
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
  /** Left out when there is none, or while an entry it cites is removed, corrected or dated ahead. */
  brief?: StoryBrief;
  /** Left out for a closed story, which has no more checks. */
  check?: StoryRailCheck;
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

/** The feed that keeps the Earthquakes card (feeders/sources.json). It reports a reading only once the page holds it. */
const QUAKES_FEED = 'places';

/**
 * The Earthquakes card with the time of its last check (NEWS-556). A closed story is over, so its
 * card is left out. A feed that lists stories gives each its own time (NEWS-562): a story it has
 * never listed has none. One that lists none gives every card its last good time.
 */
async function withQuakeChecks(pool: Pool, storyId: string, modules: StoryRailModule[], closed: boolean): Promise<StoryRailModule[]> {
  if (!modules.some((module) => module.kind === 'quakes')) return modules;
  if (closed) return modules.filter((module) => module.kind !== 'quakes');
  const report = await readStoryChecks(pool, QUAKES_FEED);
  const stories = report?.storiesChecked;
  const checkedAt = stories
    ? (Object.hasOwn(stories, storyId) ? stories[storyId]! : null)
    : (report?.lastGoodAt?.toISOString() ?? null);
  return modules.map((module) => (module.kind === 'quakes' ? { ...module, checkedAt } : module));
}

/** The Breaking items without a USGS quake the story's own card lists: one quake, one row (NEWS-556). */
function withoutListedQuakes(breaking: StoryAssociations['breaking'], modules: StoryRailModule[]): StoryAssociations['breaking'] {
  const rows = modules.flatMap((module) => (module.kind === 'quakes' ? (module.payload.rows as { ids: string[] }[]) : []));
  // The World events feeder's id for a quake: feeders/world/agencies.mjs.
  const listed = new Set(rows.flatMap((row) => row.ids.map((id) => `world:usgs:${id}`)));
  return breaking.filter((item) => !listed.has(item.id));
}

type StandingRow = { id: string; headline: string; label: string; occurred_at: Date; occurred_precision: string };

/** The entries that stand on the timeline, newest first: not removed, not dated ahead and not corrected. */
async function listStanding(pool: Pool, storyId: string, now: Date): Promise<StandingRow[]> {
  const result = await pool.query<StandingRow>(
    `SELECT e.id, e.headline, e.label, e.occurred_at, e.occurred_precision
     FROM story_entries e
     WHERE e.story_id = $1 AND e.removed_at IS NULL AND e.occurred_at <= $2
       AND NOT EXISTS (
         SELECT 1 FROM story_entries c
         WHERE c.story_id = e.story_id AND c.corrects = e.id AND c.removed_at IS NULL AND c.occurred_at <= $2
       )
     ORDER BY e.occurred_at DESC, e.id DESC`,
    [storyId, now.toISOString()],
  );
  return result.rows;
}

type BriefPayload = { writtenAt: string; readEntryIds: string[]; points: { text: string; entryIds: string[] }[] };

/**
 * The story's newest brief, or null. It shows only while every entry it cites stands on the
 * timeline (as `readFeaturedStory` has it).
 */
async function readBrief(pool: Pool, storyId: string, now: Date): Promise<StoryBrief | null> {
  const panels = await pool.query<{ payload: unknown }>(
    `SELECT payload FROM story_panels WHERE story_id = $1 AND kind = 'brief' ORDER BY id`,
    [storyId],
  );
  let brief: BriefPayload | null = null;
  for (const row of panels.rows) {
    if (!isRecord(row.payload)) continue;
    try {
      checkPanelPayload('brief', row.payload as JsonObject);
    } catch {
      continue;
    }
    const payload = row.payload as BriefPayload;
    const writtenAt = asInstant(payload.writtenAt, 'writtenAt');
    if (brief === null || writtenAt > brief.writtenAt) brief = { ...payload, writtenAt };
  }
  if (brief === null) return null;

  const rows = await listStanding(pool, storyId, now);
  const standing = new Map(rows.map((row) => [row.id, row]));
  if (!briefCitedIds(brief).every((id) => standing.has(id))) return null;

  const points = brief.points.map(({ text, entryIds }): StoryBriefPoint => {
    const cited = entryIds.flatMap((id) => standing.get(id) ?? []);
    return {
      text,
      label: weakestLabel(cited.map((row) => entryLabel(row.label))),
      entries: cited.map((row) => ({
        id: row.id,
        occurredAt: row.occurred_at.toISOString(),
        precision: entryPrecision(row.occurred_precision),
      })),
    };
  });
  // The writer reads the latest entries only, so one listed after all of those is not news. By place,
  // not by time: day-only entries share one time.
  const isRead = rows.map((row) => brief.readEntryIds.includes(row.id));
  const newerCount = isRead.slice(0, isRead.lastIndexOf(true) + 1).filter((read) => !read).length;
  return { writtenAt: brief.writtenAt, points, entryCount: brief.readEntryIds.length, newerCount };
}

/** How many of the newest entries the label counts cover. */
export const NEWEST_LABELS = 10;

/** The outlets each entry cites, in the order cited and once each. */
async function outletsOf(pool: Pool, entryIds: string[]): Promise<Map<string, string[]>> {
  const result = await pool.query<{ entry_id: string; label: string }>(
    `SELECT entry_id, label FROM story_entry_sources WHERE entry_id = ANY($1::text[]) ORDER BY position, id`,
    [entryIds],
  );
  const outlets = new Map<string, string[]>();
  for (const { entry_id: id, label } of result.rows) {
    const names = outlets.get(id) ?? [];
    if (!names.includes(label)) names.push(label);
    outlets.set(id, names);
  }
  return outlets;
}

/** The record of the check made at `lastCheckedAt`, or null: an older record says nothing about a later check. */
async function readCheckRecord(pool: Pool, storyId: string, lastCheckedAt: string): Promise<CheckPayload | null> {
  const panels = await pool.query<{ payload: unknown }>(
    `SELECT payload FROM story_panels WHERE story_id = $1 AND kind = 'check' ORDER BY id`,
    [storyId],
  );
  for (const { payload } of panels.rows) {
    if (!isRecord(payload)) continue;
    try {
      checkPanelPayload('check', payload as JsonObject);
    } catch {
      continue;
    }
    const record = payload as CheckPayload;
    if (Date.parse(record.checkedAt) === Date.parse(lastCheckedAt)) return record;
  }
  return null;
}

async function readCheck(
  pool: Pool,
  story: { id: string; lastCheckedAt: string | null; nextCheckAt: string | null },
  now: Date,
): Promise<StoryRailCheck> {
  const { lastCheckedAt, nextCheckAt } = story;
  const rows = await listStanding(pool, story.id, now);
  const newest = rows.slice(0, NEWEST_LABELS).map((row) => entryLabel(row.label));
  const labels = ENTRY_LABELS.map((label) => ({ label, count: newest.filter((l) => l === label).length }));
  const check: StoryRailCheck = {
    lastCheckedAt,
    nextCheckAt,
    recorded: null,
    line: null,
    labels: labels.filter(({ count }) => count > 0),
  };
  const record = lastCheckedAt === null ? null : await readCheckRecord(pool, story.id, lastCheckedAt);
  if (record === null) return check;
  check.recorded = { searches: record.searches, sites: record.sites, entriesAdded: record.entriesAdded };
  if (record.line === undefined) return check;

  const standing = new Map(rows.map((row) => [row.id, row]));
  const cited = record.line.entryIds.flatMap((id) => standing.get(id) ?? []);
  if (cited.length < record.line.entryIds.length) return check;
  const outlets = await outletsOf(pool, record.line.entryIds);
  check.line = {
    text: record.line.text,
    label: weakestLabel(cited.map((row) => entryLabel(row.label))),
    entries: cited.map((row) => ({
      id: row.id,
      occurredAt: row.occurred_at.toISOString(),
      precision: entryPrecision(row.occurred_precision),
      headline: row.headline,
      label: entryLabel(row.label),
      outlets: outlets.get(row.id) ?? [],
    })),
  };
  return check;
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
  const brief = await readBrief(pool, storyId, now);
  const modules = await withQuakeChecks(pool, storyId, await listModules(pool, storyId), story.status === 'closed');
  const associations = await readStoryAssociations(pool, story, viewer, now, options.matchKinds);
  return {
    ...associations,
    breaking: withoutListedQuakes(associations.breaking, modules),
    seats: await listSeats(pool, storyId),
    modules,
    ...(brief === null ? {} : { brief }),
    ...(story.status === 'closed' ? {} : { check: await readCheck(pool, story, now) }),
    dates: await listUpcomingDates(pool, storyId, today),
    artifacts: await listStoryArtifacts(pool, storyId, viewer.admin, now),
    sources: { groups: await listSourceGroups(pool, storyId, viewer.admin, now), note: story.sourcesNote },
    related: await listRelated(pool, storyId, viewer),
    ...(detail === undefined ? {} : { removed: detail }),
  };
}
