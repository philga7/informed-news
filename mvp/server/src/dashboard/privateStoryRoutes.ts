import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import type { IngestConfig } from '../ingest/openIngest.js';
import { isStoryRemoved, readStory, readStoryEntry, type StoryRecord } from '../store/postgres/dashboardStore.js';
import { putStory } from '../store/postgres/ingestStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import type { Writer } from '../store/postgres/writer.js';
import {
  addFormEntry,
  body,
  categoriesOf,
  HttpRefusal,
  only,
  refuseUnknownCategories,
  sendFormError,
  STORY_BODY,
  storyFields,
  text,
} from './storyForms.js';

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
 * shared story (the admin edits those in adminStoryEditRoutes.ts). Entries are never
 * edited. A removed story refuses every write with 422.
 */

const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NEEDS_EMAIL_SIGN_IN = { ok: false, error: 'writing a private story needs an email sign-in' } as const;
const NOT_FOUND = { ok: false, error: 'Story not found' } as const;
const ENTRY_NOT_FOUND = { ok: false, error: 'Entry not found' } as const;
const NOT_OWNER = { ok: false, error: 'only the owner can change a private story' } as const;
const NOT_CREATOR = { ok: false, error: 'an agent wrote this story; it cannot be changed here' } as const;

type CheckedUser = { user: { email: string } | null } | undefined;

type Author = { userId: string; admin: boolean };

/** NEWS-404: closing is for a story's agent or the operator (`npm run checks -- close`). */
const NOT_CLOSABLE = { ok: false as const, error: 'a story is closed by its agent or the operator, not from the site' };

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
          sendFormError(res, `Private story ${what}`, error);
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
      const id = await addFormEntry(pool, writer.userId, story.id, fields);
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
