import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { IngestInputError, parseItem } from '../ingest/parse.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import {
  ArtifactRemovedError,
  ArtifactRepeatedSourceError,
  entryArtifactIds,
} from '../store/postgres/artifactStore.js';
import { isStoryRemoved, readStory, readStoryEntry, type StoryRecord } from '../store/postgres/dashboardStore.js';
import { putStory } from '../store/postgres/ingestStore.js';
import { RemoveForbiddenError, softRemove } from '../store/postgres/softRemove.js';
import { TAG_SLUG_MAX } from '../store/postgres/storyDetailStore.js';
import { DashboardStoreError, pgErrorCode, storeErrorFrom } from '../store/postgres/storeSupport.js';
import type { Writer } from '../store/postgres/writer.js';

/**
 * Writing a private story in the site (NEWS-343). Mounted on /api after the session guard.
 *
 * - POST /api/my-stories creates a private hub: { title, status, nowSummary?, categoryIds? }.
 * - GET /api/my-stories/:id reads its details for the writing screen.
 * - PUT /api/my-stories/:id edits title, status, summary and categories (the whole list).
 * - POST /api/my-stories/:id/entries adds an entry, or a correction with `corrects`.
 *   A correction's `artifactIds` names the old entry's artifacts that it keeps (NEWS-517);
 *   no other artifact can be attached here.
 * - POST /api/my-stories/:id/entries/:entryId/remove and POST /api/my-stories/:id/remove
 *   soft-remove with { reason } (NEWS-265 rules).
 *
 * The site makes every id. The signed-in user is the writer, the creator and the owner.
 * Only the story's owner, who created it in the site, may use these routes. A session
 * with no account, or any session not made by an email sign-in (the password-only
 * sign-in, and sessions from before NEWS-343), is 403. The admin is 403 for another
 * user's story (they see it on the normal pages). Any other user gets 404, as does a
 * shared story (only the admin edits shared stories, and not here). Entries are never
 * edited. A removed story refuses every write with 422.
 */

const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NEEDS_EMAIL_SIGN_IN = { ok: false, error: 'writing a private story needs an email sign-in' } as const;
const NOT_FOUND = { ok: false, error: 'Story not found' } as const;
const ENTRY_NOT_FOUND = { ok: false, error: 'Entry not found' } as const;
const NOT_OWNER = { ok: false, error: 'only the owner can change a private story' } as const;
const NOT_CREATOR = { ok: false, error: 'an agent wrote this story; it cannot be changed here' } as const;

const STATUS_BY_REASON = { invalid: 422, missing: 422, conflict: 409 } as const;

type CheckedUser = { user: { email: string } | null } | undefined;

type Author = { userId: string; admin: boolean };

/** NEWS-404: closing is for a story's agent or the operator (`npm run checks -- close`). */
const NOT_CLOSABLE = { ok: false as const, error: 'a story is closed by its agent or the operator, not from the site' };

class HttpRefusal extends Error {
  constructor(
    readonly status: number,
    readonly body: { ok: false; error: string; artifactId?: string },
  ) {
    super(body.error);
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The signed-in account that may write, or a 403 refusal. */
function writerOf(req: Request, res: Response, operatorEmail: string | undefined): Author {
  const userId = text(req.session?.userId).trim();
  if (userId === '' || req.session?.emailSignIn !== true) throw new HttpRefusal(403, NEEDS_EMAIL_SIGN_IN);
  const checked = res.locals.checkedUser as CheckedUser;
  const email = text(checked?.user?.email).trim().toLowerCase();
  const operator = operatorEmail?.trim().toLowerCase() ?? '';
  return { userId, admin: email !== '' && operator !== '' && email === operator };
}

async function creatorUserId(pool: Pool, id: string): Promise<string | null> {
  const result = await pool.query<{ created_by_user_id: string | null }>(
    'SELECT created_by_user_id FROM stories WHERE id = $1',
    [id],
  );
  return result.rows[0]?.created_by_user_id ?? null;
}

/**
 * The story this writer may change. 404 when it is missing, shared, or another user's
 * (the admin gets 403 there instead, since they can see it). 403 when an agent created it.
 * A removed story is 422 for a write and 404 for the read.
 */
async function ownStory(pool: Pool, id: string, writer: Author, forWrite: boolean): Promise<StoryRecord> {
  const story = await readStory(pool, id);
  if (story === null || story.ownerUserId === null) throw new HttpRefusal(404, NOT_FOUND);
  if (story.ownerUserId !== writer.userId) {
    if (writer.admin) throw new HttpRefusal(403, NOT_OWNER);
    throw new HttpRefusal(404, NOT_FOUND);
  }
  if ((await creatorUserId(pool, id)) !== writer.userId) throw new HttpRefusal(403, NOT_CREATOR);
  if (await isStoryRemoved(pool, id)) {
    if (forWrite) throw new HttpRefusal(422, { ok: false, error: `story ${id} is removed` });
    throw new HttpRefusal(404, NOT_FOUND);
  }
  return story;
}

function body(req: Request): Record<string, unknown> {
  const raw: unknown = req.body;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpRefusal(422, { ok: false, error: 'the body must be an object' });
  }
  return raw as Record<string, unknown>;
}

function only(fields: Record<string, unknown>, allowed: readonly string[]): void {
  const extra = Object.keys(fields).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw new HttpRefusal(422, { ok: false, error: `unknown field ${extra}` });
}

function textField(fields: Record<string, unknown>, key: string): string {
  const value = fields[key];
  if (typeof value !== 'string') throw new HttpRefusal(422, { ok: false, error: `${key} must be text` });
  return value;
}

/** Text, trimmed; empty is null. */
function optionalTextField(fields: Record<string, unknown>, key: string): string | null {
  const value = fields[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new HttpRefusal(422, { ok: false, error: `${key} must be text` });
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Limits on what the site's forms send for a story (NEWS-343). */
export const STORY_LIMITS = { title: 300, nowSummary: 2000, categories: 50 } as const;

function storyFields(fields: Record<string, unknown>): {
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

function textList(fields: Record<string, unknown>, key: string): string[] {
  const value = fields[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new HttpRefusal(422, { ok: false, error: `${key} must be a list of text` });
  }
  return value as string[];
}

const STORY_BODY = ['title', 'status', 'nowSummary', 'categoryIds'] as const;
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

async function categoriesOf(pool: Pool, storyId: string): Promise<string[]> {
  const result = await pool.query<{ category_id: string }>(
    'SELECT category_id FROM story_categories WHERE story_id = $1 ORDER BY category_id',
    [storyId],
  );
  return result.rows.map((row) => row.category_id);
}

async function refuseUnknownCategories(pool: Pool, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const found = await pool.query<{ id: string }>('SELECT id FROM categories WHERE id = ANY($1::text[])', [ids]);
  const known = new Set(found.rows.map((row) => row.id));
  const missing = ids.find((id) => !known.has(id));
  if (missing !== undefined) throw new HttpRefusal(422, { ok: false, error: `category ${missing} does not exist` });
}

/**
 * True when this session may write this story here: an email sign-in by its owner, who
 * created it in the site, and it is not removed. The story page shows "Write" then.
 */
export async function mayWriteStory(pool: Pool, storyId: string, req: Request): Promise<boolean> {
  const userId = text(req.session?.userId).trim();
  if (userId === '' || req.session?.emailSignIn !== true) return false;
  const result = await pool.query<{ ok: boolean }>(
    `SELECT (owner_user_id = $2 AND created_by_user_id = $2 AND removed_at IS NULL) AS ok
       FROM stories WHERE id = $1`,
    [storyId, userId],
  );
  return result.rows[0]?.ok === true;
}

export function createPrivateStoryRouter(deps: { ingest?: IngestConfig; operatorEmail?: string }): Router {
  const router = Router();

  /** Run one handler with the pool ready, turning refusals and store errors into answers. */
  function handle(
    what: string,
    run: (pool: Pool, writer: Author, req: Request, res: Response) => Promise<void>,
  ) {
    return (req: Request, res: Response): void => {
      void (async () => {
        try {
          const writer = writerOf(req, res, deps.operatorEmail);
          const config = deps.ingest;
          if (!config?.pool) {
            res.status(503).json(UNAVAILABLE);
            return;
          }
          await config.ready();
          await run(config.pool, writer, req, res);
        } catch (error: unknown) {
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
          console.error(`Private story ${what} failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
          res.status(503).json(UNAVAILABLE);
        }
      })();
    };
  }

  const idParam = (req: Request, key = 'id'): string => text(req.params[key]);

  router.post(
    '/my-stories',
    handle('create', async (pool, writer, req, res) => {
      const fields = body(req);
      only(fields, STORY_BODY);
      const { title, status, nowSummary, categoryIds } = storyFields(fields);
      if (status === 'closed') throw new HttpRefusal(422, NOT_CLOSABLE);
      await refuseUnknownCategories(pool, categoryIds);
      const id = randomUUID();
      const by: Writer = { userId: writer.userId };
      await putStory(pool, by, {
        id,
        role: 'hub',
        hubId: null,
        title,
        status,
        nowSummary,
        nowUpdatedAt: nowSummary === null ? null : new Date().toISOString(),
        ownerUserId: writer.userId,
        categoryIds,
      });
      res.status(201).json({ ok: true, id });
    }),
  );

  router.get(
    '/my-stories/:id',
    handle('read', async (pool, writer, req, res) => {
      const story = await ownStory(pool, idParam(req), writer, false);
      res.json({
        ok: true,
        story: {
          id: story.id,
          title: story.title,
          status: story.status,
          nowSummary: story.nowSummary,
          nowUpdatedAt: story.nowUpdatedAt,
          categoryIds: await categoriesOf(pool, story.id),
        },
      });
    }),
  );

  router.put(
    '/my-stories/:id',
    handle('edit', async (pool, writer, req, res) => {
      const story = await ownStory(pool, idParam(req), writer, true);
      const fields = body(req);
      only(fields, STORY_BODY);
      const { title, status, nowSummary, categoryIds } = storyFields(fields);
      // A reader can't close a story (NEWS-404); a story the operator closed keeps its status here.
      if (status === 'closed' && story.status !== 'closed') throw new HttpRefusal(422, NOT_CLOSABLE);
      await refuseUnknownCategories(pool, categoryIds);
      const result = await putStory(pool, { userId: writer.userId }, {
        ...story,
        title,
        status,
        nowSummary,
        nowUpdatedAt:
          nowSummary === story.nowSummary ? story.nowUpdatedAt : nowSummary === null ? null : new Date().toISOString(),
        categoryIds,
        replaceCategories: true,
        refuseRemoved: true,
      });
      res.json({ ok: true, id: story.id, outcome: result.outcome });
    }),
  );

  router.post(
    '/my-stories/:id/entries',
    handle('entry', async (pool, writer, req, res) => {
      const story = await ownStory(pool, idParam(req), writer, true);
      const fields = body(req);
      only(fields, ENTRY_BODY);
      const sourcesRaw = fields.sources;
      if (sourcesRaw !== undefined && sourcesRaw !== null && !Array.isArray(sourcesRaw)) {
        throw new HttpRefusal(422, { ok: false, error: 'sources must be a list' });
      }
      const sources = ((sourcesRaw as unknown[] | null | undefined) ?? []).map(sourceFromForm);
      const tags = textList(fields, 'tags')
        .map(tagFromName)
        .filter((tag): tag is { slug: string; name: string } => tag !== null);
      const seen = new Set<string>();
      const uniqueTags = tags.filter((tag) => (seen.has(tag.slug) ? false : (seen.add(tag.slug), true)));
      // Said in the form's words: a reader types a tag, not a slug (NEWS-500).
      if (uniqueTags.some((tag) => tag.slug.length > TAG_SLUG_MAX)) {
        throw new HttpRefusal(422, { ok: false, error: `a tag is longer than ${TAG_SLUG_MAX} characters` });
      }
      const corrects = optionalTextField(fields, 'corrects');
      const artifactIds = textList(fields, 'artifactIds');
      const id = randomUUID();
      const item = parseItem({
        kind: 'entry',
        id,
        storyId: story.id,
        occurredAt: fields.occurredAt,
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
        await refuseOtherArtifacts(pool, story.id, corrects, artifactIds);
        await item.put(pool, { userId: writer.userId });
      } catch (error: unknown) {
        throw inFormWords(storeErrorFrom(error));
      }
      res.status(201).json({ ok: true, id });
    }),
  );

  router.post(
    '/my-stories/:id/entries/:entryId/remove',
    handle('entry remove', async (pool, writer, req, res) => {
      const story = await ownStory(pool, idParam(req), writer, true);
      const entryId = idParam(req, 'entryId');
      const entry = await readStoryEntry(pool, entryId);
      if (entry === null || entry.storyId !== story.id) throw new HttpRefusal(404, ENTRY_NOT_FOUND);
      const fields = body(req);
      only(fields, ['reason']);
      const result = await softRemove(pool, { userId: writer.userId }, 'entry', entryId, text(fields.reason));
      res.json({ ok: true, id: entryId, outcome: result.outcome });
    }),
  );

  router.post(
    '/my-stories/:id/remove',
    handle('remove', async (pool, writer, req, res) => {
      const story = await ownStory(pool, idParam(req), writer, true);
      const fields = body(req);
      only(fields, ['reason']);
      const result = await softRemove(pool, { userId: writer.userId }, 'story', story.id, text(fields.reason));
      res.json({ ok: true, id: story.id, outcome: result.outcome });
    }),
  );

  return router;
}
