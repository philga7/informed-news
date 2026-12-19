import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { isAdminRequest, type AdminRule } from '../auth/admin.js';
import { panelVisible } from '../store/postgres/panelSettingsStore.js';
import type { DashboardViewer } from '../store/postgres/dashboardRead.js';

/**
 * Who reads Morning (NEWS-446). Morning holds the operator's places, tickers and holdings,
 * so it reaches only a session whose account has its Morning setting on (NEWS-447: on by
 * default for the OPERATOR_EMAIL account, and not a setting for any other account, so it
 * is off for them). Everyone else gets no `.morning` on `/api/dashboard`, 404 from
 * `/api/morning/*`, the Market series and the weather read marker, and no `morning` kind
 * on the live stream.
 *
 * - A session with an account: that account's Morning setting (`panelVisible`).
 * - A session with no account follows the admin rule (NEWS-445): with accounts off the
 *   MVP password is the operator's, so it reads Morning; with accounts on it does not
 *   (the MVP password signs in as the operator's account when there is one, which is the
 *   case above).
 *
 * `viewer` is `viewerFrom` for this request. Runs after `requireApiSession`. A failed settings read throws; callers fail closed.
 */
export async function morningOn(
  pool: Pool | null,
  viewer: DashboardViewer,
  req: Request,
  res: Response,
  rule: AdminRule,
): Promise<boolean> {
  if (viewer.userId === null) return isAdminRequest(req, res, rule);
  if (!rule.accountsOn || pool === null) return false;
  return panelVisible(pool, viewer.userId, viewer.admin, 'morning');
}

/** What a session without Morning gets from a Morning route: the same 404 as an admin-only route. */
export const NO_MORNING = { ok: false, error: 'not found' } as const;
