import type { Request, RequestHandler, Router } from 'express';
import { Router as createRouter } from 'express';
import { MIN_PASSWORD_LENGTH, type Accounts, type SessionUser, type SignedIn } from './accounts.js';
import { isAdminRequest, type AdminRule } from './admin.js';
import { verifyMvpPassword } from './password.js';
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
 * `operatorPending` marks a password-only session made while the operator
 * account could not be looked up. The guard looks it up again on later
 * requests and turns the session into the operator's, or signs it out.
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
  if (signedIn) {
    req.session.userId = signedIn.user.id;
    req.session.stamp = signedIn.stamp;
  } else {
    delete req.session.userId;
    delete req.session.stamp;
  }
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
        req.session = null;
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

  router.post('/logout', (req, res) => {
    if (req.session) {
      req.session = null;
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

/**
 * Protect every /api/* path except login and logout. A session that names a
 * user is checked against the database on each request: a disabled or deleted
 * account, or one whose password changed since this sign-in, is signed out
 * (401). A password-only session made while the operator lookup failed is
 * looked up again: it becomes the operator's session, or is signed out when
 * that account is missing or disabled. When the database cannot be reached,
 * the signed cookie is trusted for that request.
 */
export function requireApiSession(accounts?: Accounts): RequestHandler {
  return (req, res, next) => {
    if (req.path === '/login' || req.path === '/logout') {
      next();
      return;
    }
    const session = req.session;
    if (session?.authenticated !== true) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    const signOut = () => {
      req.session = null;
      res.status(401).json({ ok: false, error: 'Unauthorized' });
    };
    const trust = (err: unknown) => {
      console.error('Account check failed; trusting the session:', errorMessage(err));
      next();
    };

    if (accounts && session.operatorPending === true && !text(session.userId)) {
      // Made while the operator lookup failed: look again now.
      accounts.operator().then((signedIn) => {
        if (!signedIn) {
          signOut();
          return;
        }
        startSession(req, signedIn);
        res.locals.checkedUser = { user: signedIn.user } satisfies CheckedUser;
        next();
      }, trust);
      return;
    }

    const userId = text(session.userId);
    if (!userId || !accounts) {
      next();
      return;
    }
    accounts.activeUser(userId, text(session.stamp)).then((user) => {
      if (!user) {
        signOut();
        return;
      }
      res.locals.checkedUser = { user } satisfies CheckedUser;
      next();
    }, trust);
  };
}
