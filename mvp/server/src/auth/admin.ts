import type { Request, RequestHandler, Response } from 'express';

/**
 * Who is the admin (NEWS-445). The shared topics, mutes, Refresh and the Brief's
 * shared-store actions are the admin's alone; `/api/me` reports the same answer so
 * the shell can hide those controls.
 *
 * - Accounts on: the session's account, as the session guard checked it on this
 *   request, has the OPERATOR_EMAIL address (case and outer spaces ignored).
 *   OPERATOR_EMAIL unset means no admin. When the guard could not check the
 *   account (database down), the answer is no: the guard fails closed.
 * - Accounts off (no database): the only sign-in is the MVP password, which is the
 *   operator's, so a signed-in session that names no account is the admin. A
 *   cookie that still names an account from a time accounts were on is not.
 *
 * Runs after `requireApiSession`, which sets `res.locals.checkedUser`.
 */
export type AdminRule = {
  /** OPERATOR_EMAIL. */
  operatorEmail?: string;
  /** True when the server has user accounts (a Postgres store). */
  accountsOn: boolean;
};

type CheckedUser = { user: { email?: unknown } | null } | undefined;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function isAdminRequest(req: Request, res: Response, rule: AdminRule): boolean {
  const session = req.session;
  if (session?.authenticated !== true) return false;
  const userId = text(session.userId);
  if (!rule.accountsOn) return userId === '';
  if (userId === '') return false;
  const operator = text(rule.operatorEmail).toLowerCase();
  if (operator === '') return false;
  const checked = res.locals.checkedUser as CheckedUser;
  const email = text(checked?.user?.email).toLowerCase();
  return email !== '' && email === operator;
}

/** The answer a non-admin gets: 404, as a private story answers anyone but its owner and the admin. */
export const ADMIN_NOT_FOUND = { ok: false, error: 'not found' } as const;

/** Lets the admin through; anyone else gets 404 before the route runs. */
export function requireAdmin(rule: AdminRule): RequestHandler {
  return (req, res, next) => {
    if (isAdminRequest(req, res, rule)) {
      next();
      return;
    }
    res.status(404).json(ADMIN_NOT_FOUND);
  };
}
