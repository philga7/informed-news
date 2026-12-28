import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler, Router } from 'express';
import { Router as createRouter } from 'express';
import { MIN_PASSWORD_LENGTH, type Accounts, type SessionUser, type SignedIn } from './accounts.js';
import { isAdminRequest, type AdminRule } from './admin.js';
import { verifyMvpPassword } from './password.js';
import { SESSION_MAX_AGE_MS } from '../store/postgres/revokedSessionStore.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import { isPublicHostRequest } from '../publicHost.js';
import {
  createSignInLimiter,
  MAX_EMAIL_LENGTH,
  PASSWORD_ONLY_ACCOUNT,
  type SignInKeys,
  type SignInLimiter,
  type SignInOutcome,
} from './signInLimiter.js';

/**
 * Sign-in (NEWS-254).
 *
 * - `{ email, password }` signs in a user account. It needs the database
 *   (accounts on); without it the answer is 503.
 * - `{ password }` alone is checked against MVP_PASSWORD / MVP_PASSWORD_HASH,
 *   as before, so Kite's Topics form keeps working until the new sign-in
 *   screen ships. When OPERATOR_EMAIL names an account, it signs in as that
 *   account; a missing or disabled operator account is refused. Without
 *   OPERATOR_EMAIL, or when the database cannot be reached, the session has
 *   no user, as before.
 */

const INVALID_ACCOUNT = 'Invalid email or password';

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * A session's random id, when it is one the server still honors: it has an id
 * and an issued-at time, and it is at most SESSION_MAX_AGE_MS old (NEWS-371).
 * Else null. A session from before these existed has neither, so it fails
 * closed until the next sign-in.
 */
function currentSessionId(session: Request['session']): string | null {
  const sid = text(session?.sid);
  const issuedAt: unknown = session?.iat;
  if (sid === '' || typeof issuedAt !== 'number') return null;
  return Date.now() - issuedAt <= SESSION_MAX_AGE_MS ? sid : null;
}

/** Put the account, or no account, in the session. */
function setSessionAccount(session: NonNullable<Request['session']>, signedIn: SignedIn | null): void {
  if (signedIn) {
    session.userId = signedIn.user.id;
    session.stamp = signedIn.stamp;
  } else {
    delete session.userId;
    delete session.stamp;
  }
}

/**
 * Every sign-in gets a new `sid` and the time it was issued, `iat` (NEWS-371).
 * Neither changes for as long as the session lasts, also when the password
 * changes or the guard completes an operator session.
 * `operatorPending` marks a password-only session made while the operator
 * account could not be looked up. The guard looks it up again on later
 * requests and turns the session into the operator's, or refuses it.
 * `emailSignIn` marks a session made with an email and password. Only such a
 * session writes a private story (NEWS-343): the password-only sign-in reads but
 * does not write, even when it resolved to the operator's account. A session
 * made before this flag existed has none, so it fails closed until the next
 * email sign-in.
 */
function startSession(
  req: Request,
  signedIn: SignedIn | null,
  operatorPending = false,
  emailSignIn = false,
): boolean {
  if (!req.session) return false;
  req.session.authenticated = true;
  req.session.sid = randomUUID();
  req.session.iat = Date.now();
  setSessionAccount(req.session, signedIn);
  if (operatorPending) req.session.operatorPending = true;
  else delete req.session.operatorPending;
  if (emailSignIn) req.session.emailSignIn = true;
  else delete req.session.emailSignIn;
  delete req.session.passwordOnly;
  return true;
}

/** The account the guard resolved for this request; undefined when unchecked. */
type CheckedUser = { user: SessionUser | null } | undefined;

const TOO_MANY = 'Too many failed sign-ins. Try again later.';

function signInKeys(req: Request, account: string): SignInKeys {
  return {
    ip: req.ip ?? req.socket?.remoteAddress ?? 'unknown',
    account,
    publicHost: isPublicHostRequest(req),
  };
}

/**
 * Count this try, or answer 429 with Retry-After when these keys have run out
 * of failed sign-ins (NEWS-422). True when the request was answered. A try that
 * goes ahead must be settled.
 */
function refuseWhenLimited(limiter: SignInLimiter, keys: SignInKeys, res: Parameters<RequestHandler>[1]): boolean {
  const seconds = limiter.attempt(keys);
  if (seconds <= 0) return false;
  res.setHeader('Retry-After', String(seconds));
  res.status(429).json({ ok: false, error: TOO_MANY });
  return true;
}

export type AuthRouterOptions = {
  /** Sign-in rate limiting (NEWS-422). Default: a limiter with the default limits. */
  signInLimiter?: SignInLimiter;
  /** Who is the admin (NEWS-445); `/api/me` says `admin`. Default: accounts on when `accounts` is given, no OPERATOR_EMAIL. */
  admin?: AdminRule;
};

export function createAuthRouter(accounts?: Accounts, options: AuthRouterOptions = {}): Router {
  const router = createRouter();
  const limiter = options.signInLimiter ?? createSignInLimiter();
  const adminRule: AdminRule = options.admin ?? { accountsOn: accounts !== undefined };

  router.post('/login', async (req, res) => {
    const password = text(req.body?.password);
    const hasEmail = req.body?.email !== undefined;
    const email = text(req.body?.email).trim();

    if (hasEmail) {
      if (!email || !password) {
        res.status(400).json({ ok: false, error: 'Email and password are required' });
        return;
      }
      // Keeps the limiter's keys small (NEWS-422).
      if (email.length > MAX_EMAIL_LENGTH) {
        res.status(400).json({ ok: false, error: 'Email is too long' });
        return;
      }
      if (!accounts) {
        res.status(503).json({ ok: false, error: 'Accounts are not set up' });
        return;
      }
      const keys = signInKeys(req, email);
      if (refuseWhenLimited(limiter, keys, res)) return;
      let outcome: SignInOutcome = 'not-counted';
      try {
        let signedIn: SignedIn | null;
        try {
          signedIn = await accounts.signIn(email, password);
        } catch (err) {
          console.error('Account sign-in failed:', errorMessage(err));
          res.status(503).json({ ok: false, error: 'Accounts are unavailable' });
          return;
        }
        if (!signedIn) {
          outcome = 'failure';
          res.status(401).json({ ok: false, error: INVALID_ACCOUNT });
          return;
        }
        if (!startSession(req, signedIn, false, true)) {
          res.status(500).json({ ok: false, error: 'Session unavailable' });
          return;
        }
        outcome = 'success';
        res.json({ ok: true, user: signedIn.user });
        return;
      } finally {
        limiter.settle(keys, outcome);
      }
    }

    if (!password) {
      res.status(400).json({ ok: false, error: 'Password is required' });
      return;
    }
    const keys = signInKeys(req, PASSWORD_ONLY_ACCOUNT);
    if (refuseWhenLimited(limiter, keys, res)) return;
    let outcome: SignInOutcome = 'not-counted';
    try {
      const valid = await verifyMvpPassword(password);
      if (!valid) {
        outcome = 'failure';
        res.status(401).json({ ok: false, error: 'Invalid password' });
        return;
      }

      let signedIn: SignedIn | null = null;
      let lookupFailedForOperator = false;
      if (accounts?.hasOperator) {
        let lookupFailed = false;
        try {
          signedIn = await accounts.operator();
        } catch (err) {
          // The MVP password still proves the operator. Sign in without a
          // user rather than lock the operator out while the database is down.
          console.error('Operator account lookup failed:', errorMessage(err));
          lookupFailed = true;
        }
        lookupFailedForOperator = lookupFailed;
        if (!signedIn && !lookupFailed) {
          res.status(401).json({ ok: false, error: 'Operator account is missing or disabled' });
          return;
        }
      }

      if (!startSession(req, signedIn, lookupFailedForOperator)) {
        res.status(500).json({ ok: false, error: 'Session unavailable' });
        return;
      }
      outcome = 'success';
      // With no account the answer stays `{ ok: true }`, as before.
      res.json(signedIn ? { ok: true, user: signedIn.user } : { ok: true });
    } catch (err) {
      const message = errorMessage(err);
      console.error('Login failed:', message);
      res.status(500).json({ ok: false, error: message });
    } finally {
      limiter.settle(keys, outcome);
    }
  });

  /**
   * Change my password (NEWS-448): `{ currentPassword, newPassword }`, for a
   * session made by an email sign-in (the MVP-password sign-in gets 403). A wrong current password is 403 (not 401, which
   * means signed out) and counts against this account's sign-in limit (429 once
   * reached). The new password needs MIN_PASSWORD_LENGTH characters (422). On
   * success this session takes the new stamp, so it stays signed in, and every
   * other session of the account ends on its next request.
   */
  router.post('/me/password', async (req, res) => {
    const checked = res.locals.checkedUser as CheckedUser;
    const userId = text(req.session?.userId);
    // Like every other account change, only an email sign-in may change a password (Phil, Dec 18):
    // the MVP-password sign-in, even resolved to the operator's account, is refused.
    if (!userId || req.session?.emailSignIn !== true) {
      res.status(403).json({ ok: false, error: 'sign in with your email to change your password' });
      return;
    }
    // The guard could not check the account (database down): as /api/me does, 503.
    if (checked === undefined || !checked.user) {
      res.status(503).json({ ok: false, error: 'Accounts are unavailable' });
      return;
    }
    const current = text(req.body?.currentPassword);
    const next = text(req.body?.newPassword);
    if (!current || !next) {
      res.status(400).json({ ok: false, error: 'Current and new password are required' });
      return;
    }
    if (next.length < MIN_PASSWORD_LENGTH) {
      res.status(422).json({ ok: false, error: `a password needs at least ${MIN_PASSWORD_LENGTH} characters` });
      return;
    }
    if (!accounts?.changePassword) {
      res.status(503).json({ ok: false, error: 'Accounts are not set up' });
      return;
    }
    const keys = signInKeys(req, checked.user.email);
    if (refuseWhenLimited(limiter, keys, res)) return;
    let outcome: SignInOutcome = 'not-counted';
    try {
      let changed: SignedIn | 'wrong' | null;
      try {
        changed = await accounts.changePassword(userId, current, next);
      } catch (err) {
        console.error('Password change failed:', errorMessage(err));
        res.status(503).json({ ok: false, error: 'Accounts are unavailable' });
        return;
      }
      if (changed === 'wrong') {
        outcome = 'failure';
        res.status(403).json({ ok: false, error: 'Your current password is not right' });
        return;
      }
      if (changed === null) {
        // As in the guard, a refusal leaves the cookie alone (NEWS-528).
        res.status(401).json({ ok: false, error: 'Unauthorized' });
        return;
      }
      outcome = 'success';
      // This session moves to the new stamp; the others keep the old one and end.
      if (req.session) req.session.stamp = changed.stamp;
      res.set('Cache-Control', 'private, no-store');
      res.json({ ok: true });
    } finally {
      limiter.settle(keys, outcome);
    }
  });

  /**
   * Sign out: end this session on the server, so a saved copy of its cookie is
   * refused, and clear the cookie (NEWS-371). Not behind the guard, so only a
   * validly signed session that is still current is recorded; cookie-session
   * reads any other cookie as no session. When it cannot be recorded, the
   * cookie is still cleared and the answer is the same.
   */
  router.post('/logout', async (req, res) => {
    const sid = req.session?.authenticated === true ? currentSessionId(req.session) : null;
    req.session = null;
    if (accounts && sid !== null) {
      try {
        await accounts.revokeSession(sid);
      } catch (err) {
        console.error(`Sign-out was not recorded; a copy of this session still works (${pgErrorCode(err) ?? 'no code'})`);
      }
    }
    res.json({ ok: true });
  });

  /**
   * Who is signed in. `user` is null for a session with no account. The guard
   * has already checked the account; when it could not (database down), 503.
   */
  router.get('/me', (req, res) => {
    const checked = res.locals.checkedUser as CheckedUser;
    // NEWS-445: whether this session is the admin, so the shell hides the admin's controls.
    const admin = isAdminRequest(req, res, adminRule);
    if (!text(req.session?.userId)) {
      res.json({ ok: true, user: null, admin });
      return;
    }
    if (checked === undefined) {
      res.status(503).json({ ok: false, error: 'Accounts are unavailable' });
      return;
    }
    // A password-only sign-in reads but does not write a private story (NEWS-343).
    res.json(
      req.session?.emailSignIn === true
        ? { ok: true, user: checked.user, admin }
        : { ok: true, user: checked.user, passwordOnly: true, admin },
    );
  });

  return router;
}

/** What the account check says about a request's session. */
type SessionCheck =
  /** No signed-in session. */
  | { state: 'none' }
  /**
   * Signed out, too old or made before sessions had an id (NEWS-371); or the account is
   * disabled, deleted or missing, or its stamp changed since this sign-in. `end` is the id of a
   * pending operator session: it has no stamp to go stale, so the guard must record its end.
   */
<<<<<<< HEAD
  | { state: 'refused'; end?: string }
  /** Signed in with no account: accounts off, no account named, or the database is down. */
=======
  | { state: 'refused' }
  /** Signed in with no account: accounts off, or no account named. */
>>>>>>> origin/main
  | { state: 'trusted' }
  /** The check failed (the database is down, or failed less than PREPARE_RETRY_MS ago): only the cookie says so. */
  | { state: 'unchecked' }
  | { state: 'active'; user: SessionUser }
  /** A session made while the operator lookup failed, now resolved to the operator's account. */
  | { state: 'operator'; signedIn: SignedIn };

/**
 * The one decision on whether a session is signed in. It only reads: what to do
 * with the session is up to the caller. A promise only when it asks the database.
 * A session's id and age need no database, so they count in an outage and with
 * accounts off too.
 */
function checkSession(session: Request['session'], accounts?: Accounts): SessionCheck | Promise<SessionCheck> {
  if (session?.authenticated !== true) return { state: 'none' };
  const sid = currentSessionId(session);
  if (sid === null) return { state: 'refused' };
  if (!accounts) return { state: 'trusted' };
  const unchecked = (err: unknown): SessionCheck => {
    console.error('Account check failed; trusting the session for topics and the Brief:', errorMessage(err));
    return { state: 'unchecked' };
  };
  const userId = text(session.userId);
  if (!userId) {
    const pending = session.operatorPending === true;
    return accounts
      .isRevoked(sid)
      .then(async (revoked): Promise<SessionCheck> => {
        if (revoked) return { state: 'refused' };
        if (!pending) return { state: 'trusted' };
        // Made while the operator lookup failed: look again now.
        const signedIn = await accounts.operator();
        return signedIn ? { state: 'operator', signedIn } : { state: 'refused', end: sid };
      })
      .catch(unchecked);
  }
  return accounts
    .activeUser(userId, text(session.stamp), sid)
    .then((user): SessionCheck => (user ? { state: 'active', user } : { state: 'refused' }), unchecked);
}

/**
 * Whether requireApiSession would let this session through, for a public route
 * that answers either way (NEWS-256). It never changes the session: an operator
 * one is completed by the guard on the next request that needs a sign-in.
 */
export async function isSignedInSession(session: Request['session'], accounts?: Accounts): Promise<boolean> {
  const { state } = await checkSession(session, accounts);
  return state !== 'none' && state !== 'refused';
}

/**
 * Protect every /api/* path except login and logout. A session that is too old
 * or was signed out is refused (401, NEWS-371). A session that names a
 * user is checked against the database on each request: a disabled or deleted
 * account, or one whose password changed since this sign-in, is refused
 * (401). A password-only session made while the operator lookup failed is
<<<<<<< HEAD
 * looked up again: it becomes the operator's session, or is refused when
 * that account is missing or disabled. That refusal is recorded as a sign-out,
 * so re-enabling the account does not bring the session back (NEWS-528). When
 * the database cannot be reached, the signed cookie is trusted for that
 * request, unless it is too old.
=======
 * looked up again: it becomes the operator's session, or is signed out when
 * that account is missing or disabled. When the database cannot be reached,
 * the signed cookie is trusted for that request, unless it is too old, and
 * the request is marked for requireCheckedSession.
>>>>>>> origin/main
 */
export function requireApiSession(accounts?: Accounts): RequestHandler {
  return (req, res, next) => {
    if (req.path === '/login' || req.path === '/logout') {
      next();
      return;
    }
    const decide = async (check: SessionCheck) => {
      if (accounts && check.state === 'refused' && check.end !== undefined) {
        try {
          await accounts.revokeSession(check.end);
        } catch (err) {
          // Still refused now; the next request tries to record it again.
          console.error(`A refused session was not recorded as ended (${pgErrorCode(err) ?? 'no code'})`);
        }
      }
      if (check.state === 'none' || check.state === 'refused') {
        // The cookie stays (NEWS-528): the browser would delete the one it holds when this
        // answer arrives, which can be newer than the one refused here.
        res.status(401).json({ ok: false, error: 'Unauthorized' });
        return;
      }
      if (check.state === 'operator') {
        if (req.session) {
          // The same session, now with its account: its id and issued-at time stay.
          setSessionAccount(req.session, check.signedIn);
          delete req.session.operatorPending;
        }
        res.locals.checkedUser = { user: check.signedIn.user } satisfies CheckedUser;
      } else if (check.state === 'active') {
        res.locals.checkedUser = { user: check.user } satisfies CheckedUser;
      } else if (check.state === 'unchecked') {
        res.locals.sessionUnchecked = true;
      }
      next();
    };
    const check = checkSession(req.session, accounts);
    if (check instanceof Promise) void check.then(decide);
    else void decide(check);
  };
}

/**
 * For routes that need the database (NEWS-526): 503 when requireApiSession, which
 * runs first, could not check this session. Never 401, and the cookie is left alone:
 * the session may be fine, and the next check decides.
 */
export const requireCheckedSession: RequestHandler = (_req, res, next) => {
  if (res.locals.sessionUnchecked === true) {
    res.status(503).json({ ok: false, error: 'data unavailable' });
    return;
  }
  next();
};
