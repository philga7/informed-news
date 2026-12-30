import type { Pool } from 'pg';
import { listEntryArtifacts } from '../store/postgres/artifactStore.js';
import { readStoryList, storiesFollowedFirst } from '../store/postgres/dashboardRead.js';
import { readStoryWithState } from '../store/postgres/dashboardStore.js';
import { checkState } from '../store/postgres/dueChecks.js';
import { readStoryRail, todayInNewYork, type StoryRailModule } from '../store/postgres/storyRailRead.js';
import { entryLabel, entryPrecision, type EntryLabel, type EntryPrecision } from '../store/postgres/vocabulary.js';

/**
 * What a reader's AI assistant may read (NEWS-544): the site's shared stories, never as the admin.
 * Every read here leaves out private stories (the reader's own too), removed stories and entries,
 * and entries dated after now. None of them writes: no read place, follow or view time changes.
 */

/** The labels as the site words them, with what each rests on (the how-it-works page). */
export const LABEL_WORDS: Record<EntryLabel, { text: string; restsOn: string }> = {
  official_ruling: { text: 'Official ruling', restsOn: 'a decision on the merits by a court, regulator or other body with the power to decide' },
  official: { text: 'Official', restsOn: "an official body's own record, such as a statement, a filing or a published rule" },
  on_record: { text: 'On record', restsOn: "a named person saying it on the record, or an official alleging it; it shows the statement was made, not that it's true" },
  reported: { text: 'Reported', restsOn: 'two or more independent outlets, each from its own reporting' },
  working: { text: 'Working', restsOn: "what's known so far about something still unfolding; expect it to change" },
  single_outlet: { text: 'Single outlet', restsOn: 'one outlet, not yet confirmed by anyone else' },
  claim_no_new_evidence: { text: 'Claim · no new evidence', restsOn: 'nothing new; a claim made before is repeated without new support' },
  claim_no_evidence_shown: { text: 'Claim · no evidence shown', restsOn: 'nothing shown; a claim or rumour made without evidence' },
};

export type Reading = {
  pool: Pool;
  userId: string;
  now: Date;
  /** The site's address, such as https://news.example.com, that links start with. */
  site: string;
};

export type Page = { limit: number; skip: number };

export function storyUrl(site: string, storyId: string, entryId?: string): string {
  const story = `${site}/shell/story/${encodeURIComponent(storyId)}`;
  return entryId === undefined ? story : `${story}?entry=${encodeURIComponent(entryId)}`;
}

/** A day-only moment is stored as 00:00 UTC of its day, so it is given as the day alone. */
function moment(at: Date, precision: EntryPrecision): string {
  const iso = at.toISOString();
  return precision === 'day' ? iso.slice(0, 10) : iso;
}

function httpUrl(url: string | null): string | null {
  return url !== null && /^https?:\/\//i.test(url.trim()) ? url.trim() : null;
}

export type AssistantEntry = {
  id: string;
  url: string;
  story: { id: string; title: string };
  /** A time, or a day alone when the site has no time. */
  happenedAt: string;
  happenedUntil?: string;
  /** Null for an entry stored before the site kept this. */
  receivedAt: string | null;
  label: string;
  headline: string;
  body?: string;
  changes?: string[];
  sources: { name: string; url: string | null }[];
  /** The primary records behind it. */
  records?: { title: string; issuer: string; url: string; date: string | null; reference: string | null }[];
  /** Present only when no source or record has a link. */
  sourceNote?: string;
  tags?: string[];
  /** The entry on the site that replaces this one. */
  correctedBy?: { id: string; url: string };
  /** The entry this one replaces. */
  corrects?: { id: string; url: string };
};

export type EntryQuery = Page & {
  /** One story, also when the reader hid it. Without it, hidden stories are left out. */
  storyId?: string;
  followedOnly?: boolean;
  /** Only entries that came onto the site between these times, both included. Newest arrival first. */
  arrived?: { since: Date; until: Date };
  /** Every word must be in the headline, the text or the change list. */
  words?: string[];
  /** A tag's name or slug. */
  tag?: string;
  /** Part of an outlet's or issuing body's name. */
  source?: string;
};

type EntryRow = {
  id: string;
  story_id: string;
  story_title: string;
  occurred_at: Date;
  occurred_until: Date | null;
  occurred_precision: string;
  received_at: Date | null;
  label: string;
  headline: string;
  body: string | null;
  changes: string[];
  corrects: string | null;
  corrected_by: string | null;
};

/** `alias` is an entry readers see. $1 is now. */
const shown = (alias: string): string => `${alias}.removed_at IS NULL AND ${alias}.occurred_at <= $1::timestamptz`;

/**
 * When an entry came onto the site: when it was received, or its own time if it was sent ahead of
 * it. One with no received time counts by when it happened, a day-only one by the end of its day.
 */
const ARRIVED = `greatest(e.occurred_at, coalesce(e.received_at,
  CASE e.occurred_precision WHEN 'day' THEN e.occurred_at + interval '1 day' ELSE e.occurred_at END))`;

export async function readEntries(
  { pool, userId, now, site }: Reading,
  query: EntryQuery,
): Promise<{ entries: AssistantEntry[]; more: boolean }> {
  const params: unknown[] = [now.toISOString()];
  const param = (value: unknown): string => `$${params.push(value)}`;
  const where = [shown('e'), 's.removed_at IS NULL', 's.owner_user_id IS NULL'];
  const follows = (state: string): string =>
    `EXISTS (SELECT 1 FROM user_follows f WHERE f.story_id = s.id AND f.user_id = ${param(userId)} AND f.state = '${state}')`;
  if (query.storyId !== undefined) where.push(`s.id = ${param(query.storyId)}`);
  else where.push(query.followedOnly === true ? follows('follow') : `NOT ${follows('hide')}`);
  if (query.arrived !== undefined) {
    const { since, until } = query.arrived;
    where.push(`${ARRIVED} BETWEEN ${param(since.toISOString())}::timestamptz AND ${param(until.toISOString())}::timestamptz`);
  }
  for (const word of query.words ?? []) {
    where.push(`strpos(lower(concat_ws(E'\\n', e.headline, e.body, array_to_string(e.changes, E'\\n'))), lower(${param(word)})) > 0`);
  }
  if (query.tag !== undefined) {
    const tag = param(query.tag);
    where.push(`EXISTS (SELECT 1 FROM entry_tags et JOIN story_tags t ON t.id = et.tag_id
      WHERE et.entry_id = e.id AND lower(${tag}) IN (lower(t.slug), lower(t.name)))`);
  }
  if (query.source !== undefined) {
    const source = param(query.source);
    where.push(`(EXISTS (SELECT 1 FROM story_entry_sources c WHERE c.entry_id = e.id AND strpos(lower(c.label), lower(${source})) > 0)
      OR EXISTS (SELECT 1 FROM entry_artifacts ea JOIN artifacts a ON a.id = ea.artifact_id
        WHERE ea.entry_id = e.id AND a.removed_at IS NULL AND strpos(lower(a.issuer), lower(${source})) > 0))`);
  }
  const result = await pool.query<EntryRow>(
    `SELECT e.id, e.story_id, s.title AS story_title, e.occurred_at, e.occurred_until, e.occurred_precision,
            e.received_at, e.label, e.headline, e.body, e.changes,
            (SELECT o.id FROM story_entries o WHERE o.id = e.corrects AND ${shown('o')}) AS corrects,
            (SELECT c.id FROM story_entries c WHERE c.story_id = e.story_id AND c.corrects = e.id AND ${shown('c')}
              ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1) AS corrected_by
     FROM story_entries e JOIN stories s ON s.id = e.story_id
     WHERE ${where.join(' AND ')}
     ORDER BY ${query.arrived === undefined ? '' : `${ARRIVED} DESC, `}e.occurred_at DESC, e.id DESC
     LIMIT ${param(query.limit + 1)} OFFSET ${param(query.skip)}`,
    params,
  );
  const rows = result.rows.slice(0, query.limit);
  const ids = rows.map((row) => row.id);
  const [sources, tags, artifacts] = await Promise.all([
    pool.query<{ entry_id: string; url: string | null; label: string }>(
      'SELECT entry_id, url, label FROM story_entry_sources WHERE entry_id = ANY($1::text[]) ORDER BY position, id',
      [ids],
    ),
    pool.query<{ entry_id: string; name: string }>(
      `SELECT et.entry_id, t.name FROM entry_tags et JOIN story_tags t ON t.id = et.tag_id
       WHERE et.entry_id = ANY($1::text[]) ORDER BY t.slug`,
      [ids],
    ),
    listEntryArtifacts(pool, ids),
  ]);

  const entries = rows.map((row): AssistantEntry => {
    const precision = entryPrecision(row.occurred_precision);
    const cited = sources.rows
      .filter((source) => source.entry_id === row.id)
      .map((source) => ({ name: source.label, url: httpUrl(source.url) }));
    const records = (artifacts.get(row.id) ?? []).flatMap((item) =>
      'removed' in item
        ? []
        : [{ title: item.title, issuer: item.issuer, url: item.url, date: item.date, reference: item.reference }],
    );
    const tagged = tags.rows.filter((tag) => tag.entry_id === row.id).map((tag) => tag.name);
    const link = (id: string) => ({ id, url: storyUrl(site, row.story_id, id) });
    return {
      ...link(row.id),
      story: { id: row.story_id, title: row.story_title },
      happenedAt: moment(row.occurred_at, precision),
      ...(row.occurred_until === null ? {} : { happenedUntil: moment(row.occurred_until, precision) }),
      receivedAt: row.received_at?.toISOString() ?? null,
      label: LABEL_WORDS[entryLabel(row.label)].text,
      headline: row.headline,
      ...(row.body === null ? {} : { body: row.body }),
      ...(row.changes.length === 0 ? {} : { changes: row.changes }),
      sources: cited,
      ...(records.length === 0 ? {} : { records }),
      ...(records.length === 0 && cited.every((source) => source.url === null)
        ? { sourceNote: 'No source link for this entry.' }
        : {}),
      ...(tagged.length === 0 ? {} : { tags: tagged }),
      ...(row.corrected_by === null ? {} : { correctedBy: link(row.corrected_by) }),
      ...(row.corrects === null ? {} : { corrects: link(row.corrects) }),
    };
  });
  return { entries, more: result.rows.length > query.limit };
}

export type StoryCheck = {
  /** Null when the site has no record of a check. */
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  /** True once the next check is more than an hour late, as the admin's list counts it. */
  overdue: boolean;
};

function storyCheck(last: Date | null, next: Date | null, now: Date): StoryCheck {
  return {
    lastCheckedAt: last?.toISOString() ?? null,
    nextCheckAt: next?.toISOString() ?? null,
    overdue: next !== null && ['late', 'missed'].includes(checkState(next, now)),
  };
}

export type AssistantStory = {
  id: string;
  url: string;
  title: string;
  status: string;
  followed: boolean;
  /** The larger story this one is a branch of. */
  partOf?: string;
  categories: string[];
  now: string | null;
  latestEntryAt: string | null;
  check: StoryCheck;
};

/** Followed stories first, then the most recently updated, as on the Stories page. */
export async function readStories(
  { pool, userId, now, site }: Reading,
  query: Page & { followedOnly: boolean; includeClosed: boolean },
): Promise<{ stories: AssistantStory[]; more: boolean }> {
  const list = await readStoryList(pool, { userId, admin: false }, now, { includeClosed: query.includeClosed });
  const rows = storiesFollowedFirst(list).filter(
    (row) => !row.private && (!query.followedOnly || row.followState === 'follow'),
  );
  const page = rows.slice(query.skip, query.skip + query.limit);
  const checks = await pool.query<{ id: string; last_checked_at: Date | null; next_check_at: Date | null }>(
    'SELECT id, last_checked_at, next_check_at FROM stories WHERE id = ANY($1::text[])',
    [page.map((row) => row.id)],
  );
  const checkOf = new Map(checks.rows.map((row) => [row.id, storyCheck(row.last_checked_at, row.next_check_at, now)]));
  return {
    stories: page.map((row) => ({
      id: row.id,
      url: storyUrl(site, row.id),
      title: row.title,
      status: row.status,
      followed: row.followState === 'follow',
      // A removed hub's name stays on the site's own pages, but nothing removed is sent out.
      ...(row.hubTitle === null || row.hubLink === false ? {} : { partOf: row.hubTitle }),
      categories: row.categories.map((category) => category.name),
      now: row.nowSummary,
      latestEntryAt:
        row.latestEntryAt === null ? null : moment(new Date(row.latestEntryAt), row.latestEntryPrecision ?? 'time'),
      check: checkOf.get(row.id) ?? storyCheck(null, null, now),
    })),
    more: rows.length > query.skip + query.limit,
  };
}

/** Days a figure stays fresh when it does not say, as the story page has it. */
const FIGURE_STALE_DAYS = 30;

function figuresOf(module: StoryRailModule, now: Date) {
  // The rail has already checked the payload's shape.
  const rows = module.payload.rows as { row: string; value: string; source: string; asOf: string; url?: string | null; staleAfterDays?: number | null; note?: string | null }[];
  const today = Date.parse(todayInNewYork(now));
  return rows.map((row) => ({
    name: row.row,
    value: row.value,
    source: { name: row.source, url: row.url ?? null },
    asOf: row.asOf,
    outOfDate: today - Date.parse(row.asOf) > (row.staleAfterDays ?? FIGURE_STALE_DAYS) * 86_400_000,
    ...(row.note ? { note: row.note } : {}),
  }));
}

/** One shared story, or null when there is none: a private or removed one answers the same. */
export async function readOneStory(reading: Reading, storyId: string, page: Page) {
  const { pool, userId, now, site } = reading;
  const found = await readStoryWithState(pool, storyId);
  if (found === null || found.story.ownerUserId !== null || found.removedAt !== null) return null;
  const rail = await readStoryRail(pool, storyId, { userId, admin: false }, { now });
  if (rail === null || 'text' in rail) return null;
  const { story } = found;
  const { entries, more } = await readEntries(reading, { ...page, storyId });
  const { brief } = rail;
  return {
    id: story.id,
    url: storyUrl(site, story.id),
    title: story.title,
    status: story.status,
    ...(found.closedAt === null ? {} : { closedAt: found.closedAt.toISOString() }),
    now: story.nowSummary,
    nowUpdatedAt: story.nowUpdatedAt,
    check: storyCheck(dateOf(story.lastCheckedAt), dateOf(story.nextCheckAt), now),
    ...(brief === undefined
      ? {}
      : {
          brief: {
            writtenBy: 'AI, from the entries each point links to',
            writtenAt: brief.writtenAt,
            newerEntries: brief.newerCount,
            points: brief.points.map((point) => ({
              text: point.text,
              label: LABEL_WORDS[point.label].text,
              entries: point.entries.map((entry) => storyUrl(site, story.id, entry.id)),
            })),
          },
        }),
    entries,
    moreEntries: more,
    records: rail.artifacts.flatMap((item) =>
      'removed' in item
        ? []
        : [{ title: item.title, issuer: item.issuer, url: item.url, date: item.date, reference: item.reference }],
    ),
    figures: rail.modules.filter((module) => module.kind === 'figures').flatMap((module) => figuresOf(module, now)),
    nextDates: rail.dates,
  };
}

function dateOf(iso: string | null): Date | null {
  return iso === null ? null : new Date(iso);
}
