import { parseArgs } from 'node:util';
import type { Pool } from 'pg';
import { generatePassword, hashPassword, MIN_PASSWORD_LENGTH } from '../auth/accounts.js';
import { seedFollowReadPlaces } from '../store/postgres/readMarkerStore.js';
import {
  createUser,
  disableUser,
  enableUser,
  findUserByEmail,
  listUsers,
  setUserPasswordHash,
} from '../store/postgres/userStore.js';
import { usageHeader } from './usage.js';

/**
 * Operator commands for invite-only accounts (NEWS-254):
 *
 *   add --email <email> --name <display name> [--password-stdin]
 *   list
 *   disable --email <email>
 *   enable --email <email>
 *   set-password --email <email> [--password-stdin]
 *   seed-follow-places [--email <email>]   (NEWS-468, run once after deploying NEWS-449)
 *
 * Without --password-stdin a password is generated and printed once.
 */

export type UsersCliIo = {
  out: (line: string) => void;
  err: (line: string) => void;
  /** The whole of standard input, for --password-stdin. */
  readStdin: () => Promise<string>;
  /** Defaults to bcrypt; tests pass a fast stand-in. */
  hash?: (password: string) => Promise<string>;
  /** Defaults to 18 random bytes, base64url. */
  generatePassword?: () => string;
};

export const USERS_USAGE = [
  ...usageHeader('users'),
  '  add --email <email> --name <display name> [--password-stdin]',
  '  list    (id, email, display name, status, created; the id is the ownerUserId for a private story)',
  '  disable --email <email>',
  '  enable --email <email>',
  '  set-password --email <email> [--password-stdin]',
  '  seed-follow-places [--email <email>]   (once: followed stories with no read place start with their latest 3 entries new)',
  'Without --password-stdin a password is generated and printed once.',
  'In the container, --password-stdin also needs docker exec -i.',
  'set-password signs out every session made with the old password.',
  'enable lets a disabled account sign in again with the password it had.',
].join('\n');


class UsageError extends Error {}

async function choosePassword(
  fromStdin: boolean,
  io: UsersCliIo,
): Promise<{ password: string; generated: boolean }> {
  if (!fromStdin) {
    const generate = io.generatePassword ?? generatePassword;
    return { password: generate(), generated: true };
  }
  // One trailing newline is what `echo` or a heredoc adds; it is not part of it.
  const password = (await io.readStdin()).replace(/\r?\n$/, '');
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new UsageError(`a password needs at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  return { password, generated: false };
}

function required(value: string | undefined, flag: string): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) throw new UsageError(`${flag} is required`);
  return trimmed;
}

/** Runs one command. Returns the process exit code. */
export async function runUsersCli(argv: string[], pool: Pool, io: UsersCliIo): Promise<number> {
  const hash = io.hash ?? hashPassword;
  try {
    const [command, ...rest] = argv;
    const { values } = parseArgs({
      args: rest,
      options: {
        email: { type: 'string' },
        name: { type: 'string' },
        'password-stdin': { type: 'boolean', default: false },
      },
      strict: true,
    });
    switch (command) {
      case 'add': {
        const email = required(values.email, '--email');
        const name = required(values.name, '--name');
        const { password, generated } = await choosePassword(values['password-stdin'] === true, io);
        const user = await createUser(pool, {
          email,
          displayName: name,
          passwordHash: await hash(password),
        });
        io.out(`Added ${user.email} (${user.displayName}), id ${user.id}`);
        if (generated) io.out(`Password (shown once): ${password}`);
        return 0;
      }
      case 'list': {
        const users = await listUsers(pool);
        if (users.length === 0) io.out('No accounts.');
        for (const user of users) {
          const status = user.disabledAt === null ? 'active' : `disabled ${user.disabledAt}`;
          io.out(`${user.id}\t${user.email}\t${user.displayName}\t${status}\tcreated ${user.createdAt}`);
        }
        return 0;
      }
      case 'disable': {
        const email = required(values.email, '--email');
        const user = await findUserByEmail(pool, email);
        if (!user) {
          io.err(`No account for ${email}`);
          return 1;
        }
        const disabled = await disableUser(pool, user.id);
        io.out(`Disabled ${user.email} at ${disabled?.disabledAt ?? 'unknown time'}`);
        return 0;
      }
      case 'enable': {
        const email = required(values.email, '--email');
        const user = await findUserByEmail(pool, email);
        if (!user) {
          io.err(`No account for ${email}`);
          return 1;
        }
        await enableUser(pool, user.id);
        io.out(`Enabled ${user.email}`);
        return 0;
      }
      case 'set-password': {
        const email = required(values.email, '--email');
        const user = await findUserByEmail(pool, email);
        if (!user) {
          io.err(`No account for ${email}`);
          return 1;
        }
        const { password, generated } = await choosePassword(values['password-stdin'] === true, io);
        await setUserPasswordHash(pool, user.id, await hash(password));
        io.out(`Set a new password for ${user.email}`);
        if (generated) io.out(`Password (shown once): ${password}`);
        return 0;
      }
      case 'seed-follow-places': {
        let userId: string | undefined;
        let scope = 'all accounts';
        if (values.email !== undefined) {
          const email = required(values.email, '--email');
          const user = await findUserByEmail(pool, email);
          if (!user) {
            io.err(`No account for ${email}`);
            return 1;
          }
          userId = user.id;
          scope = user.email;
        }
        const { checked, seeded } = await seedFollowReadPlaces(pool, { userId });
        io.out(`Set a read place on ${seeded} of ${checked} followed stories with none (${scope})`);
        return 0;
      }
      default:
        throw new UsageError(command ? `unknown command ${command}` : 'a command is required');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(message);
    if (error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      io.err(USERS_USAGE);
      return 2;
    }
    return 1;
  }
}
