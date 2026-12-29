import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Pool } from 'pg';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { storeCompletedSession } from '../store/postgres/completedSessionStore.js';
import { isSessionRevoked, revokeSession } from '../store/postgres/revokedSessionStore.js';
import {
  findUserByEmail,
  readPendingSession,
  readSessionUser,
  readUserWithPasswordHash,
  setUserPasswordHash,
  type UserWithPasswordHash,
} from '../store/postgres/userStore.js';

/**
 * User accounts for sign-in (NEWS-254). Built on the Postgres user store when
 * the server has a database; without one, accounts are off and sign-in works
 * as it did before (the single MVP password).
 */

/** What a signed-in request knows about its user. Never the hash. */
export type SessionUser = { id: string; email: string; displayName: string };

/**
 * A successful sign-in. `stamp` is kept in the session and changes when the
 * account's password changes, so a new password signs out older sessions.
 */
export type SignedIn = { user: SessionUser; stamp: string };

/**
 * Every method may throw when the database cannot be reached or its schema
 * cannot be applied. Callers decide what that means for the request.
 */
export interface Accounts {
  /**
   * Apply the dashboard schema once. After any database failure (here or in
   * the methods below), calls within PREPARE_RETRY_MS fail at once with the
   * same error; the next one tries again.
   */
  prepare(): Promise<void>;
  /** The active user for this email and password, or null for any failure. */
  signIn(email: string, password: string): Promise<SignedIn | null>;
  /** True when the env file names an operator account (OPERATOR_EMAIL). */
  readonly hasOperator: boolean;
  /**
   * The active operator account, or null when it is missing or disabled. The
   * password-only sign-in uses it until the new sign-in screen ships.
   */
  operator(): Promise<SignedIn | null>;
  /**
   * The user if it exists, is not disabled, its password has not changed
   * since the session's stamp was issued, and the session `sid` was not signed
   * out (NEWS-371); else null. Throws when the whole
   * check, waiting for the schema included, takes longer than
   * ACCOUNT_CHECK_TIMEOUT_MS (NEWS-499): that is a database failure like any
   * other. The schema step itself carries on.
   */
  activeUser(id: string, stamp: string, sid: string): Promise<SessionUser | null>;
  /**
   * Whether the session `sid` was signed out, for a session that names no
   * account (NEWS-371). The same limit, turns and breaker as `activeUser`.
   */
  isRevoked(sid: string): Promise<boolean>;
  /**
   * The account of the session `sid`, a password-only one made while the
   * operator account could not be looked up (NEWS-535). Its cookie names no
   * account, so the account and stamp it is completed with are stored here,
   * by its id, and checked from then on as `activeUser` does. 'ended' when it
   * was signed out or its stored account and stamp no longer hold;
   * 'no-operator' when it was never completed and the operator account is
   * missing or disabled. With `complete` false it only reads: a session not
   * completed yet gets the operator, and nothing is stored. Throws when the
   * account could not be read or stored. The same limit, one turn and breaker
   * as `activeUser`, but a failure to store does not open the breaker.
   */
  pendingUser(sid: string, complete: boolean): Promise<SessionUser | 'ended' | 'no-operator'>;
  /**
   * Record that the session `sid` was signed out (NEWS-371). Throws when it
   * could not be recorded within ACCOUNT_CHECK_TIMEOUT_MS. It takes a turn like
   * a check, but it neither waits out the breaker nor opens it: a sign-out just
   * after a failure is still recorded if the database is back, and a write that
   * fails does not stop the session checks.
   */
  revokeSession(sid: string): Promise<void>;
  /**
   * Change an active account's password when `current` is its password
   * (NEWS-448). Returns the account signed in with the new password (its new
   * stamp: every session made with the old one ends), 'wrong' when `current`
   * does not match, or null when there is no active account with that id.
   * `next` must already meet MIN_PASSWORD_LENGTH. Optional, so a fake list of
   * accounts in a test may leave it out.
   */
  changePassword?(id: string, current: string, next: string): Promise<SignedIn | 'wrong' | null>;
}

/** The shortest password an account may have (the users CLI and NEWS-448). */
export const MIN_PASSWORD_LENGTH = 12;

const BCRYPT_ROUNDS = 12;
export const PREPARE_RETRY_MS = 10_000;

/** How long one account check, or recording a sign-out, may take: the same as the pool's connect limit (NEWS-499). */
export const ACCOUNT_CHECK_TIMEOUT_MS = 3_000;

/** Connections in the accounts pool (pg's default). */
export const ACCOUNT_POOL_SIZE = 10;

/**
 * How many account checks may use the pool at once, so a crowd of stalled
 * checks leaves 2 connections for sign-in and a password change.
 */
const MAX_CHECKS_AT_ONCE = ACCOUNT_POOL_SIZE - 2;

export function hashPassword(password: string): Promise<string> {
  if (password.length === 0) throw new Error('password is required');
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/**
 * A password made for an account, shown once (the users CLI and the admin
 * routes, NEWS-451): 18 random bytes, base64url, 24 characters.
 */
export function generatePassword(): string {
  return randomBytes(18).toString('base64url');
}

/**
 * A session's stamp, derived from the stored hash and the account's session
 * epoch; it reveals nothing usable about the password. A new password or a
 * disable (which bumps the epoch, NEWS-466) changes it, ending older sessions.
 * At epoch 0 it is the stamp sessions made before the epoch held, so adding
 * the epoch signed nobody out.
 */
export function sessionStamp(passwordHash: string, epoch: number): string {
  const input = epoch === 0 ? passwordHash : `${passwordHash}\n${epoch}`;
  return createHash('sha256').update(input).digest('base64url').slice(0, 22);
}

function signedIn(user: UserWithPasswordHash): SignedIn | null {
  if (user.disabledAt !== null) return null;
  return {
    user: { id: user.id, email: user.email, displayName: user.displayName },
    stamp: sessionStamp(user.passwordHash, user.sessionEpoch),
  };
}

/**
 * How long after the check's own limit pg drops the connection. pg's timer has
 * no such extra turn, so it must not fire first.
 */
const QUERY_CUTOFF_EXTRA_MS = 500;

/** One time limit shared by several steps. Call `done` when they are over. */
type TimeLimit = {
  /** `work`, or a rejection once the time is up. `work` itself is not stopped, and may still fail unheard. */
  within<T>(work: Promise<T>): Promise<T>;
  /** Never below 1: pg reads 0 as "no limit". */
  leftMs(): number;
  done(): void;
};

function startTimeLimit(ms: number): TimeLimit {
  const endsAt = performance.now() + ms;
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<never>((_resolve, reject) => {
    // After a pause in this process, a timer runs before answers that already arrived are read.
    // One more turn of the event loop lets such an answer win: a late clock is no reason to trust a session.
    const giveUp = () => reject(new Error(`the account check got no answer in ${ms} ms`));
    timer = setTimeout(() => setImmediate(giveUp), ms);
  });
  // The time can run out between two steps, when nothing is waiting on it.
  timeUp.catch(() => undefined);
  return {
    within: (work) => Promise.race([work, timeUp]),
    leftMs: () => Math.max(1, Math.ceil(endsAt - performance.now())),
    done: () => clearTimeout(timer),
  };
}

export function createAccounts(
  pool: Pool,
  env: NodeJS.ProcessEnv = process.env,
  now: () => number = Date.now,
  checkTimeoutMs: number = ACCOUNT_CHECK_TIMEOUT_MS,
): Accounts {
  const operatorEmail = env.OPERATOR_EMAIL?.trim() ?? '';

  // Compared against when the email is unknown, so an unknown email and a
  // wrong password take about the same time. Made now, not on first use, so
  // the first unknown email is not slower. Its password is never used.
  const decoy = bcrypt.hash('decoy-password-not-used', BCRYPT_ROUNDS);
  decoy.catch(() => undefined);

  // After any database failure, calls within PREPARE_RETRY_MS fail at once
  // with the same error, so an outage does not add a connect timeout to every
  // request. The first call after the wait tries again.
  let downSince = 0;
  let downError: unknown;
  async function guarded<T>(work: () => Promise<T>): Promise<T> {
    if (downSince !== 0) {
      if (now() - downSince < PREPARE_RETRY_MS) throw downError;
      downSince = 0;
    }
    try {
      return await work();
    } catch (error) {
      downSince = now();
      downError = error;
      throw error;
    }
  }

  let ready: Promise<void> | undefined;
  function applySchema(): Promise<void> {
    ready ??= ensureDashboardSchema(pool).catch((error: unknown) => {
      ready = undefined;
      throw error;
    });
    return ready;
  }
  const prepare = (): Promise<void> => guarded(applySchema);

  // Account checks take turns on the pool, MAX_CHECKS_AT_ONCE at a time.
  let checking = 0;
  const waiting: (() => void)[] = [];
  async function takeTurn(limit: TimeLimit): Promise<void> {
    if (checking < MAX_CHECKS_AT_ONCE) {
      checking += 1;
      return;
    }
    let start = (): void => undefined;
    const turn = new Promise<void>((resolve) => {
      start = resolve;
    });
    waiting.push(start);
    try {
      await limit.within(turn);
    } catch (error) {
      const place = waiting.indexOf(start);
      if (place === -1) endTurn(); // The turn came just as the time ran out: pass it on.
      else waiting.splice(place, 1);
      throw error;
    }
  }
  function endTurn(): void {
    const next = waiting.shift();
    if (next) next();
    else checking -= 1;
  }

  /** How a step runs: `guarded`, or `unguarded` to neither wait out the breaker nor open it. */
  type Step = <S>(work: () => Promise<S>) => Promise<S>;
  const unguarded: Step = (work) => work();
  type Ask = <S>(query: (timeLeftMs: () => number) => Promise<S>, step?: Step) => Promise<S>;

  /**
   * The queries about one session, one after another, on one turn. One limit covers the
   * schema wait, the connection and the queries. Each step runs through `step` around the
   * limit: with `guarded`, giving up opens the breaker once, and work that
   * fails later does not open it again.
   */
  async function onItsTurn<T>(work: (ask: Ask) => Promise<T>, step: Step): Promise<T> {
    const limit = startTimeLimit(checkTimeoutMs);
    try {
      await step(() => limit.within(applySchema()));
      await step(() => takeTurn(limit));
      let running: Promise<unknown> = Promise.resolve();
      try {
        return await work((query, queryStep = step) =>
          queryStep(() => {
            const answer = query(() => limit.leftMs() + QUERY_CUTOFF_EXTRA_MS);
            running = answer;
            return limit.within(answer);
          }),
        );
      } finally {
        // The turn lasts until the pool is done with the query, which can be after the check gave up.
        void running.then(endTurn, endTurn);
      }
    } finally {
      limit.done();
    }
  }

  /** The account, when it is active and its stamp is still the session's. */
  function withStamp(user: UserWithPasswordHash | null, stamp: string): SessionUser | null {
    const current = user ? signedIn(user) : null;
    return current && current.stamp === stamp ? current.user : null;
  }

  return {
    prepare,
    async signIn(email, password) {
      if (email.trim() === '' || password === '') return null;
      await prepare();
      const user = await guarded(() => findUserByEmail(pool, email));
      if (!user) {
        await bcrypt.compare(password, await decoy);
        return null;
      }
      const matches = await bcrypt.compare(password, user.passwordHash);
      return matches ? signedIn(user) : null;
    },
    hasOperator: operatorEmail !== '',
    async operator() {
      if (operatorEmail === '') return null;
      await prepare();
      const user = await guarded(() => findUserByEmail(pool, operatorEmail));
      return user ? signedIn(user) : null;
    },
    async activeUser(id, stamp, sid) {
      const user = await onItsTurn((ask) => ask((timeLeftMs) => readSessionUser(pool, id, sid, timeLeftMs)), guarded);
      return withStamp(user, stamp);
    },
    isRevoked: (sid) => onItsTurn((ask) => ask((timeLeftMs) => isSessionRevoked(pool, sid, timeLeftMs)), guarded),
    pendingUser: (sid, complete) =>
      onItsTurn(async (ask) => {
        const read = (timeLeftMs: () => number) => readPendingSession(pool, sid, operatorEmail, timeLeftMs);
        let session = await ask(read);
        if (!session.revoked && session.completedStamp === null) {
          const operator = session.user ? signedIn(session.user) : null;
          if (!operator) return 'no-operator';
          if (!complete) return operator.user;
          const completed = { userId: operator.user.id, stamp: operator.stamp };
          // Unguarded, as in revokeSession: a write that keeps failing must not stop every session's check.
          await ask((timeLeftMs) => storeCompletedSession(pool, sid, completed, new Date(), timeLeftMs), unguarded);
          // Read again: another request's row may be the one stored, and since the first read the
          // session may have been signed out or the account disabled.
          session = await ask(read, unguarded);
          if (session.completedStamp === null) throw new Error('the completed session was not stored');
        }
        if (session.revoked || session.completedStamp === null) return 'ended';
        return withStamp(session.user, session.completedStamp) ?? 'ended';
      }, guarded),
    // The real clock, as for a session's age: `now` is the breaker's.
    revokeSession: (sid) =>
      onItsTurn((ask) => ask((timeLeftMs) => revokeSession(pool, sid, new Date(), timeLeftMs)), unguarded),
    async changePassword(id, current, next) {
      await prepare();
      const user = await guarded(() => readUserWithPasswordHash(pool, id));
      if (!user || user.disabledAt !== null) return null;
      if (!(await bcrypt.compare(current, user.passwordHash))) return 'wrong';
      const hash = await hashPassword(next);
      if (!(await guarded(() => setUserPasswordHash(pool, id, hash)))) return null;
      const updated = await guarded(() => readUserWithPasswordHash(pool, id));
      return updated ? signedIn(updated) : null;
    },
  };
}
