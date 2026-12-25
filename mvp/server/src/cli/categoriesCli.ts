import { parseArgs } from 'node:util';
import type { Pool } from 'pg';
import { CATEGORY_ID, addCategory, listCategories, normalizeCategoryName } from '../store/postgres/categoryStore.js';
import { ID_MAX } from '../store/postgres/storeSupport.js';
import { usageHeader } from './usage.js';

/**
 * Operator commands for story categories (NEWS-406; docs/RUNBOOK.md):
 *
 *   list
 *   add <id> <name> [--sort N]
 *
 * The seed (World plus the committed topics) is added on start; these cover
 * the rest. There is no rename or delete.
 */

export type CategoriesCliIo = {
  out: (line: string) => void;
  err: (line: string) => void;
};

export const CATEGORIES_USAGE = [
  ...usageHeader('categories'),
  '  list',
  '  add <id> <name> [--sort N]',
  'list prints each category: id, name, sort.',
  `add creates one; the id is lowercase-hyphenated, up to ${ID_MAX} characters, and without --sort it goes last.`,
].join('\n');

class UsageError extends Error {}

/** Runs one command. Returns the process exit code. */
export async function runCategoriesCli(argv: string[], pool: Pool, io: CategoriesCliIo): Promise<number> {
  try {
    const [command, ...rest] = argv;
    const { positionals, values } = parseArgs({
      args: rest,
      options: { sort: { type: 'string' } },
      strict: true,
      allowPositionals: true,
    });
    switch (command) {
      case 'list': {
        if (positionals.length > 0 || values.sort !== undefined) throw new UsageError('list takes no arguments');
        const rows = await listCategories(pool);
        if (rows.length === 0) io.out('No categories.');
        for (const row of rows) io.out(`${row.id}\t${row.name}\t${row.sort}`);
        return 0;
      }
      case 'add': {
        if (positionals.length !== 2) throw new UsageError('add takes an id and a name');
        const id = positionals[0]!.trim();
        const name = normalizeCategoryName(positionals[1]!);
        // Before the shape check, so a huge id is never echoed back.
        if (id.length > ID_MAX) throw new UsageError(`id is longer than ${ID_MAX} characters`);
        if (!CATEGORY_ID.test(id)) throw new UsageError(`id ${id} must be lowercase letters and digits joined by hyphens`);
        if (!name) throw new UsageError('name must not be blank');
        let sort: number | undefined;
        if (values.sort !== undefined) {
          if (!/^\d+$/.test(values.sort) || !Number.isSafeInteger(Number(values.sort))) {
            throw new UsageError('--sort must be a whole number, 0 or more');
          }
          sort = Number(values.sort);
        }
        const outcome = await addCategory(pool, { id, name, sort });
        if (outcome.result === 'id-taken') {
          io.err(`a category with id ${id} already exists`);
          return 1;
        }
        if (outcome.result === 'name-taken') {
          io.err(`a category named ${name} already exists`);
          return 1;
        }
        const { category } = outcome;
        io.out(`Added category ${category.id} (${category.name}), sort ${category.sort}`);
        return 0;
      }
      default:
        throw new UsageError(command ? `unknown command ${command}` : 'a command is required');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(message);
    if (error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      io.err(CATEGORIES_USAGE);
      return 2;
    }
    return 1;
  }
}
