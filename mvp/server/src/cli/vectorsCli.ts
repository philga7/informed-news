import type { Pool } from 'pg';
import { MATCH_DAYS, previewMatches } from '../embed/storyMatches.js';
import { readVectorStatus } from '../embed/vectorStore.js';
import { usageHeader } from './usage.js';

/** Operator command for the embed worker and story matching (NEWS-481, NEWS-534; docs/RUNBOOK.md). It changes nothing. */

export const VECTORS_USAGE = [
  ...usageHeader('vectors'),
  '  status',
  '  matches [--days <1 to 365>]',
  'status counts the items that have a vector and those waiting, and names the oldest one waiting.',
  `matches lists the story links the site would make, from items dated in the last ${MATCH_DAYS} days (what it looks at) or more.`,
].join('\n');

const NAMES = { entry: 'Story entries', breaking: 'Breaking items', cfp_item: 'CFP items' } as const;

const oneLine = (text: string | null) => (text ?? '(no headline)').replace(/\s+/g, ' ').trim();
const day = (at: Date) => at.toISOString().slice(0, 10);

/** The days asked for, or null when the words after `matches` are not understood. */
function matchDays(rest: string[]): number | null {
  if (rest.length === 0) return MATCH_DAYS;
  const [flag, value] = rest;
  if (rest.length !== 2 || flag !== '--days' || !/^\d{1,3}$/.test(value ?? '')) return null;
  const days = Number(value);
  return days >= 1 && days <= 365 ? days : null;
}

async function printMatches(pool: Pool, days: number, out: (line: string) => void): Promise<void> {
  const preview = await previewMatches(pool, days, new Date());
  if (preview === null) {
    out('There are no vectors in this database, so nothing can be matched.');
    return;
  }
  out(`Links the site would make, from items dated in the last ${days} days. Nothing is changed.`);
  for (const { kind, label, items } of preview.checked) {
    const matches = preview.matches.filter((match) => match.kind === kind);
    out(`${label} (${kind}): ${matches.length} of ${items} items`);
    for (const match of matches) {
      out(`  ${match.distance.toFixed(3)} | ${day(match.at)} | ${match.id} | ${oneLine(match.title)}`);
      out(`        -> ${oneLine(match.storyTitle)} | ${day(match.entryAt)} | ${oneLine(match.headline)}`);
    }
  }
}

/** Runs one command. Returns the process exit code. */
export async function runVectorsCli(
  argv: string[],
  pool: Pool,
  io: { out: (line: string) => void; err: (line: string) => void },
): Promise<number> {
  const days = argv[0] === 'matches' ? matchDays(argv.slice(1)) : null;
  if (days !== null) {
    await printMatches(pool, days, io.out);
    return 0;
  }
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
