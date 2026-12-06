import { Router, type Request, type Response } from 'express';
import type { IngestConfig } from '../ingest/openIngest.js';
import { clearFollowState, listFollowStates, setFollowState } from '../store/postgres/followStore.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import type { TopicsStore } from '../types/topic.js';

/**
 * Topic follow and hide (NEWS-312). Mounted on /api after the session guard.
 * GET /api/topic-states lists the signed-in user's topic states.
 * PUT /api/topics/:id/follow-state with { state: 'follow' | 'hide' } sets one;
 * DELETE clears it. Only desired topics can be followed or hidden; any other id
 * is 404. A session with no user (the password-only operator) is 403.
 * Following only records the choice and lists the topic first; hide removes it
 * from that user's My topics and All topics. Neither changes fetching.
 */

const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NEEDS_ACCOUNT = { ok: false, error: 'needs an account' } as const;
const TOPIC_NOT_FOUND = { ok: false, error: 'Topic not found' } as const;
const BAD_STATE = { ok: false, error: 'state must be follow or hide' } as const;

export function createTopicFollowRouter(deps: {
  ingest?: IngestConfig;
  readTopics: () => Promise<TopicsStore>;
}): Router {
  const router = Router();

  function userIdOf(req: Request): string | null {
    const raw = req.session?.userId;
    return typeof raw === 'string' && raw.trim() !== '' ? raw : null;
  }

  function failed(res: Response, what: string, error: unknown): void {
    const name = error instanceof Error ? error.name : typeof error;
    console.error(`Topic ${what} failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
    if (!res.headersSent) res.status(503).json(UNAVAILABLE);
  }

  router.get('/topic-states', async (req, res) => {
    const pool = deps.ingest?.pool;
    if (!pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(403).json(NEEDS_ACCOUNT);
      return;
    }
    try {
      await deps.ingest!.ready();
      const records = await listFollowStates(pool, userId);
      const states = records.flatMap((r) =>
        r.subject.kind === 'topic' ? [{ topicId: r.subject.topicId, state: r.state }] : [],
      );
      res.set('Cache-Control', 'private, no-store');
      res.json({ ok: true, states });
    } catch (error) {
      failed(res, 'states read', error);
    }
  });

  async function write(req: Request, res: Response, mode: 'set' | 'clear'): Promise<void> {
    const pool = deps.ingest?.pool;
    if (!pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(403).json(NEEDS_ACCOUNT);
      return;
    }
    try {
      await deps.ingest!.ready();
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const topics = await deps.readTopics();
      const found = topics.topics.find((t) => t.id === id && t.kind === 'desired');
      if (!found) {
        res.status(404).json(TOPIC_NOT_FOUND);
        return;
      }
      const subject = { kind: 'topic', topicId: found.id } as const;
      if (mode === 'clear') {
        await clearFollowState(pool, userId, subject);
        res.status(204).end();
        return;
      }
      const state = (req.body as { state?: unknown } | undefined)?.state;
      if (state !== 'follow' && state !== 'hide') {
        res.status(400).json(BAD_STATE);
        return;
      }
      const record = await setFollowState(pool, userId, subject, state);
      res.json({ ok: true, state: record.state, updatedAt: record.updatedAt });
    } catch (error) {
      failed(res, 'follow state', error);
    }
  }

  router.put('/topics/:id/follow-state', (req, res) => void write(req, res, 'set'));
  router.delete('/topics/:id/follow-state', (req, res) => void write(req, res, 'clear'));
  return router;
}
