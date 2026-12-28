import type { Pool } from 'pg';
import { readVectorStatus } from '../embed/vectorStore.js';
import { usageHeader } from './usage.js';

/** Operator command for the embed worker (NEWS-481; docs/RUNBOOK.md, Embed worker). It changes nothing. */

export const VECTORS_USAGE = [
  ...usageHeader('vectors'),
  '  status',
  'status counts the items that have a vector and those waiting, and names the oldest one waiting.',
].join('\n');

const NAMES = { entry: 'Story entries', breaking: 'Breaking items', cfp_item: 'CFP items' } as const;

/** Runs one command. Returns the process exit code. */
export async function runVectorsCli(
  argv: string[],
  pool: Pool,
  io: { out: (line: string) => void; err: (line: string) => void },
): Promise<number> {
  if (argv.length !== 1 || argv[0] !== 'status') {
    io.err(VECTORS_USAGE);
    return 2;
  }
  const status = await readVectorStatus(pool);
  if (!status.pgvector) io.out('pgvector is not installed in this database, so the embed worker stays off.');
  for (const { kind, done, waiting } of status.kinds) {
    io.out(`${NAMES[kind]}: ${done} with a vector, ${waiting} waiting`);
  }
  const { oldest } = status;
  io.out(oldest ? `Oldest waiting: ${oldest.kind} ${oldest.id}, dated ${oldest.at}` : 'Nothing is waiting.');
  return 0;
}
