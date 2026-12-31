import bcrypt from 'bcryptjs';

/**
 * Preloaded by `npm test` (`--import ./src/testing/fastBcrypt.ts`). The app hashes passwords at
 * cost 12, about 0.3 s of CPU each, and every app a test starts makes one. Here a hash is made at
 * bcrypt's lowest cost instead, so it is still a real bcrypt hash that `compare` checks.
 * Not used by app code: the server never loads this file.
 *
 * It still guards the real cost: a call that asks for less than 12 throws, so lowering the app's
 * cost fails the tests.
 */
export const REQUIRED_COST = 12;
const TEST_COST = 4;

// Once per process, also when this file loads under two module URLs: a second wrapper would hand
// the first one the test cost, and it would throw.
const PATCHED = Symbol.for('informed-news.fastBcrypt');
const marked = bcrypt as typeof bcrypt & { [PATCHED]?: true };
const hash = bcrypt.hash.bind(bcrypt);

if (!marked[PATCHED]) bcrypt.hash = ((password: string, cost: number) => {
  if (typeof cost !== 'number' || cost < REQUIRED_COST) {
    throw new Error(`bcrypt cost must be at least ${REQUIRED_COST}, got ${String(cost)}`);
  }
  return hash(password, TEST_COST);
}) as typeof bcrypt.hash;
marked[PATCHED] = true;
