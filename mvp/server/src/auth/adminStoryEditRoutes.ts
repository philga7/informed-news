import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { viewerFrom } from '../dashboard/dashboardRoutes.js';
import {
  addFormEntry,
  body,
  HttpRefusal,
  only,
  optionalTextField,
  refuseUnknownCategories,
  sendFormError,
  STORY_LIMITS,
  text,
  textField,
  textList,
} from '../dashboard/storyForms.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { operatorRemoveEntry } from '../store/postgres/softRemove.js';
import {
  createDraft,
  editRefusal,
  editStory,
  publishDraft,
  readEditableStory,
  type OpenStatus,
  type Refusal,
  type StoryEdit,
} from '../store/postgres/storyEdit.js';
import { storyStatus } from '../store/postgres/vocabulary.js';

/**
 * The admin creates and edits stories on the site (NEWS-522;
 * docs/decisions/2026-12-31-create-and-edit-stories.md). Mounted on /api beside the
 * admin stories routes, with the same gate: 404 to anyone but the admin, 403 to a
 * session made with the MVP password alone.
 *
 *   POST   /api/admin/stories                 a new draft: { title, status, nowSummary?, categoryIds?,
 *                                             cadence?, watchInstructions?, hubId?, suggestionId? }
 *                                             (suggestionId: the reader's suggestion it answers)
 *   GET    /api/admin/stories/:id             what the Edit page shows
 *   PATCH  /api/admin/stories/:id             the fields that change, of those but hubId
 *   POST   /api/admin/stories/:id/publish     {}  everyone sees the draft, and its checks start
 *   POST   /api/admin/stories/:id/entries     an entry, or a correction, as on a private story
 *   POST   /api/admin/stories/:id/entries/:entryId/remove   { reason }
 *
 * Only shared stories and drafts. Entries are corrected or removed, never rewritten, and
 * panels are left to the checks. A refused form is 422, a story in the wrong state 409.
 */

const NOT_FOUND = { ok: false, error: 'not found' } as const;
const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NO_STORY = { ok: false, error: 'no story with that id' } as const;
const NO_ENTRY = { ok: false, error: 'no entry with that id in this story' } as const;
const NEEDS_EMAIL_SIGN_IN = { ok: false, error: 'sign in with your email to change stories' } as const;

export const EDIT_LIMITS = { ...STORY_LIMITS, cadence: 200, watchInstructions: 2000 } as const;

const EDIT_BODY = ['title', 'status', 'nowSummary', 'categoryIds', 'cadence', 'watchInstructions'] as const;

function refuse(error: string): never {
  throw new HttpRefusal(422, { ok: false, error });
}

function refused(refusal: Refusal): never {
  if (refusal.result === 'missing') throw new HttpRefusal(404, NO_STORY);
  throw new HttpRefusal(409, { ok: false, error: refusal.error });
}

function limited(value: string | null, key: 'nowSummary' | 'cadence' | 'watchInstructions'): string | null {
  if (value !== null && value.length > EDIT_LIMITS[key]) refuse(`${key} is longer than ${EDIT_LIMITS[key]} characters`);
  return value;
}

/** The fields the body holds, checked. One left out stays out, so it is not changed. */
async function editFields(pool: Pool, fields: Record<string, unknown>): Promise<StoryEdit> {
  const edit: StoryEdit = {};
  if (fields.title !== undefined) {
    const title = textField(fields, 'title').trim().replace(/\s+/g, ' ');
    if (title === '') refuse('title is required');
    if (title.length > EDIT_LIMITS.title) refuse(`title is longer than ${EDIT_LIMITS.title} characters`);
    edit.title = title;
  }
  if (fields.status !== undefined) {
    const status = storyStatus(textField(fields, 'status'));
    if (status === 'closed') refuse('close a story with Close on the Stories page');
    edit.status = status as OpenStatus;
  }
  if (fields.nowSummary !== undefined) edit.nowSummary = limited(optionalTextField(fields, 'nowSummary'), 'nowSummary');
  if (fields.cadence !== undefined) edit.cadence = limited(optionalTextField(fields, 'cadence'), 'cadence');
  if (fields.watchInstructions !== undefined) {
    edit.watchInstructions = limited(optionalTextField(fields, 'watchInstructions'), 'watchInstructions');
  }
  if (fields.categoryIds !== undefined) {
    const ids = [...new Set(textList(fields, 'categoryIds'))];
    if (ids.length > EDIT_LIMITS.categories) refuse(`categoryIds holds more than ${EDIT_LIMITS.categories} items`);
    await refuseUnknownCategories(pool, ids);
    edit.categoryIds = ids;
  }
  return edit;
}

export function createAdminStoryEditRouter(deps: {
  ingest?: IngestConfig;
  operatorEmail?: string;
  /** Called after a change is written, before the answer, as in adminStoriesRoutes. */
  onChange?: () => void;
}): Router {
  const router = Router();
  const changed = (): void => deps.onChange?.();

  function handle(
    what: string,
    run: (pool: Pool, adminUserId: string, req: Request, res: Response) => Promise<void>,
    options: { read?: true } = {},
  ) {
    return (req: Request, res: Response): void => {
      void (async () => {
        try {
          res.set('Cache-Control', 'private, no-store');
          if (!viewerFrom(req, res, deps.operatorEmail).admin) throw new HttpRefusal(404, NOT_FOUND);
          const adminUserId = text(req.session?.userId).trim();
          if (options.read !== true && (req.session?.emailSignIn !== true || adminUserId === '')) {
            throw new HttpRefusal(403, NEEDS_EMAIL_SIGN_IN);
          }
          const config = deps.ingest;
          if (!config?.pool) {
            res.status(503).json(UNAVAILABLE);
            return;
          }
          await config.ready();
          await run(config.pool, adminUserId, req, res);
        } catch (error: unknown) {
          sendFormError(res, `Admin story ${what}`, error);
        }
      })();
    };
  }

  const param = (req: Request, key: 'id' | 'entryId'): string => text(req.params[key]);

  async function answerStory(res: Response, pool: Pool, id: string, extra: object = {}): Promise<void> {
    const read = await readEditableStory(pool, id);
    if (read.result !== 'found') refused(read);
    res.json({ ok: true, ...extra, story: read.story });
  }

  router.post(
    '/admin/stories',
    handle('create', async (pool, adminUserId, req, res) => {
      const fields = body(req);
      only(fields, [...EDIT_BODY, 'hubId', 'suggestionId']);
      const edit = await editFields(pool, fields);
      if (edit.title === undefined) refuse('title is required');
      if (edit.status === undefined) refuse('status is required');
      const outcome = await createDraft(pool, adminUserId, {
        title: edit.title,
        status: edit.status,
        nowSummary: edit.nowSummary ?? null,
        categoryIds: edit.categoryIds ?? [],
        cadence: edit.cadence ?? null,
        watchInstructions: edit.watchInstructions ?? null,
        hubId: optionalTextField(fields, 'hubId'),
        suggestionId: optionalTextField(fields, 'suggestionId'),
      });
      if (outcome.result === 'refused') refused(outcome);
      res.status(201).json({ ok: true, id: outcome.id });
    }),
  );

  router.get(
    '/admin/stories/:id',
    handle('read', (pool, _admin, req, res) => answerStory(res, pool, param(req, 'id')), { read: true }),
  );

  router.patch(
    '/admin/stories/:id',
    handle('edit', async (pool, adminUserId, req, res) => {
      const fields = body(req);
      only(fields, EDIT_BODY);
      const id = param(req, 'id');
      const outcome = await editStory(pool, adminUserId, id, await editFields(pool, fields));
      if (outcome.result === 'missing' || outcome.result === 'refused') refused(outcome);
      changed();
      await answerStory(res, pool, id, { outcome: outcome.result });
    }),
  );

  router.post(
    '/admin/stories/:id/publish',
    handle('publish', async (pool, _admin, req, res) => {
      only(body(req), []);
      const id = param(req, 'id');
      const outcome = await publishDraft(pool, id);
      if (outcome.result !== 'published') refused(outcome);
      changed();
      await answerStory(res, pool, id);
    }),
  );

  router.post(
    '/admin/stories/:id/entries',
    handle('entry', async (pool, adminUserId, req, res) => {
      const storyId = param(req, 'id');
      const refusal = await editRefusal(pool, storyId);
      if (refusal !== null) refused(refusal);
      const id = await addFormEntry(pool, adminUserId, storyId, body(req));
      changed();
      res.status(201).json({ ok: true, id });
    }),
  );

  router.post(
    '/admin/stories/:id/entries/:entryId/remove',
    handle('entry remove', async (pool, adminUserId, req, res) => {
      const storyId = param(req, 'id');
      const refusal = await editRefusal(pool, storyId);
      if (refusal !== null) refused(refusal);
      const fields = body(req);
      only(fields, ['reason']);
      const id = param(req, 'entryId');
      const { outcome } = await operatorRemoveEntry(pool, adminUserId, storyId, id, text(fields.reason));
      if (outcome === 'missing') throw new HttpRefusal(404, NO_ENTRY);
      changed();
      res.json({ ok: true, id, outcome });
    }),
  );

  return router;
}
