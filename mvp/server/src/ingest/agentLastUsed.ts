import type { Pool } from 'pg';
import { recordAgentUse } from '../store/postgres/agentStore.js';
import { pgErrorCode } from '../store/postgres/storeSupport.js';

/**
 * Records when agents' tokens were last used (NEWS-277), beside the requests:
 * the returned function never waits and never throws. One write runs at a time,
 * so a slow or stuck database costs the pool one connection at most, however
 * many requests come in. An agent that calls again while a write is running gets
 * another write after it, so its time is never older than its last call.
 */
export function createAgentUseRecorder(pool: Pool, warn: (message: string) => void): (agentId: string) => void {
  return createUseRecorder(
    (agentId) => recordAgentUse(pool, agentId),
    (what) => warn(`Ingest: an agent's last-used time was not recorded (${what})`),
  );
}

/** The same for anything with a last-used time (NEWS-544: assistant keys). `failed` is told what the error is. */
export function createUseRecorder(record: (id: string) => Promise<void>, failed: (what: string) => void): (id: string) => void {
  const waiting = new Set<string>();
  let running = false;

  async function drain(): Promise<void> {
    // A Set's loop also visits ids added while it runs.
    for (const id of waiting) {
      waiting.delete(id);
      try {
        await record(id);
      } catch (error) {
        // Only what the error is, never its text: a driver message can carry values.
        failed(pgErrorCode(error) ?? (error instanceof Error ? error.name : typeof error));
      }
    }
    running = false;
  }

  return (id) => {
    waiting.add(id);
    if (running) return;
    running = true;
    void drain();
  };
}
