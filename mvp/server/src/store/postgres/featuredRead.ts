import type { Pool } from 'pg';
import { listEntryArtifacts } from './artifactStore.js';
import { entryLabel, entryPrecision, storyStatus, type EntryLabel, type EntryPrecision, type StoryStatus } from './vocabulary.js';

/**
 * The public featured-story read (NEWS-486; docs/decisions/2026-12-19-public-featured-story.md).
 * Read signed out, so it returns only the fields below and nothing else about the story.
 */

/** Labels shown green: they rest on a ruling, an official body's own record, or a named person on the record. */
export const GREEN_LABELS: readonly EntryLabel[] = ['official_ruling', 'official', 'on_record'];
/** Labels shown amber: one outlet, still being worked, or a claim with nothing new behind it. */
export const AMBER_LABELS: readonly EntryLabel[] = [
  'single_outlet',
  'working',
  'claim_no_new_evidence',
  'claim_no_evidence_shown',
];

export type FeaturedEntry = {
  headline: string;
  label: EntryLabel;
  occurredAt: string;
  precision: EntryPrecision;
  /** The entry's artifacts, by issuing body (NEWS-515), then the outlets it cites. */
  sources: { outlet: string; url: string | null }[];
};

export type FeaturedStory = {
  id: string;
  title: string;
  status: StoryStatus;
  cadence: string | null;
  /** Entries not removed and not dated ahead of now, as the story page counts them. */
  entryCount: number;
  /** The earliest of those entries, with its precision (a 'day' entry is 00:00 UTC of its day). */
  firstEntryAt: string | null;
  firstEntryPrecision: EntryPrecision | null;
  nowSummary: string | null;
  /**
   * The newest standing entry (not removed, not ahead of now, not corrected), whatever its
   * label, with its precision; null with none (NEWS-495). The card's "updated" time.
   */
  latestEntryAt: string | null;
  latestEntryPrecision: EntryPrecision | null;
  entries: FeaturedEntry[];
};

type StoryRow = {
  id: string;
  title: string;
  status: string;
  cadence: string | null;
  now_summary: string | null;
  entry_count: number;
  first_at: Date | null;
  first_precision: string | null;
};

type EntryRow = {
  id: string;
  headline: string;
  label: string;
  occurred_at: Date;
  occurred_precision: string;
};

/**
 * The featured story as the landing page shows it, or null when none is
 * featured or the featured one may not be shown signed out: private (it has an
 * owner) or removed, closed or not. A closed story that is not removed is shown.
 */
export async function readFeaturedStory(pool: Pick<Pool, 'query'>, now: Date = new Date()): Promise<FeaturedStory | null> {
  const at = now.toISOString();
  const story = await pool.query<StoryRow>(
    `SELECT s.id, s.title, s.status, s.cadence, s.now_summary,
            (SELECT count(*)::int FROM story_entries e
              WHERE e.story_id = s.id AND e.removed_at IS NULL AND e.occurred_at <= $1) AS entry_count,
            first.occurred_at AS first_at, first.occurred_precision AS first_precision
     FROM stories s
     LEFT JOIN LATERAL (
       SELECT occurred_at, occurred_precision FROM story_entries e
       WHERE e.story_id = s.id AND e.removed_at IS NULL AND e.occurred_at <= $1
       ORDER BY occurred_at, id LIMIT 1
     ) first ON true
     WHERE s.featured_at IS NOT NULL AND s.owner_user_id IS NULL AND s.removed_at IS NULL
     LIMIT 1`,
    [at],
  );
  const row = story.rows[0];
  if (row === undefined) return null;

  // Entries that stand: not removed, not ahead of now, and not corrected by an
  // unremoved entry (the story page shows the correction in their place).
  const standing = await pool.query<EntryRow>(
    `SELECT e.id, e.headline, e.label, e.occurred_at, e.occurred_precision
     FROM story_entries e
     WHERE e.story_id = $1 AND e.removed_at IS NULL AND e.occurred_at <= $2
       AND NOT EXISTS (
         SELECT 1 FROM story_entries c
         WHERE c.story_id = e.story_id AND c.corrects = e.id AND c.removed_at IS NULL AND c.occurred_at <= $2
       )
     ORDER BY e.occurred_at DESC, e.id DESC`,
    [row.id, at],
  );
  const entries = standing.rows;
  const latest = entries[0];
  const green = entries.find((entry) => GREEN_LABELS.includes(entryLabel(entry.label)));
  const amber = entries.find((entry) => AMBER_LABELS.includes(entryLabel(entry.label)));
  const chosen = green !== undefined && amber !== undefined ? [green, amber] : entries.slice(0, 2);

  const sourcesByEntry = new Map<string, { outlet: string; url: string | null }[]>();
  if (chosen.length > 0) {
    for (const [entryId, artifacts] of await listEntryArtifacts(pool, chosen.map((entry) => entry.id))) {
      const live = artifacts.flatMap((item) => ('removed' in item ? [] : [{ outlet: item.issuer, url: item.url }]));
      sourcesByEntry.set(entryId, live);
    }
    const sources = await pool.query<{ entry_id: string; url: string | null; label: string }>(
      `SELECT entry_id, url, label FROM story_entry_sources
       WHERE entry_id = ANY($1::text[]) ORDER BY entry_id, position, id`,
      [chosen.map((entry) => entry.id)],
    );
    for (const source of sources.rows) {
      const list = sourcesByEntry.get(source.entry_id) ?? [];
      list.push({ outlet: source.label, url: source.url });
      sourcesByEntry.set(source.entry_id, list);
    }
  }

  return {
    id: row.id,
    title: row.title,
    status: storyStatus(row.status),
    cadence: row.cadence,
    entryCount: row.entry_count,
    firstEntryAt: row.first_at === null ? null : row.first_at.toISOString(),
    firstEntryPrecision: row.first_precision === null ? null : entryPrecision(row.first_precision),
    nowSummary: row.now_summary,
    latestEntryAt: latest === undefined ? null : latest.occurred_at.toISOString(),
    latestEntryPrecision: latest === undefined ? null : entryPrecision(latest.occurred_precision),
    entries: chosen.map((entry) => ({
      headline: entry.headline,
      label: entryLabel(entry.label),
      occurredAt: entry.occurred_at.toISOString(),
      precision: entryPrecision(entry.occurred_precision),
      sources: sourcesByEntry.get(entry.id) ?? [],
    })),
  };
}
