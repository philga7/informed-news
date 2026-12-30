import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import type { Queryable } from './dashboardStore.js';
import type { PutResult } from './ingestStore.js';
import { HTTP_URL } from './jsonShapes.js';
import { removalNote } from './softRemove.js';
import {
  DashboardStoreError,
  asCalendarDate,
  asId,
  inTransaction,
  optionalText,
  pgErrorCode,
  requiredText,
  storeErrorFrom,
} from './storeSupport.js';
import { artifactType, type ArtifactType } from './vocabulary.js';
import { writerParams, type Writer } from './writer.js';

/**
 * Artifacts (NEWS-515): primary records, such as a filing or a ruling. One is stored
 * once, whatever stories use it, and is attached to entries and to stories by its id.
 *
 * - One artifact per link: a second id for a stored link is refused, naming the stored id.
 * - Only the writer that first posted an artifact can correct or remove it, and the
 *   change shows on every story that uses it.
 * - An artifact names no story, so nothing here tells a reader which others use it.
 */

export const ARTIFACT_LIMITS = { title: 300, issuer: 120, reference: 120, url: 1000 } as const;

export type ArtifactRecord = {
  id: string;
  type: ArtifactType;
  title: string;
  /** The body that issued the record, such as a court or an agency. */
  issuer: string;
  url: string;
  /** The record's own date, YYYY-MM-DD. */
  date: string | null;
  /** A docket, order or public law number. */
  reference: string | null;
};

export type ArtifactInput = Omit<ArtifactRecord, 'date' | 'reference'> & {
  date?: string | null;
  reference?: string | null;
};

/** What a story page shows for an artifact. A removed one keeps its place as its removal text. */
export type ShownArtifact = ArtifactRecord | { id: string; removed: { text: string } };

/** The link is already stored under another id, which the ingest result carries as `artifactId`. */
export class ArtifactLinkTakenError extends DashboardStoreError {
  constructor(readonly artifactId: string) {
    super(`this link is already stored as artifact ${artifactId}; use that id`, { reason: 'conflict' });
    this.name = 'ArtifactLinkTakenError';
  }
}

/** An attachment to an artifact its writer has removed. */
export class ArtifactRemovedError extends DashboardStoreError {
  constructor(readonly artifactId: string) {
    super(`artifactId ${artifactId} is removed`);
    this.name = 'ArtifactRemovedError';
  }
}

/** An entry whose sources hold the link of one of its own artifacts. */
export class ArtifactRepeatedSourceError extends DashboardStoreError {
  constructor(readonly artifactId: string) {
    super(`sources repeats the link of artifact ${artifactId}; leave it out of sources`);
    this.name = 'ArtifactRepeatedSourceError';
  }
}

const TRACKING_PARAM = /^(utm_[^=]*|gclid|fbclid|mc_cid|mc_eid)(=|$)/i;

/**
 * The form two links are compared by: no scheme, host in lower case, no trailing slash,
 * no tracking parameters, and no fragment unless the site routes on it (`#/` or `#!`).
 * Null when it cannot be read as a web link.
 */
export function artifactUrlKey(url: string): string | null {
  if (!HTTP_URL.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const query = parsed.search
    .slice(1)
    .split('&')
    .filter((part) => part !== '' && !TRACKING_PARAM.test(part))
    .join('&');
  const route = /^#[/!]/.test(parsed.hash) ? parsed.hash : '';
  return `${parsed.host}${parsed.pathname.replace(/\/+$/, '')}${query === '' ? '' : `?${query}`}${route}`;
}

function atMost(value: string, label: string, max: number): string {
  if (value.length > max) throw new DashboardStoreError(`${label} is longer than ${max} characters`);
  return value;
}

/** Check an artifact. Writes nothing. */
export function prepareArtifact(input: ArtifactInput): ArtifactRecord & { urlKey: string } {
  const url = atMost(requiredText(input.url, 'url'), 'url', ARTIFACT_LIMITS.url);
  const urlKey = artifactUrlKey(url);
  if (urlKey === null) throw new DashboardStoreError('url must be an http or https link');
  // Reading a link can lengthen it (an accented letter becomes six characters).
  atMost(urlKey, 'url', ARTIFACT_LIMITS.url * 2);
  const reference = optionalText(input.reference);
  const date = optionalText(input.date);
  return {
    id: asId(input.id, 'id'),
    type: artifactType(input.type),
    title: atMost(requiredText(input.title, 'title'), 'title', ARTIFACT_LIMITS.title),
    issuer: atMost(requiredText(input.issuer, 'issuer'), 'issuer', ARTIFACT_LIMITS.issuer),
    url,
    date: date === null ? null : asCalendarDate(date, 'date'),
    reference: reference === null ? null : atMost(reference, 'reference', ARTIFACT_LIMITS.reference),
    urlKey,
  };
}

const COLUMNS = 'a.id, a.type, a.title, a.issuer, a.url, a.dated_on::text AS dated_on, a.reference';

type ArtifactRow = {
  id: string;
  type: string;
  title: string;
  issuer: string;
  url: string;
  dated_on: string | null;
  reference: string | null;
};

function artifactRecord(row: ArtifactRow): ArtifactRecord {
  return {
    id: row.id,
    type: artifactType(row.type),
    title: row.title,
    issuer: row.issuer,
    url: row.url,
    date: row.dated_on,
    reference: row.reference,
  };
}

export async function readArtifact(db: Queryable, id: string): Promise<ArtifactRecord | null> {
  const row = (await db.query<ArtifactRow>(`SELECT ${COLUMNS} FROM artifacts a WHERE a.id = $1`, [id])).rows[0];
  return row ? artifactRecord(row) : null;
}

/** Another post holds the id or link: 23505, or 40P01 when two corrections swap links and wait on each other. */
const RACED = new Set(['23505', '40P01']);

type StoredArtifactRow = ArtifactRow & {
  written_by_agent_id: string | null;
  written_by_user_id: string | null;
  removed_at: Date | null;
};

async function writeArtifact(
  client: PoolClient,
  writer: Writer,
  { urlKey, ...record }: ArtifactRecord & { urlKey: string },
): Promise<PutResult> {
  const { id } = record;
  const by = writerParams(writer);
  const stored = (
    await client.query<StoredArtifactRow>(
      `SELECT ${COLUMNS}, a.written_by_agent_id, a.written_by_user_id, a.removed_at
       FROM artifacts a WHERE a.id = $1 FOR UPDATE`,
      [id],
    )
  ).rows[0];
  if (stored === undefined) {
    await client.query(
      `INSERT INTO artifacts
         (id, type, title, issuer, url, url_key, dated_on, reference, written_by_agent_id, written_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [id, record.type, record.title, record.issuer, record.url, urlKey, record.date, record.reference, ...by],
    );
    return { id, outcome: 'created' };
  }
  if (isDeepStrictEqual(artifactRecord(stored), record)) return { id, outcome: 'unchanged' };
  if (stored.written_by_agent_id !== by[0] || stored.written_by_user_id !== by[1]) {
    throw new DashboardStoreError(`artifact ${id} can only be corrected by the agent that first posted it`, {
      reason: 'conflict',
    });
  }
  if (stored.removed_at !== null) throw new DashboardStoreError(`artifact ${id} is removed`);
  await client.query(
    `UPDATE artifacts SET type = $2, title = $3, issuer = $4, url = $5, url_key = $6, dated_on = $7, reference = $8
     WHERE id = $1`,
    [id, record.type, record.title, record.issuer, record.url, urlKey, record.date, record.reference],
  );
  return { id, outcome: 'updated' };
}

/** Create an artifact, or correct one this writer posted. The same post again changes nothing. */
export async function putArtifact(pool: Pool, writer: Writer, input: ArtifactInput): Promise<PutResult> {
  const record = prepareArtifact(input);
  const attempt = () => inTransaction(pool, (client) => writeArtifact(client, writer, record));
  try {
    return await attempt();
  } catch (error) {
    if (!RACED.has(pgErrorCode(error) ?? '')) throw storeErrorFrom(error);
    const holder = await pool.query<{ id: string }>(
      'SELECT id FROM artifacts WHERE url_key = $1 AND removed_at IS NULL',
      [record.urlKey],
    );
    const taken = holder.rows[0]?.id;
    if (taken !== undefined && taken !== record.id) throw new ArtifactLinkTakenError(taken);
  }
  // The other post is done: compare with what it stored.
  try {
    return await attempt();
  } catch (error) {
    throw storeErrorFrom(error);
  }
}

/**
 * Refuses a new attachment to a removed artifact. A plain read after the insert: the
 * insert's foreign key holds FOR KEY SHARE on the artifact, which a removal waits for,
 * and a removal already under way made the insert wait for its commit.
 */
async function refuseRemovedArtifact(client: PoolClient, id: string): Promise<void> {
  const removed = await client.query('SELECT 1 FROM artifacts WHERE id = $1 AND removed_at IS NOT NULL', [id]);
  if (removed.rowCount !== 0) throw new ArtifactRemovedError(id);
}

/** Attach artifacts to an entry just written. A source with an artifact's link is refused: it would be listed twice. */
export async function attachEntryArtifacts(client: PoolClient, entryId: string, artifactIds: string[]): Promise<void> {
  if (artifactIds.length === 0) return;
  const keys = new Map<string, string>();
  for (const [position, artifactId] of artifactIds.entries()) {
    await client.query('INSERT INTO entry_artifacts (entry_id, artifact_id, position) VALUES ($1, $2, $3)', [
      entryId,
      artifactId,
      position,
    ]);
    await refuseRemovedArtifact(client, artifactId);
    const row = await client.query<{ url_key: string }>('SELECT url_key FROM artifacts WHERE id = $1', [artifactId]);
    for (const { url_key } of row.rows) keys.set(url_key, artifactId);
  }
  const sources = await client.query<{ url: string }>(
    'SELECT url FROM story_entry_sources WHERE entry_id = $1 AND url IS NOT NULL ORDER BY position',
    [entryId],
  );
  for (const { url } of sources.rows) {
    const repeated = keys.get(artifactUrlKey(url) ?? '');
    if (repeated !== undefined) {
      throw new ArtifactRepeatedSourceError(repeated);
    }
  }
}

/** Attach an artifact to a story. Returns the rows written: 0 when it was attached already. */
export async function attachStoryArtifact(
  client: PoolClient,
  storyId: string,
  artifactId: string,
  writer: Writer,
): Promise<number> {
  const written = await client.query(
    `INSERT INTO story_artifacts (story_id, artifact_id, written_by_agent_id, written_by_user_id)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [storyId, artifactId, ...writerParams(writer)],
  );
  if (written.rowCount === 0) return 0;
  await refuseRemovedArtifact(client, artifactId);
  return 1;
}

/** The ids attached to an entry, in the order they were sent. */
export async function entryArtifactIds(db: Queryable, entryId: string): Promise<string[]> {
  const result = await db.query<{ artifact_id: string }>(
    'SELECT artifact_id FROM entry_artifacts WHERE entry_id = $1 ORDER BY position',
    [entryId],
  );
  return result.rows.map((row) => row.artifact_id);
}

/** Whether an entry has an attached artifact that was not removed. */
export async function hasLiveArtifact(db: Queryable, entryId: string): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM entry_artifacts ea JOIN artifacts a ON a.id = ea.artifact_id
     WHERE ea.entry_id = $1 AND a.removed_at IS NULL LIMIT 1`,
    [entryId],
  );
  return result.rows.length > 0;
}

/** The ids attached to a story itself. Those on its entries are on the entries. */
export async function storyArtifactIds(db: Queryable, storyId: string): Promise<string[]> {
  const result = await db.query<{ artifact_id: string }>(
    'SELECT artifact_id FROM story_artifacts WHERE story_id = $1 ORDER BY artifact_id',
    [storyId],
  );
  return result.rows.map((row) => row.artifact_id);
}

type ShownRow = ArtifactRow & { removed_at: Date | null; removed_reason: string | null };

function shownArtifact(row: ShownRow): ShownArtifact {
  const removed = removalNote(row.removed_at, row.removed_reason);
  return removed === undefined ? artifactRecord(row) : { id: row.id, removed };
}

/** Each entry's artifacts, in the order they were sent. An entry with none has no key. */
export async function listEntryArtifacts(
  db: Pick<Pool, 'query'>,
  entryIds: string[],
): Promise<Map<string, ShownArtifact[]>> {
  const result = await db.query<ShownRow & { entry_id: string }>(
    `SELECT ea.entry_id, ${COLUMNS}, a.removed_at, a.removed_reason
     FROM entry_artifacts ea JOIN artifacts a ON a.id = ea.artifact_id
     WHERE ea.entry_id = ANY($1::text[]) ORDER BY ea.entry_id, ea.position`,
    [entryIds],
  );
  const byEntry = new Map<string, ShownArtifact[]>();
  for (const row of result.rows) {
    const list = byEntry.get(row.entry_id) ?? [];
    list.push(shownArtifact(row));
    byEntry.set(row.entry_id, list);
  }
  return byEntry;
}

/**
 * A story's artifacts for its rail: those attached to the story and those on its shown
 * entries, each once, newest record first and undated ones last. An entry counts as for
 * the rail's sources: dated at or before `now`, and not removed unless the viewer is admin.
 * A hub does not list its branches' artifacts. The caller has checked the story itself.
 */
export async function listStoryArtifacts(
  pool: Pool,
  storyId: string,
  admin: boolean,
  now: Date,
): Promise<ShownArtifact[]> {
  const result = await pool.query<ShownRow>(
    `SELECT ${COLUMNS}, a.removed_at, a.removed_reason
     FROM artifacts a
     WHERE a.id IN (
       SELECT artifact_id FROM story_artifacts WHERE story_id = $1
       UNION
       SELECT ea.artifact_id FROM entry_artifacts ea JOIN story_entries e ON e.id = ea.entry_id
       WHERE e.story_id = $1 AND ($2::boolean OR e.removed_at IS NULL) AND e.occurred_at <= $3
     )
     ORDER BY a.dated_on DESC NULLS LAST, a.id COLLATE "C"`,
    [storyId, admin, now.toISOString()],
  );
  return result.rows.map(shownArtifact);
}
