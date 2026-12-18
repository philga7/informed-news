import type { Pool } from 'pg';
import { generatePassword, hashPassword } from './accounts.js';
import { createUser, readUser, setUserPasswordHash, type UserRecord } from '../store/postgres/userStore.js';

/**
 * How an account gets its first password and a new one (NEWS-451). The admin
 * routes go through this seam, so Supabase Auth (NEWS-424) can replace create
 * and reset later without changing the routes' shape. Disable, enable and the
 * list key on the account, not the password, and stay on the user store.
 */
export type IssuedAccount = {
  user: UserRecord;
  /** Shown once to the admin, never stored. The store keeps only its hash. */
  password: string;
};

export interface AccountIssuer {
  /** Throws a DashboardStoreError for bad input or a taken email. */
  create(input: { email: string; displayName: string }): Promise<IssuedAccount>;
  /** A new password for the account; null when there is no such account. */
  resetPassword(id: string): Promise<IssuedAccount | null>;
}

/** The local issuer: a generated password, kept as a bcrypt hash in Postgres. */
export function createLocalAccountIssuer(
  pool: Pool,
  options: { hash?: (password: string) => Promise<string>; generate?: () => string } = {},
): AccountIssuer {
  const hash = options.hash ?? hashPassword;
  const generate = options.generate ?? generatePassword;
  return {
    async create({ email, displayName }) {
      const password = generate();
      const user = await createUser(pool, { email, displayName, passwordHash: await hash(password) });
      return { user, password };
    },
    async resetPassword(id) {
      const password = generate();
      // Hash first: a lost race with a delete then finds no row and returns null.
      const changed = await setUserPasswordHash(pool, id, await hash(password));
      if (!changed) return null;
      const user = await readUser(pool, id);
      return user ? { user, password } : null;
    },
  };
}
