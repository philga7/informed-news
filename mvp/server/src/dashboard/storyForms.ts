import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { IngestInputError, parseItem } from '../ingest/parse.js';
import {
  ArtifactRemovedError,
  ArtifactRepeatedSourceError,
  entryArtifactIds,
} from '../store/postgres/artifactStore.js';
import { readStoryEntry, type StoryEntryRecord, type StoryRecord } from '../store/postgres/dashboardStore.js';
import { RemoveForbiddenError } from '../store/postgres/softRemove.js';
import { listEntryTags, TAG_SLUG_MAX } from '../store/postgres/storyDetailStore.js';
import { DashboardStoreError, pgErrorCode, storeErrorFrom } from '../store/postgres/storeSupport.js';

/**
 * What the site's story and entry forms send, checked and stored. A reader's private stories
 * (privateStoryRoutes.ts) and the admin's shared stories (adminStoryEditRoutes.ts, NEWS-522) use it.
 */

const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;

const STATUS_BY_REASON = { invalid: 422, missing: 422, conflict: 409 } as const;

export class HttpRefusal extends Error {
  constructor(
    readonly status: number,
    readonly body: { ok: false; error: string; artifactId?: string },
  ) {
    super(body.error);
  }
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function body(req: Request): Record<string, unknown> {
  const raw: unknown = req.body;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpRefusal(422, { ok: false, error: 'the body must be an object' });
  }
  return raw as Record<string, unknown>;
}

export function only(fields: Record<string, unknown>, allowed: readonly string[]): void {
  const extra = Object.keys(fields).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw new HttpRefusal(422, { ok: false, error: `unknown field ${extra}` });
}

export function textField(fields: Record<string, unknown>, key: string): string {
  const value = fields[key];
  if (typeof value !== 'string') throw new HttpRefusal(422, { ok: false, error: `${key} must be text` });
  return value;
}

/** Text, trimmed; empty is null. */
export function optionalTextField(fields: Record<string, unknown>, key: string): string | null {
  const value = fields[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new HttpRefusal(422, { ok: false, error: `${key} must be text` });
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Limits on what the site's forms send for a story (NEWS-343). */
export const STORY_LIMITS = { title: 300, nowSummary: 2000, categories: 50 } as const;

export function storyFields(fields: Record<string, unknown>): {
  title: string;
  status: StoryRecord['status'];
  nowSummary: string | null;
  categoryIds: string[];
} {
  const title = textField(fields, 'title');
  if (title.trim().length > STORY_LIMITS.title) {
    throw new HttpRefusal(422, { ok: false, error: `title is longer than ${STORY_LIMITS.title} characters` });
  }
  const nowSummary = optionalTextField(fields, 'nowSummary');
  if (nowSummary !== null && nowSummary.length > STORY_LIMITS.nowSummary) {
    throw new HttpRefusal(422, { ok: false, error: `nowSummary is longer than ${STORY_LIMITS.nowSummary} characters` });
  }
  const categoryIds = textList(fields, 'categoryIds');
  if (categoryIds.length > STORY_LIMITS.categories) {
    throw new HttpRefusal(422, { ok: false, error: `categoryIds holds more than ${STORY_LIMITS.categories} items` });
  }
  return { title, status: textField(fields, 'status') as StoryRecord['status'], nowSummary, categoryIds };
}

export function textList(fields: Record<string, unknown>, key: string): string[] {
  const value = fields[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new HttpRefusal(422, { ok: false, error: `${key} must be a list of text` });
  }
  return value as string[];
}

export const STORY_BODY = ['title', 'status', 'nowSummary', 'categoryIds'] as const;
const ENTRY_BODY = [
  'occurredAt', 'precision', 'headline', 'label', 'body', 'changes', 'tags', 'sources', 'corrects', 'artifactIds',
] as const;

/** The store's artifact refusals in the form's words (NEWS-517); anything else is unchanged. */
function inFormWords(error: unknown): unknown {
  if (error instanceof ArtifactRepeatedSourceError) {
    return new HttpRefusal(422, {
      ok: false,
      error: "A source has the same link as one of this entry's artifacts. Leave one of them out.",
    });
  }
  if (error instanceof ArtifactRemovedError) {
    // No title: the timeline hides a removed record's. The form names it from its own list.
    return new HttpRefusal(422, {
      ok: false,
      error: 'An artifact of this entry has been removed. Remove it from this correction and save again.',
      artifactId: error.artifactId,
    });
  }
  return error;
}

/**
 * A reader attaches no records of their own: only those already on the entry being corrected,
 * of this story. So an id cannot be used to read another story's record or its title.
 */
async function refuseOtherArtifacts(
  pool: Pool,
  storyId: string,
  corrects: string | null,
  artifactIds: string[],
): Promise<void> {
  if (artifactIds.length === 0) return;
  const old = corrects === null ? null : await readStoryEntry(pool, corrects);
  const own = new Set(old?.storyId === storyId ? await entryArtifactIds(pool, old.id) : []);
  if (artifactIds.some((id) => !own.has(id))) {
    throw new HttpRefusal(422, { ok: false, error: 'only the artifacts of the entry you are correcting can be kept' });
  }
}

/** A tag typed as a name ("Court ruling") becomes { slug: "court-ruling", name }. */
export function tagFromName(name: string): { slug: string; name: string } | null {
  const trimmed = name.trim();
  const slug = trimmed
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return trimmed === '' || slug === '' ? null : { slug, name: trimmed };
}

/** A typed source link: http or https only. An empty label becomes the link's host. */
export function sourceFromForm(value: unknown, index: number): { url: string; label: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpRefusal(422, { ok: false, error: `sources[${index}] must be an object` });
  }
  const { url, label, ...rest } = value as Record<string, unknown>;
  const extra = Object.keys(rest)[0];
  if (extra !== undefined) throw new HttpRefusal(422, { ok: false, error: `unknown field sources[${index}].${extra}` });
  let parsed: URL;
  try {
    parsed = new URL(text(url).trim());
  } catch {
    throw new HttpRefusal(422, { ok: false, error: `sources[${index}] needs an http or https link` });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpRefusal(422, { ok: false, error: `sources[${index}] needs an http or https link` });
  }
  const typed = text(label).trim();
  return { url: parsed.href, label: typed === '' ? parsed.hostname.replace(/^www\./, '') : typed };
}

export async function categoriesOf(pool: Pool, storyId: string): Promise<string[]> {
  const result = await pool.query<{ category_id: string }>(
    'SELECT category_id FROM story_categories WHERE story_id = $1 ORDER BY category_id',
    [storyId],
  );
  return result.rows.map((row) => row.category_id);
}

export async function refuseUnknownCategories(pool: Pool, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const found = await pool.query<{ id: string }>('SELECT id FROM categories WHERE id = ANY($1::text[])', [ids]);
  const known = new Set(found.rows.map((row) => row.id));
  const missing = ids.find((id) => !known.has(id));
  if (missing !== undefined) throw new HttpRefusal(422, { ok: false, error: `category ${missing} does not exist` });
}

/** The entry a correction names, when it is on this story; putEntry refuses any other. */
async function ownEntry(pool: Pool, storyId: string, id: string): Promise<StoryEntryRecord | null> {
  try {
    const entry = await readStoryEntry(pool, id);
    return entry?.storyId === storyId ? entry : null;
  } catch (error: unknown) {
    throw storeErrorFrom(error);
  }
}

type FormSource = { url?: string; label: string; sourceId?: string };

/**
 * What a correction keeps of the entry it corrects where the form can't show it (NEWS-522: an
 * agent's entry holds more than the form does): a tag's own slug, a source's row on the story,
 * and, when the time is the same, the end of a range. A source with no link is kept only this way.
 */
function keepFromOld(
  old: StoryEntryRecord | null,
  oldTags: { slug: string; name: string }[],
  sourcesRaw: unknown[],
  tagNames: string[],
): { sources: FormSource[]; tags: { slug: string; name: string }[] } {
  const sources = sourcesRaw.map((value, index): FormSource => {
    const row = value as { url?: unknown; label?: unknown } | null;
    if (old !== null && text(row?.url).trim() === '') {
      const same = old.sources.find((source) => source.url === null && source.label === text(row?.label).trim());
      if (same?.sourceId) return { label: same.label, sourceId: same.sourceId };
    }
    const typed = sourceFromForm(value, index);
    const same = old?.sources.find((source) => source.sourceId !== null && source.url !== null && sameLink(source.url, typed.url));
    return same?.sourceId ? { ...typed, sourceId: same.sourceId } : typed;
  });
  const tags = tagNames
    .map((name) => oldTags.find((tag) => tag.name === name.trim()) ?? tagFromName(name))
    .filter((tag): tag is { slug: string; name: string } => tag !== null)
    .map(({ slug, name }) => ({ slug, name }));
  return { sources, tags };
}

/** The form shows a time to the minute, so a correction that leaves it alone sends it without seconds. */
function sameTime(old: StoryEntryRecord, fields: Record<string, unknown>): boolean {
  if (old.occurredUntil === null || fields.precision !== old.precision) return false;
  const length = old.precision === 'day' ? 10 : 16;
  return text(fields.occurredAt).slice(0, length) === old.occurredAt.slice(0, length);
}

function untilOf(old: StoryEntryRecord): string | null {
  return old.precision === 'day' ? (old.occurredUntil?.slice(0, 10) ?? null) : old.occurredUntil;
}

function sameLink(stored: string, typed: string): boolean {
  return URL.canParse(stored) && new URL(stored).href === typed;
}

/** Stores an entry, or a correction with `corrects`, as the form sent it. Answers its new id. */
export async function addFormEntry(
  pool: Pool,
  userId: string,
  storyId: string,
  fields: Record<string, unknown>,
): Promise<string> {
  only(fields, ENTRY_BODY);
  const sourcesRaw = fields.sources;
  if (sourcesRaw !== undefined && sourcesRaw !== null && !Array.isArray(sourcesRaw)) {
    throw new HttpRefusal(422, { ok: false, error: 'sources must be a list' });
  }
  const corrects = optionalTextField(fields, 'corrects');
  const old = corrects === null ? null : await ownEntry(pool, storyId, corrects);
  const { sources, tags } = keepFromOld(
    old,
    old === null ? [] : await listEntryTags(pool, old.id),
    (sourcesRaw as unknown[] | null | undefined) ?? [],
    textList(fields, 'tags'),
  );
  const seen = new Set<string>();
  const uniqueTags = tags.filter((tag) => (seen.has(tag.slug) ? false : (seen.add(tag.slug), true)));
  // Said in the form's words: a reader types a tag, not a slug (NEWS-500).
  if (uniqueTags.some((tag) => tag.slug.length > TAG_SLUG_MAX)) {
    throw new HttpRefusal(422, { ok: false, error: `a tag is longer than ${TAG_SLUG_MAX} characters` });
  }
  const artifactIds = textList(fields, 'artifactIds');
  const id = randomUUID();
  const item = parseItem({
    kind: 'entry',
    id,
    storyId,
    occurredAt: fields.occurredAt,
    ...(old !== null && sameTime(old, fields) ? { occurredUntil: untilOf(old) } : {}),
    precision: fields.precision,
    headline: fields.headline,
    label: fields.label,
    body: optionalTextField(fields, 'body'),
    changes: textList(fields, 'changes').filter((change) => change.trim() !== ''),
    tags: uniqueTags,
    sources,
    corrects,
    artifactIds,
  });
  try {
    await refuseOtherArtifacts(pool, storyId, corrects, artifactIds);
    await item.put(pool, { userId });
  } catch (error: unknown) {
    throw inFormWords(storeErrorFrom(error));
  }
  return id;
}

/** A refusal or a store error as the form's answer; anything else is a 503 and one log line. */
export function sendFormError(res: Response, what: string, error: unknown): void {
  if (res.headersSent) return;
  if (error instanceof HttpRefusal) {
    res.status(error.status).json(error.body);
    return;
  }
  if (error instanceof IngestInputError) {
    res.status(422).json({ ok: false, error: error.message });
    return;
  }
  if (error instanceof RemoveForbiddenError) {
    res.status(403).json({ ok: false, error: error.message });
    return;
  }
  if (error instanceof DashboardStoreError) {
    res.status(STATUS_BY_REASON[error.reason]).json({ ok: false, error: error.message });
    return;
  }
  const name = error instanceof Error ? error.name : typeof error;
  console.error(`${what} failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
  res.status(503).json(UNAVAILABLE);
}
