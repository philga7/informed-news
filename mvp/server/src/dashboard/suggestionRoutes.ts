import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import type { IngestConfig } from '../ingest/openIngest.js';
import {
  addSuggestion,
  declineSuggestion,
  listOwnSuggestions,
  listSuggestions,
  takeBackSuggestion,
  WAITING_LIMIT,
  type Answered,
} from '../store/postgres/suggestionStore.js';
import { viewerFrom } from './dashboardRoutes.js';
import { body, HttpRefusal, only, optionalTextField, sendFormError, text, textField } from './storyForms.js';

/**
 * Readers suggest stories (NEWS-522). Mounted on /api after the session guard.
 *
 *   GET    /api/suggestions                     the reader's own, and the limit
 *   POST   /api/suggestions                     { subject, reason?, link? }; 409 with three waiting
 *   POST   /api/suggestions/:id/take-back       {}  while it waits
 *   GET    /api/admin/suggestions               everyone's, with counts
 *   POST   /api/admin/suggestions/:id/decline   { note? }
 *
 * A reader's routes need an email sign-in (403 otherwise). The admin's answer 404 to anyone else,
 * and 403 to a change from a password-only session. Approving one is making a story with its
 * `suggestionId` (adminStoryEditRoutes.ts); publishing that story answers the reader.
 */

const NOT_FOUND = { ok: false, error: 'not found' } as const;
const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NO_SUGGESTION = { ok: false, error: 'no suggestion with that id' } as const;

export const SUGGESTION_LIMITS = { subject: 200, reason: 1000, link: 1000, note: 500 } as const;

function limited<T extends string | null>(value: T, key: keyof typeof SUGGESTION_LIMITS): T {
  if (value !== null && value.length > SUGGESTION_LIMITS[key]) {
    throw new HttpRefusal(422, { ok: false, error: `${key} is longer than ${SUGGESTION_LIMITS[key]} characters` });
  }
  // Postgres cannot store a NUL character.
  if (value?.includes('\0')) throw new HttpRefusal(422, { ok: false, error: `${key} holds a character that can't be stored` });
  return value;
}

function webLink(typed: string | null): string | null {
  if (typed === null) return null;
  if (!URL.canParse(typed) || !['http:', 'https:'].includes(new URL(typed).protocol)) {
    throw new HttpRefusal(422, { ok: false, error: 'the link must start with http:// or https://' });
  }
  return new URL(typed).href;
}

function answered(outcome: Answered): void {
  if (outcome === 'done') return;
  if (outcome === 'missing') throw new HttpRefusal(404, NO_SUGGESTION);
  throw new HttpRefusal(409, {
    ok: false,
    error:
      outcome === 'drafted'
        ? 'a draft was made from this suggestion; publish or discard it first'
        : 'the suggestion was already answered',
  });
}

export function createSuggestionRouter(deps: { ingest?: IngestConfig; operatorEmail?: string; now?: () => Date }): Router {
  const router = Router();
  const now = deps.now ?? (() => new Date());

  function handle(
    what: string,
    gate: 'reader' | 'admin-read' | 'admin',
    run: (pool: Pool, userId: string, req: Request, res: Response) => Promise<void>,
  ) {
    return (req: Request, res: Response): void => {
      void (async () => {
        try {
          res.set('Cache-Control', 'private, no-store');
          if (gate !== 'reader' && !viewerFrom(req, res, deps.operatorEmail).admin) throw new HttpRefusal(404, NOT_FOUND);
          const userId = text(req.session?.userId).trim();
          if (gate !== 'admin-read' && (req.session?.emailSignIn !== true || userId === '')) {
            throw new HttpRefusal(403, {
              ok: false,
              error: gate === 'reader' ? 'suggesting a story needs an email sign-in' : 'sign in with your email to answer suggestions',
            });
          }
          const config = deps.ingest;
          if (!config?.pool) {
            res.status(503).json(UNAVAILABLE);
            return;
          }
          await config.ready();
          await run(config.pool, userId, req, res);
        } catch (error: unknown) {
          sendFormError(res, `Suggestion ${what}`, error);
        }
      })();
    };
  }

  router.get(
    '/suggestions',
    handle('list', 'reader', async (pool, userId, _req, res) => {
      res.json({ ok: true, limit: WAITING_LIMIT, suggestions: await listOwnSuggestions(pool, userId) });
    }),
  );

  router.post(
    '/suggestions',
    handle('send', 'reader', async (pool, userId, req, res) => {
      const fields = body(req);
      only(fields, ['subject', 'reason', 'link']);
      const subject = limited(textField(fields, 'subject').trim().replace(/\s+/g, ' '), 'subject');
      if (subject === '') throw new HttpRefusal(422, { ok: false, error: 'subject is required' });
      const reason = limited(optionalTextField(fields, 'reason'), 'reason');
      const link = limited(webLink(limited(optionalTextField(fields, 'link'), 'link')), 'link');
      const id = await addSuggestion(pool, userId, { subject, reason, link }, now());
      if (id === null) {
        throw new HttpRefusal(409, {
          ok: false,
          error: `you have ${WAITING_LIMIT} suggestions waiting; take one back, or wait for an answer`,
        });
      }
      res.status(201).json({ ok: true, id });
    }),
  );

  router.post(
    '/suggestions/:id/take-back',
    handle('take back', 'reader', async (pool, userId, req, res) => {
      only(body(req), []);
      answered(await takeBackSuggestion(pool, userId, text(req.params.id)));
      res.json({ ok: true });
    }),
  );

  router.get(
    '/admin/suggestions',
    handle('queue', 'admin-read', async (pool, _userId, _req, res) => {
      res.json({ ok: true, ...(await listSuggestions(pool)) });
    }),
  );

  router.post(
    '/admin/suggestions/:id/decline',
    handle('decline', 'admin', async (pool, _userId, req, res) => {
      const fields = body(req);
      only(fields, ['note']);
      const note = limited(optionalTextField(fields, 'note'), 'note');
      answered(await declineSuggestion(pool, text(req.params.id), note, now()));
      res.json({ ok: true });
    }),
  );

  return router;
}
