import { parseArgs } from 'node:util';
import type { Pool } from 'pg';
import { closeStory, listScheduledChecks, setNextCheck } from '../store/postgres/dueChecks.js';

/**
 * Operator commands for story checks (NEWS-400; docs/INGEST.md, Due checks):
 *
 *   list
 *   now <story id>
 *   skip <story id>
 *   close <story id> [--summary "…"]
 *
 * None of them changes who wrote the story.
 */

export type ChecksCliIo = {
  out: (line: string) => void;
  err: (line: string) => void;
  /** Defaults to the clock; tests pass a fixed time. */
  now?: () => Date;
};

export const CHECKS_USAGE = [
  'Usage: npm run checks --prefix mvp/server -- <command>',
  '  list',
  '  now <story id>',
  '  skip <story id>',
  '  close <story id> [--summary "final summary"]',
  'list prints each story with a next check: id, next check, last check, agent, state, title.',
  'now makes the story due at once; skip clears its next check until an agent sets one.',
  'close closes the story (NEWS-404): its final summary is --summary, or its NOW line.',
].join('\n');

class UsageError extends Error {}

function oneId(ids: string[]): string {
  if (ids.length !== 1 || !ids[0]?.trim()) throw new UsageError('one story id is required');
  return ids[0].trim();
}

/** Runs one command. Returns the process exit code. */
export async function runChecksCli(argv: string[], pool: Pool, io: ChecksCliIo): Promise<number> {
  const clock = io.now ?? (() => new Date());
  try {
    const [command, ...rest] = argv;
    const { positionals, values } = parseArgs({
      args: rest,
      options: { summary: { type: 'string' } },
      strict: true,
      allowPositionals: true,
    });
    if (command !== 'close' && values.summary !== undefined) throw new UsageError('--summary goes with close');
    switch (command) {
      case 'list': {
        if (positionals.length > 0) throw new UsageError('list takes no arguments');
        const checks = await listScheduledChecks(pool, clock());
        if (checks.length === 0) io.out('No stories have a next check.');
        for (const check of checks) {
          io.out(
            [
              check.id,
              check.nextCheckAt,
              `last ${check.lastCheckedAt ?? 'never'}`,
              check.agentName ?? 'no agent',
              check.state,
              check.title.replace(/\s+/g, ' '),
            ].join('\t'),
          );
        }
        return 0;
      }
      case 'now':
      case 'skip': {
        const id = oneId(positionals);
        const outcome = await setNextCheck(pool, id, command === 'now' ? clock() : null);
        if (outcome.result === 'missing') {
          io.err(`No story ${id}`);
          return 1;
        }
        if (outcome.result === 'removed') {
          io.err(`Story ${id} was removed`);
          return 1;
        }
        if (outcome.result === 'closed') {
          io.err(`Story ${id} is closed; re-post it with an open status to check it again`);
          return 1;
        }
        if (command === 'skip' && outcome.isClosed) {
          io.out(`${id} is closed; it has no next check`);
        } else if (command === 'skip') {
          io.out(`${id} has no next check; it is not checked until an agent sets one`);
        } else {
          io.out(`${id} is due now`);
          if (!outcome.hasAgent) io.out(`${id} has no agent, so no agent will check it`);
        }
        return 0;
      }
      case 'close': {
        const id = oneId(positionals);
        const given = values.summary === undefined ? null : values.summary.trim().replace(/\s+/g, ' ');
        if (given === '') throw new UsageError('--summary must not be blank');
        const outcome = await closeStory(pool, id, given);
        switch (outcome.result) {
          case 'missing':
            io.err(`No story ${id}`);
            return 1;
          case 'removed':
            io.err(`Story ${id} was removed`);
            return 1;
          case 'no-summary':
            io.err(`Story ${id} has no NOW line: pass --summary "…"`);
            return 1;
          case 'closed':
            io.out(outcome.summaryGiven ? `${id} is closed with the summary given` : `${id} is closed; its final summary is its NOW line`);
            return 0;
        }
        return 1;
      }
      default:
        throw new UsageError(command ? `unknown command ${command}` : 'a command is required');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(message);
    if (error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      io.err(CHECKS_USAGE);
      return 2;
    }
    return 1;
  }
}
