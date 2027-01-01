import { clearQaSamples, seedQaSamples } from '../services/qaSeed.js';
import { assertInstanceDatabase, readNewsInstance } from '../store/postgres/instanceGuard.js';
import { usageHeader } from './usage.js';

/** Operator command for QA's sample stories (NEWS-351; docs/RUNBOOK.md "Sample stories"). */

export const QA_SEED_USAGE = [
  ...usageHeader('qa-seed'),
  '  seed',
  '  clear',
  'seed puts sample stories on the first two followed topics, replacing any already there. They drop off the topic pages after two days.',
  'clear removes the samples, with their read marks, Likes and Not relevants.',
  'Both run only where INFORMED_NEWS_INSTANCE=qa. Neither calls a provider.',
].join('\n');

/** Throws unless the env says QA. Unset means live. The port can't tell: both containers listen on 3001. */
function assertQa(env: NodeJS.ProcessEnv): void {
  if (readNewsInstance(env) !== 'qa') throw new Error('this is not QA (INFORMED_NEWS_INSTANCE is not qa)');
  const database = env.POSTGRES_DB?.trim();
  if (database) assertInstanceDatabase('qa', database);
}

/** Runs one command. Returns the process exit code. */
export async function runQaSeedCli(
  argv: string[],
  env: NodeJS.ProcessEnv,
  io: { out: (line: string) => void; err: (line: string) => void },
  now: Date = new Date(),
): Promise<number> {
  const [command] = argv;
  if (argv.length !== 1 || (command !== 'seed' && command !== 'clear')) {
    io.err(QA_SEED_USAGE);
    return 2;
  }
  try {
    assertQa(env);
  } catch (error) {
    io.err(`qa-seed refused: ${error instanceof Error ? error.message : String(error)}. Nothing was changed.`);
    return 1;
  }
  try {
    if (command === 'clear') {
      const { articles, feedback } = await clearQaSamples();
      io.out(`Removed ${articles} sample articles and ${feedback} Like or Not relevant.`);
      return 0;
    }
    const { topics, kept, filtered, hidden } = await seedQaSamples(now);
    if (hidden.length > 0) {
      io.err(`Seeded, but only ${kept - hidden.length} of ${kept} sample stories show. This site's mute rules or undesired topics hide: ${hidden.join('; ')}.`);
      io.err('Remove the rule on Edit topics, then run seed again.');
      return 1;
    }
    io.out(`Seeded ${kept} sample stories and ${filtered} filtered ones on ${topics.join(' and ')}.`);
    return 0;
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
