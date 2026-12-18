import { Router, type Request, type Response } from 'express';
import type { IngestConfig } from '../ingest/openIngest.js';
import {
  ALWAYS_ON_PANELS,
  isPanelKind,
  isSettable,
  readPanelSettings,
  writePanelSettings,
  type PanelSettings,
} from '../store/postgres/panelSettingsStore.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import { viewerFrom } from './dashboardRoutes.js';

/**
 * The signed-in account's own settings (NEWS-447). Mounted on /api after the
 * session guard.
 * GET /api/me/settings answers { ok, panels } with a true or false for every
 * Home panel kind this account lists. Morning is listed only for the operator.
 * PUT /api/me/settings with { panels: { <kind>: boolean, ... } } saves those
 * values (all or none) and answers the same body as GET. A body that is not
 * that, an unknown kind, a kind this account may not change (Morning for
 * anyone but the operator), or hiding an always-on kind (trackers, stories)
 * is 422 and saves nothing. A session with no account is 403.
 */

const UNAVAILABLE = { ok: false, error: 'data unavailable' } as const;
const NEEDS_ACCOUNT = { ok: false, error: 'needs an account' } as const;

function invalid(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

/** The panel changes in a PUT body, or the reason it is refused. */
function requestedChanges(body: unknown, admin: boolean): { changes: PanelSettings } | { error: string } {
  const panels = typeof body === 'object' && body !== null ? (body as { panels?: unknown }).panels : undefined;
  if (typeof panels !== 'object' || panels === null || Array.isArray(panels)) {
    return { error: 'panels must be an object of panel kind to true or false' };
  }
  const changes: PanelSettings = {};
  for (const [kind, value] of Object.entries(panels)) {
    if (!isPanelKind(kind)) return { error: `unknown panel kind ${JSON.stringify(kind)}` };
    if (typeof value !== 'boolean') return { error: `panel ${kind} must be true or false` };
    if ((ALWAYS_ON_PANELS as readonly string[]).includes(kind)) {
      if (!value) return { error: `panel ${kind} is always on` };
      continue;
    }
    if (!isSettable(kind, admin)) return { error: `panel ${kind} is not a setting for this account` };
    changes[kind] = value;
  }
  return { changes };
}

export function createMeSettingsRouter(deps: { ingest?: IngestConfig; operatorEmail?: string }): Router {
  const router = Router();

  function failed(res: Response, what: string, error: unknown): void {
    const name = error instanceof Error ? error.name : typeof error;
    console.error(`Settings ${what} failed (${name}, ${pgErrorCode(error) ?? 'no code'})`);
    if (!res.headersSent) res.status(503).json(UNAVAILABLE);
  }

  async function handle(req: Request, res: Response, mode: 'read' | 'write'): Promise<void> {
    const pool = deps.ingest?.pool;
    if (!pool) {
      res.status(503).json(UNAVAILABLE);
      return;
    }
    const viewer = viewerFrom(req, res, deps.operatorEmail);
    if (viewer.userId === null) {
      res.status(403).json(NEEDS_ACCOUNT);
      return;
    }
    try {
      await deps.ingest!.ready();
      if (mode === 'write') {
        const parsed = requestedChanges(req.body, viewer.admin);
        if ('error' in parsed) {
          res.status(422).json(invalid(parsed.error));
          return;
        }
        await writePanelSettings(pool, viewer.userId, viewer.admin, parsed.changes);
      }
      const panels = await readPanelSettings(pool, viewer.userId, viewer.admin);
      res.set('Cache-Control', 'private, no-store');
      res.json({ ok: true, panels });
    } catch (error) {
      failed(res, mode === 'write' ? 'save' : 'read', error);
    }
  }

  router.get('/me/settings', (req, res) => void handle(req, res, 'read'));
  router.put('/me/settings', (req, res) => void handle(req, res, 'write'));
  return router;
}
