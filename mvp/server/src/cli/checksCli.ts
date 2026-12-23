import { parseArgs } from 'node:util';
import type { Pool } from 'pg';
import { closeStory, listScheduledChecks, reassignStory, setNextCheck } from '../store/postgres/dueChecks.js';
import { operatorCommand, usageHeader } from './usage.js';

/**
 * Operator commands for story checks (NEWS-400; docs/INGEST.md, Due checks):
 *
 *   list
 *   now <story id>
 *   skip <story id>
 *   close <story id> [--summary "…"]
 *   reassign <story id> --to <agent name> [--dry-run] [--reason "…"]
 *
 * None of them changes who wrote the story. reassign (NEWS-411) changes which
 * agent the story belongs to: its creator.
 */

export type ChecksCliIo = {
  out: (line: string) => void;
  err: (line: string) => void;
  /** Defaults to the clock; tests pass a fixed time. */
  now?: () => Date;
};

export const CHECKS_USAGE = [
  ...usageHeader('checks'),
  '  list',
  '  now <story id>',
  '  skip <story id>',
  '  close <story id> [--summary "final summary"]',
  '  reassign <story id> --to <agent name> [--dry-run] [--reason "why"]',
  'list prints each story with a next check: id, next check, last check, agent, state, title.',
  'now makes the story due at once; skip clears its next check until an agent sets one.',
  'close closes the story (NEWS-404): its final summary is --summary, or its NOW line.',
  "reassign hands the story, and the branches its creator made, to another agent (NEWS-411).",
].join('\n');

/** How to give a story its first agent (NEWS-501). */
const CLAIM = operatorCommand('agents', 'claim --name <name>');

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
      options: {
        summary: { type: 'string' },
        to: { type: 'string' },
        reason: { type: 'string' },
        'dry-run': { type: 'boolean' },
      },
      strict: true,
      allowPositionals: true,
    });
    if (command !== 'close' && values.summary !== undefined) throw new UsageError('--summary goes with close');
    if (command !== 'reassign') {
      for (const flag of ['to', 'reason', 'dry-run'] as const) {
        if (values[flag] !== undefined) throw new UsageError(`--${flag} goes with reassign`);
      }
    }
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
      case 'reassign': {
        const id = oneId(positionals);
        const to = values.to?.trim();
        if (!to) throw new UsageError('--to <agent name> is required');
        const reason = values.reason === undefined ? null : values.reason.trim().replace(/\s+/g, ' ');
        if (reason === '') throw new UsageError('--reason must not be blank');
        const dryRun = values['dry-run'] === true;
        const outcome = await reassignStory(pool, { storyId: id, toAgent: to, reason, dryRun });
        switch (outcome.result) {
          case 'missing':
            io.err(`No story ${id}`);
            return 1;
          case 'removed':
            io.err(`Story ${id} was removed`);
            return 1;
          case 'unknown-agent':
            io.err(`No agent named ${to}`);
            return 1;
          case 'disabled-agent':
            io.err(`Agent ${to} is disabled`);
            return 1;
          case 'user-created':
            io.err(`Story ${id} was created by a user; only an agent's story can be reassigned`);
            return 1;
          case 'no-creator':
            io.err(`Story ${id} has no creator; claim it for an agent first (${CLAIM.repo}; in the container: ${CLAIM.container})`);
            return 1;
          case 'already-owned':
            io.out(`${outcome.id} is already owned by ${outcome.owner.name}`);
            return 0;
          case 'reassigned': {
            for (const story of outcome.moved) {
              const entries = story.entries.map((e) => `${e.writer} ${e.count}`).join(', ') || 'none';
              io.out(
                [
                  story.id,
                  `from ${outcome.from.name}`,
                  `to ${outcome.to.name}`,
                  `next ${story.nextCheckAt ?? 'none'}`,
                  `entries ${entries}`,
                ].join('\t'),
              );
            }
            for (const branch of outcome.skipped) io.out(`${branch.id}\tskipped: ${branch.why}`);
            const count = `${outcome.moved.length} ${outcome.moved.length === 1 ? 'story' : 'stories'}`;
            const pair = `from ${outcome.from.name} to ${outcome.to.name}`;
            io.out(outcome.dryRun ? `Dry run: would reassign ${count} ${pair}; nothing changed` : `Reassigned ${count} ${pair}`);
            return 0;
          }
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
