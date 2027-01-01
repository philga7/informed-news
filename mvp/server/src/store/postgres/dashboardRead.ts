import type { Pool } from 'pg';
import { readBreaking, type BreakingItemRow } from './breakingRead.js';
import { removalNote } from './softRemove.js';
import { DashboardStoreError, type JsonObject } from './storeSupport.js';
import {
  entryPrecision,
  followState,
  morningKind,
  storyRole,
  storyStatus,
  type EntryPrecision,
  type MorningKind,
  type StoryRole,
  type StoryStatus,
} from './vocabulary.js';

/**
 * The home dashboard (NEWS-225): stories the viewer may see, split into
 * developing, quiet, and hidden, plus category counts, trackers, and the
 * latest Morning card of each kind. A removed story is absent unless the
 * viewer is admin. An admin row keeps its title and summary and adds
 * `removed`. A branch names its hub, removed or not; when that hub is removed a
 * non-admin also gets `hubLink: false` so the shell shows it unlinked (NEWS-337). Latest-entry
 * time and newCount skip removed entries for every viewer. On the dashboard,
 * newCount is 0 for a story the viewer does not follow (NEWS-449). Morning keeps the
 * latest unremoved card of each kind.
 */

/**
 * CFP left the site on Jan 1, 2027, and its stored items are kept but never read here. A shell
 * from before that refuses a dashboard with no `cfp` and no `updates.cfpAt`, so both are sent
 * empty until no such shell can be running.
 */
const NO_CFP = { items: [], newCount: 0, readUpTo: null, footer: null } as const;

export type DashboardViewer = { userId: string | null; admin: boolean };

export type DashboardStoryRow = {
  id: string;
  title: string;
  role: StoryRole;
  status: StoryStatus;
  nowSummary: string | null;
  /** ISO time of the latest entry at or before now, or null when it has none (NEWS-352). */
  latestEntryAt: string | null;
  latestEntryPrecision: EntryPrecision | null;
  newCount: number;
  /** The viewer's story marker, or null when they have none. */
  readUpTo: string | null;
  categories: { id: string; name: string }[];
  /** `"follow"` when this viewer follows the story. A hide is not a row. */
  followState: 'follow' | null;
  /** The hub title for a branch, otherwise null. A removed hub keeps its title (NEWS-337). */
  hubTitle: string | null;
  /** The hub id for a branch, otherwise null. */
  hubId: string | null;
  /** True when the story has an owner. */
  private: boolean;
  /** True when the viewer owns this private story: the Stories page's "Mine" (NEWS-343). */
  mine: boolean;
  /** False only when a non-admin's hub is removed: show the title without a link. */
  hubLink?: false;
  /** Set only when the story is removed. Live rows omit it. */
  removed?: { text: string };
  /** ISO time the story was closed; set only on a closed story (NEWS-404). */
  closedAt?: string;
};

export type MorningCard = {
  id: string;
  postedAt: string;
  body: string;
  link: string | null;
  data: JsonObject | null;
};

export type DashboardRead = {
  developing: DashboardStoryRow[];
  quiet: DashboardStoryRow[];
  hidden: { id: string; title: string; removed?: { text: string } }[];
  categories: { id: string; name: string; count: number }[];
  trackers: {
    stories: { id: string; title: string; newCount: number }[];
    weather: { newCount: 1 } | null;
  };
  breaking: BreakingItemRow[];
  cfp: typeof NO_CFP;
  /** Left out for a session without Morning (NEWS-446). */
  morning?: Record<MorningKind, MorningCard | null>;
  updates: DashboardUpdates;
};

/**
 * NEWS-446: `morning: false` reads no Morning at all. The answer then has no `morning`,
 * no weather tracker and no weather-alerts time, since those come from the weather card.
 * The route decides (dashboard/morningAccess.ts); there is no default, so no caller reads
 * Morning without saying so.
 */
export type DashboardReadOptions = { morning: boolean; now?: Date };

/**
 * The header's update times (NEWS-340), UTC ISO or null when there is nothing:
 * the newest unremoved entry on a story this viewer may see, and the latest weather
 * card's `alertsAt`. An entry dated
 * after now is left out of `storiesAt`, so it is never later than now (NEWS-346).
 */
export type DashboardUpdates = {
  storiesAt: string | null;
  cfpAt: null;
  alertsAt: string | null;
};

const UPDATES_SQL = `SELECT
  (SELECT MAX(e.occurred_at)
     FROM story_entries e
     JOIN stories s ON s.id = e.story_id
    WHERE e.removed_at IS NULL
      AND NOT s.draft
      AND e.occurred_at <= $3::timestamptz
      AND ($1::boolean OR (s.removed_at IS NULL
           AND (s.owner_user_id IS NULL OR s.owner_user_id = $2::text)))) AS stories_at`;

function alertsAtOf(card: MorningCard | null): string | null {
  const value = card?.data?.alertsAt;
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

/**
 * `weather` is the weather card already read, `null` for none (a session without Morning
 * passes `null`, NEWS-446), or `'read'` to look the latest one up here.
 */
export async function readDashboardUpdates(
  pool: Pool,
  viewer: DashboardViewer,
  weather: MorningCard | null | 'read',
  now: Date = new Date(),
): Promise<DashboardUpdates> {
  const times = await pool.query<{ stories_at: Date | string | null }>(
    UPDATES_SQL,
    [viewer.admin, viewer.userId, now.toISOString()],
  );
  const row = times.rows[0];
  let card = weather;
  if (card === 'read') {
    const latest = await pool.query<MorningSqlRow>(
      `SELECT id, kind, body, link, posted_at, data FROM morning_items
       WHERE removed_at IS NULL AND kind = 'weather'
       ORDER BY posted_at DESC, id DESC LIMIT 1`,
    );
    card = latest.rows[0] ? cardFrom(latest.rows[0]) : null;
  }
  return {
    storiesAt: iso(row?.stories_at ?? null),
    cfpAt: null,
    alertsAt: alertsAtOf(card),
  };
}

type StorySqlRow = {
  id: string;
  title: string;
  role: string;
  status: string;
  now_summary: string | null;
  owner_user_id: string | null;
  hub_id: string | null;
  hub_title: string | null;
  hub_removed: boolean | null;
  latest_entry_at: Date | string | null;
  latest_entry_precision: string | null;
  read_up_to: Date | string | null;
  has_marker: boolean;
  new_count: number | string;
  follow_state: string | null;
  removed_at: Date | string | null;
  removed_reason: string | null;
  closed_at: Date | string | null;
};

type CategorySqlRow = {
  id: string;
  name: string;
  story_id: string | null;
};

type MorningSqlRow = {
  id: string;
  kind: string;
  body: string;
  link: string | null;
  posted_at: Date | string;
  data: JsonObject | null;
};

const STORY_SQL = `WITH visible AS (
  SELECT s.id, s.title, s.role, s.status, s.now_summary, s.owner_user_id, s.hub_id,
         s.removed_at, s.removed_reason, s.closed_at
  FROM stories s
  WHERE ($1::boolean OR s.owner_user_id IS NULL OR s.owner_user_id = $2::text)
    AND ($1::boolean OR s.removed_at IS NULL)
    -- NEWS-522: an unpublished draft is reached from the admin pages only.
    AND NOT s.draft
),
latest AS (
  SELECT DISTINCT ON (story_id) story_id, occurred_at, occurred_precision
  FROM story_entries
  WHERE removed_at IS NULL AND occurred_at <= $3::timestamptz
  ORDER BY story_id, occurred_at DESC, id DESC
),
entry_counts AS (
  SELECT story_id, COUNT(*)::int AS total
  FROM story_entries
  WHERE removed_at IS NULL AND occurred_at <= $3::timestamptz
  GROUP BY story_id
),
markers AS (
  SELECT tracker_id AS story_id, read_up_to
  FROM read_markers
  WHERE user_id = $2::text AND tracker_kind = 'story'
),
newer AS (
  SELECT e.story_id, COUNT(*)::int AS newer
  FROM story_entries e
  JOIN markers m ON m.story_id = e.story_id
  WHERE m.read_up_to IS NOT NULL AND e.occurred_at > m.read_up_to AND e.removed_at IS NULL
    AND e.occurred_at <= $3::timestamptz
  GROUP BY e.story_id
)
SELECT
  v.id,
  v.title,
  v.role,
  v.status,
  v.now_summary,
  v.owner_user_id,
  v.hub_id,
  v.removed_at,
  v.removed_reason,
  v.closed_at,
  hub.title AS hub_title,
  (hub.removed_at IS NOT NULL) AS hub_removed,
  l.occurred_at AS latest_entry_at,
  l.occurred_precision AS latest_entry_precision,
  m.read_up_to,
  (m.read_up_to IS NOT NULL) AS has_marker,
  CASE
    WHEN m.read_up_to IS NULL THEN COALESCE(c.total, 0)
    ELSE COALESCE(n.newer, 0)
  END AS new_count,
  f.state AS follow_state
FROM visible v
LEFT JOIN stories hub ON hub.id = v.hub_id
LEFT JOIN latest l ON l.story_id = v.id
LEFT JOIN entry_counts c ON c.story_id = v.id
LEFT JOIN markers m ON m.story_id = v.id
LEFT JOIN newer n ON n.story_id = v.id
LEFT JOIN user_follows f ON f.story_id = v.id AND f.user_id = $2::text`;

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new DashboardStoreError('a dashboard time is not a timestamp');
  }
  return parsed.toISOString();
}

function wholeCount(value: number | string): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new DashboardStoreError('newCount is not a whole number');
  }
  return parsed;
}

function byLatestThenTitle(a: DashboardStoryRow, b: DashboardStoryRow): number {
  if (a.latestEntryAt !== b.latestEntryAt) {
    if (a.latestEntryAt === null) return 1;
    if (b.latestEntryAt === null) return -1;
    return a.latestEntryAt < b.latestEntryAt ? 1 : -1;
  }
  if (a.title !== b.title) return a.title < b.title ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/**
 * Followed stories first, then the rest; within each group, byLatestThenTitle
 * (NEWS-405). Home's Developing list and the Stories page use it.
 */
function byFollowedThenLatest(a: DashboardStoryRow, b: DashboardStoryRow): number {
  const followed = Number(b.followState === 'follow') - Number(a.followState === 'follow');
  return followed !== 0 ? followed : byLatestThenTitle(a, b);
}

function byTitleThenId(a: { title: string; id: string }, b: { title: string; id: string }): number {
  if (a.title !== b.title) return a.title < b.title ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

function storyFrom(
  row: StorySqlRow,
  followed: boolean,
  viewer: DashboardViewer,
  followedCountsOnly: boolean,
): DashboardStoryRow {
  const precision =
    row.latest_entry_precision === null ? null : entryPrecision(row.latest_entry_precision);
  const story: DashboardStoryRow = {
    id: row.id,
    title: row.title,
    role: storyRole(row.role),
    status: storyStatus(row.status),
    nowSummary: row.now_summary,
    latestEntryAt: iso(row.latest_entry_at),
    latestEntryPrecision: precision,
    // On the dashboard only a followed story shows a count (NEWS-449); an unfollowed one shows its age.
    newCount: followed || !followedCountsOnly ? wholeCount(row.new_count) : 0,
    readUpTo: row.has_marker ? iso(row.read_up_to) : null,
    categories: [],
    followState: followed ? 'follow' : null,
    hubTitle: row.hub_title,
    hubId: row.hub_id,
    private: row.owner_user_id !== null,
    mine: row.owner_user_id !== null && row.owner_user_id === viewer.userId,
  };
  if (row.hub_removed === true && !viewer.admin) story.hubLink = false;
  const removed = removalNote(row.removed_at, row.removed_reason);
  if (removed !== undefined) story.removed = removed;
  const closedAt = iso(row.closed_at);
  if (story.status === 'closed' && closedAt !== null) story.closedAt = closedAt;
  return story;
}

/** Latest unremoved item of one card: greatest posted_at, then greatest id. The filter runs before distinct-on. */
const MORNING_SQL = `SELECT DISTINCT ON (kind) id, kind, body, link, posted_at, data
FROM morning_items
WHERE removed_at IS NULL
ORDER BY kind, posted_at DESC, id DESC`;

function cardFrom(row: MorningSqlRow): MorningCard {
  const postedAt = iso(row.posted_at);
  if (postedAt === null) throw new DashboardStoreError('a morning item has no posted time');
  return {
    id: row.id,
    postedAt,
    body: row.body,
    link: row.link,
    data: row.data,
  };
}

/**
 * How far this viewer has read the weather card.
 * `undefined` means no marker. A row whose read_up_to is null counts as no marker.
 */
async function weatherReadUpTo(pool: Pool, userId: string): Promise<string | undefined> {
  const result = await pool.query<{ read_up_to: Date | string | null }>(
    `SELECT read_up_to FROM read_markers WHERE user_id = $1 AND tracker_kind = 'weather'`,
    [userId],
  );
  const row = result.rows[0];
  if (!row || row.read_up_to === null) return undefined;
  return iso(row.read_up_to) ?? undefined;
}

/**
 * The latest unremoved weather card's `postedAt`, or null when there is none. The weather
 * read-marker route refuses a read place after it (NEWS-347), as the CFP route does.
 */
export async function readLatestWeatherPostedAt(pool: Pool): Promise<string | null> {
  const result = await pool.query<{ newest: Date | string | null }>(
    `SELECT MAX(posted_at) AS newest FROM morning_items WHERE removed_at IS NULL AND kind = 'weather'`,
  );
  return iso(result.rows[0]?.newest ?? null);
}

function weatherTracker(
  item: MorningCard | null,
  readUpTo: string | undefined,
): { newCount: 1 } | null {
  if (!item) return null;
  if (readUpTo === undefined) return { newCount: 1 };
  if (item.postedAt > readUpTo) return { newCount: 1 };
  return null;
}

/**
 * The stories this viewer may see, as the dashboard and the Stories page (NEWS-341) both
 * draw them: developing and quiet rows, newest entry first, the hidden titles, and every
 * category with how many shown stories it holds, for the Stories page's pills. Home's chips
 * count its Developing rows in the browser instead (NEWS-413). A row's time and order come from its
 * newest unremoved entry at or before `now`, and its "+N new" counts only those; a later
 * entry is left out, not clamped (NEWS-352, the NEWS-346 rule).
 */
export type StoryListRead = Pick<DashboardRead, 'developing' | 'quiet' | 'hidden' | 'categories'> & {
  /** Closed stories the viewer may see and has not hidden, listed or not (NEWS-404). */
  closedCount: number;
};

/**
 * NEWS-404: closed stories are left out unless `includeClosed` (the Stories
 * page's "Include closed", and search, so a closed story stays findable).
 * Category counts follow what is listed.
 */
export type StoryListOptions = {
  includeClosed?: boolean;
  /** NEWS-449: an unfollowed story gets newCount 0. The dashboard sets it; Stories and search do not. */
  followedCountsOnly?: boolean;
};

export async function readStoryList(
  pool: Pool,
  viewer: DashboardViewer,
  now: Date = new Date(),
  options: StoryListOptions = {},
): Promise<StoryListRead> {
  const stories = await pool.query<StorySqlRow>(STORY_SQL, [viewer.admin, viewer.userId, now.toISOString()]);
  const developing: DashboardStoryRow[] = [];
  const quiet: DashboardStoryRow[] = [];
  const hidden: DashboardRead['hidden'] = [];
  let closedCount = 0;

  for (const row of stories.rows) {
    const state = row.follow_state === null ? null : followState(row.follow_state);
    if (row.status === 'closed' && state !== 'hide') {
      closedCount += 1;
      if (options.includeClosed !== true) continue;
    }
    switch (state) {
      case 'hide': {
        const item: DashboardRead['hidden'][number] = { id: row.id, title: row.title };
        const removed = removalNote(row.removed_at, row.removed_reason);
        if (removed !== undefined) item.removed = removed;
        hidden.push(item);
        break;
      }
      case 'follow':
      case null: {
        const item = storyFrom(row, state === 'follow', viewer, options.followedCountsOnly === true);
        // Quiet follows the true count, so an unfollowed story with unread entries stays developing.
        if (row.has_marker && wholeCount(row.new_count) === 0) quiet.push(item);
        else developing.push(item);
        break;
      }
      default: {
        const unexpected: never = state;
        throw new DashboardStoreError(`unexpected follow state ${String(unexpected)}`);
      }
    }
  }

  const shown = new Set([...developing, ...quiet].map((row) => row.id));
  const categories = await pool.query<CategorySqlRow>(
    `SELECT c.id, c.name, sc.story_id
     FROM categories c
     LEFT JOIN story_categories sc ON sc.category_id = c.id
     ORDER BY c.sort, c.name, c.id`,
  );
  const counted: DashboardRead['categories'] = [];
  const onStory = new Map<string, { id: string; name: string }[]>();
  for (const row of categories.rows) {
    const last = counted[counted.length - 1];
    const current = last?.id === row.id ? last : { id: row.id, name: row.name, count: 0 };
    if (current !== last) counted.push(current);
    if (row.story_id !== null && shown.has(row.story_id)) {
      current.count += 1;
      const list = onStory.get(row.story_id) ?? [];
      list.push({ id: row.id, name: row.name });
      onStory.set(row.story_id, list);
    }
  }
  for (const row of [...developing, ...quiet]) {
    row.categories = onStory.get(row.id) ?? [];
  }

  developing.sort(byFollowedThenLatest);
  quiet.sort(byLatestThenTitle);
  hidden.sort(byTitleThenId);
  return { developing, quiet, hidden, categories: counted, closedCount };
}

/** Developing and quiet together, most recently updated first (search). */
export function storiesNewestFirst(read: StoryListRead): DashboardStoryRow[] {
  return [...read.developing, ...read.quiet].sort(byLatestThenTitle);
}

/** One list for the Stories page: developing and quiet together, followed first, then most recently updated (NEWS-405). */
export function storiesFollowedFirst(read: StoryListRead): DashboardStoryRow[] {
  return [...read.developing, ...read.quiet].sort(byFollowedThenLatest);
}

export async function readDashboard(
  pool: Pool,
  viewer: DashboardViewer,
  options: DashboardReadOptions,
): Promise<DashboardRead> {
  const now = options.now ?? new Date();
  const { developing, quiet, hidden, categories: counted } = await readStoryList(pool, viewer, now, {
    followedCountsOnly: true,
  });

  const morning = options.morning ? await readMorningCards(pool) : undefined;
  const weather = morning?.weather ?? null;
  const weatherMark =
    morning === undefined || viewer.userId === null ? undefined : await weatherReadUpTo(pool, viewer.userId);
  return {
    developing,
    quiet,
    hidden,
    categories: counted,
    trackers: {
      // The trackers keep plain recency: following changes the list's order, not the badges (NEWS-405).
      stories: [...developing]
        .sort(byLatestThenTitle)
        .filter((row) => row.newCount > 0)
        .map((row) => ({ id: row.id, title: row.title, newCount: row.newCount })),
      weather: weatherTracker(weather, weatherMark),
    },
    breaking: await readBreaking(pool, viewer, now),
    cfp: NO_CFP,
    ...(morning === undefined ? {} : { morning }),
    updates: await readDashboardUpdates(pool, viewer, weather, now),
  };
}

/** The latest unremoved card of each Morning kind. */
async function readMorningCards(pool: Pool): Promise<Record<MorningKind, MorningCard | null>> {
  const morningRows = await pool.query<MorningSqlRow>(MORNING_SQL);
  const morning: Record<MorningKind, MorningCard | null> = { bluf: null, weather: null, market: null, osint: null };
  for (const row of morningRows.rows) {
    const kind = morningKind(row.kind);
    const card = cardFrom(row);
    switch (kind) {
      case 'bluf':
      case 'weather':
      case 'market':
      case 'osint':
        morning[kind] = card;
        break;
      default: {
        const unexpected: never = kind;
        throw new DashboardStoreError(`unexpected morning kind ${String(unexpected)}`);
      }
    }
  }
  return morning;
}

/**
 * The Sources page (NEWS-342): which outlets the viewer's stories cite, and how often.
 * A citation is a cited source on an unremoved entry of an unremoved story the viewer may
 * see (shared, their own, or every story for the admin) and has not hidden. Removed items
 * stay out for the admin too. The outlet is the citation's label, trimmed, as the story
 * rail names it (the rail does not trim). Its group is the group of its most recent citation that has one: the
 * group lives on each story's source row, so one outlet can carry different groups.
 * `30d` counts entries from the last 30 days up to now; `all` has no lower bound. Neither
 * counts an entry dated after now (as NEWS-346 rules for the header). No ratings.
 */
export type SourcesRange = '30d' | 'all';

export type SourceArticle = {
  title: string | null;
  /** An http(s) link, or null. */
  url: string | null;
  storyId: string;
  storyTitle: string;
  /** The newest entry that cites it. */
  citedAt: string;
  citedPrecision: EntryPrecision;
  note: string | null;
};

export type SourceOutlet = {
  name: string;
  group: string | null;
  citations: number;
  stories: number;
  lastCitedAt: string;
  lastCitedPrecision: EntryPrecision;
  /** One per cited source in each story, newest first. */
  articles: SourceArticle[];
};

const SOURCES_SQL = `SELECT c.id AS citation_id, btrim(c.label) AS outlet, c.url, c.source_id, src.title, src.note, src.group_label,
       e.occurred_at, e.occurred_precision, st.id AS story_id, st.title AS story_title
  FROM story_entry_sources c
  JOIN story_entries e ON e.id = c.entry_id
  JOIN stories st ON st.id = e.story_id
  LEFT JOIN story_sources src ON src.id = c.source_id AND src.story_id = e.story_id
  LEFT JOIN user_follows f ON f.story_id = st.id AND f.user_id = $2::text AND f.state = 'hide'
 WHERE e.removed_at IS NULL
   AND st.removed_at IS NULL
   AND NOT st.draft
   AND ($1::boolean OR st.owner_user_id IS NULL OR st.owner_user_id = $2::text)
   AND f.story_id IS NULL
   AND btrim(c.label) <> ''
   AND ($3::timestamptz IS NULL OR e.occurred_at > $3::timestamptz)
   AND e.occurred_at <= $4::timestamptz
 ORDER BY e.occurred_at DESC, e.id DESC, c.position, c.id`;

type SourceSqlRow = {
  citation_id: string;
  outlet: string;
  url: string | null;
  source_id: string | null;
  title: string | null;
  note: string | null;
  group_label: string | null;
  occurred_at: Date | string;
  occurred_precision: string;
  story_id: string;
  story_title: string;
};

function httpLink(url: string | null): string | null {
  if (url === null) return null;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

export async function readSources(
  pool: Pool,
  viewer: DashboardViewer,
  range: SourcesRange,
  now: Date = new Date(),
): Promise<SourceOutlet[]> {
  const since = range === '30d' ? new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString() : null;
  const result = await pool.query<SourceSqlRow>(SOURCES_SQL, [viewer.admin, viewer.userId, since, now.toISOString()]);
  type Acc = SourceOutlet & { storyIds: Set<string>; articleKeys: Set<string> };
  const outlets = new Map<string, Acc>();
  // Rows come newest first, so the first row of an outlet or an article is its latest.
  for (const row of result.rows) {
    const citedAt = iso(row.occurred_at);
    if (citedAt === null) continue;
    const precision = entryPrecision(row.occurred_precision);
    let outlet = outlets.get(row.outlet);
    if (!outlet) {
      outlet = {
        name: row.outlet,
        group: null,
        citations: 0,
        stories: 0,
        lastCitedAt: citedAt,
        lastCitedPrecision: precision,
        articles: [],
        storyIds: new Set(),
        articleKeys: new Set(),
      };
      outlets.set(row.outlet, outlet);
    }
    outlet.citations += 1;
    outlet.storyIds.add(row.story_id);
    const group = row.group_label?.trim() ?? '';
    if (outlet.group === null && group !== '') outlet.group = group;
    // A citation with neither a source row nor a non-blank link is its own article.
    const key = `${row.story_id}\u0000${row.source_id ?? (row.url?.trim() || `citation:${row.citation_id}`)}`;
    if (!outlet.articleKeys.has(key)) {
      outlet.articleKeys.add(key);
      outlet.articles.push({
        title: row.title?.trim() || null,
        url: httpLink(row.url),
        storyId: row.story_id,
        storyTitle: row.story_title,
        citedAt,
        citedPrecision: precision,
        note: row.note?.trim() || null,
      });
    }
  }
  return [...outlets.values()]
    .map(({ storyIds, articleKeys: _keys, ...outlet }) => ({ ...outlet, stories: storyIds.size }))
    .sort((a, b) => {
      if (a.citations !== b.citations) return b.citations - a.citations;
      if (a.lastCitedAt !== b.lastCitedAt) return a.lastCitedAt < b.lastCitedAt ? 1 : -1;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
}
