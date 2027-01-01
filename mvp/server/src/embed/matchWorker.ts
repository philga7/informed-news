import type { IngestConfig } from '../ingest/openIngest.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';
import { matchableKinds } from './itemKinds.js';
import { linkMatches } from './storyMatches.js';

/**
 * Links items to stories once a minute (NEWS-534; storyMatches.ts). It works from the vectors
 * already stored, so it needs no model server. Each kind is switched on by name in MATCH_KINDS,
 * after Phil has read the links it would make (docs/RUNBOOK.md, Story matching). A kind that is
 * not named gets no links, and links it already has do not show.
 */

export const MATCH_CHECK_MS = 60_000;

type Log = (message: string) => void;

/** Retired with CFP (NEWS-567). A server's env may still name it, and that must not turn the other kinds off. */
const RETIRED_KIND = 'cfp_item';

/** The kinds MATCH_KINDS names, such as `breaking`. A name that can't be matched turns matching off. */
export function openMatchKinds(env: NodeJS.ProcessEnv, log: Log = (message) => console.log(message)): string[] {
  const named = [...new Set((env.MATCH_KINDS ?? '').split(',').map((name) => name.trim()).filter(Boolean))];
  const names = named.filter((name) => name !== RETIRED_KIND);
  if (names.length < named.length) log(`Story matching: ${RETIRED_KIND} in MATCH_KINDS is ignored, CFP is retired`);
  const known = matchableKinds();
  const wrong = names.filter((name) => !known.includes(name));
  if (wrong.length > 0) {
    log(`Story matching off (MATCH_KINDS has ${wrong.join(', ')}; it takes ${known.join(', ')})`);
    return [];
  }
  log(names.length > 0 ? `Story matching on (${names.join(', ')})` : 'Story matching off (MATCH_KINDS names no kind)');
  return names;
}

/** One pass at a time. Never throws; an outage is one log line, not one a minute. */
export function createMatchPass(deps: { ready: () => Promise<void>; link: () => Promise<number | null>; log: Log }): () => Promise<void> {
  let running = false;
  let problem: string | null = null;
  return async () => {
    if (running) return;
    running = true;
    let found: string | null = null;
    try {
      await deps.ready();
      const made = await deps.link();
      if (made === null) found = 'there are no vectors in this database';
      else if (made > 0) deps.log(`Story matching: linked ${made} ${made === 1 ? 'item' : 'items'}`);
    } catch (error) {
      // Never a database message, which can carry values.
      found = `database or network error ${pgErrorCode(error) ?? 'with no code'}`;
    } finally {
      running = false;
    }
    if (found !== null && found !== problem) deps.log(`Story matching: waiting (${found}); tries again every minute`);
    if (found === null && problem !== null) deps.log('Story matching: working again');
    problem = found;
  };
}

/** Starts matching for these kinds. Returns whether it is running. */
export function startMatchWorker(on: readonly string[], ingest: IngestConfig, log: Log = (message) => console.log(message)): boolean {
  const { pool } = ingest;
  if (on.length === 0 || pool === null) return false;
  const pass = createMatchPass({ ready: ingest.ready, link: () => linkMatches(pool, on, new Date()), log });
  void pass();
  setInterval(() => void pass(), MATCH_CHECK_MS).unref();
  return true;
}
