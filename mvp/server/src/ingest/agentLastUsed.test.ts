import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import express from 'express';
import type { Pool } from 'pg';
import { runAgentsCli } from '../cli/agentsCli.js';
import { addAgent, disableAgent, listAgents, recordAgentUse, setAgentTokenHash } from '../store/postgres/agentStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { scratchSchemaPool } from '../testing/dashboardTestDb.js';
import { generateAgentToken, hashAgentToken } from './agentToken.js';
import { createIngestRouter } from './ingestRoutes.js';

/** NEWS-277: when each agent's token was last used, recorded on ingest and shown by `agents list`. */

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  return pool;
}

async function newAgent(pool: Pool, name: string): Promise<{ id: string; token: string }> {
  const token = generateAgentToken();
  const { agent } = await addAgent(pool, { name, tokenHash: hashAgentToken(token) });
  return { id: agent.id, token };
}

type Call = (path: string, token: string, json?: unknown) => Promise<number>;

async function serve(t: TestContext, pool: Pool, warnings: string[] = []): Promise<Call> {
  const router = createIngestRouter(
    { pool, ready: () => Promise.resolve() },
    { warn: (message) => warnings.push(message), log: () => undefined },
  );
  const server = express().use('/api/ingest', router).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ingest`;
  return async (path, token, json) => {
    const res = await fetch(`${base}${path}`, {
      method: json === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: json === undefined ? null : JSON.stringify(json),
      signal: AbortSignal.timeout(10_000),
    });
    await res.arrayBuffer();
    return res.status;
  };
}

const story = () => ({ kind: 'story', id: `story:${randomUUID()}`, role: 'hub', title: 'Title', status: 'developing' });

async function lastUsed(pool: Pool, id: string): Promise<string | null> {
  const found = (await listAgents(pool)).find((agent) => agent.id === id);
  assert.ok(found);
  return found.lastUsedAt;
}

async function dbNow(pool: Pool): Promise<string> {
  return (await pool.query<{ t: Date }>('SELECT clock_timestamp() AS t')).rows[0]!.t.toISOString();
}

async function until(done: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 10_000;
  while (!(await done())) {
    assert.ok(Date.now() < end, `timed out waiting: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** The time is written beside the request, so it can land just after the answer. */
async function usedSince(pool: Pool, id: string, since: string): Promise<string> {
  let at: string | null = null;
  await until(async () => (at = await lastUsed(pool, id)) !== null && at >= since, `last used at or after ${since}`);
  return at as unknown as string;
}

const isRecord = (args: unknown[]): boolean => JSON.stringify(args[0]).includes('last_used_at');

/** The same pool, with the last-used write answered by `onRecord`. */
function withRecord(pool: Pool, onRecord: () => Promise<unknown>): Pool {
  return new Proxy(pool, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      if (key !== 'query') return value.bind(target);
      return (...args: unknown[]) => (isRecord(args) ? onRecord() : value.apply(target, args));
    },
  });
}

test('list says never for an unused agent, then the time of its last ingest call, and prints no token or hash', async (t) => {
  const pool = await scratch(t);
  const call = await serve(t, pool);
  const agent = await newAgent(pool, 'Grok Bot');
  const list = async (): Promise<string> => {
    const lines: string[] = [];
    assert.equal(await runAgentsCli(['list'], pool, { out: (l) => lines.push(l), err: (l) => lines.push(l) }), 0);
    assert.equal(lines.length, 1);
    const line = lines[0] ?? '';
    assert.ok(!line.includes(agent.token) && !line.includes(hashAgentToken(agent.token)));
    return line;
  };
  assert.match(await list(), /\tGrok Bot\tenabled\tcreated \S+Z\tlast used never$/);

  const before = await dbNow(pool);
  assert.equal(await call('', agent.token, story()), 201);
  await usedSince(pool, agent.id, before);
  const shown = /\tlast used (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)$/.exec(await list())?.[1];
  assert.ok(shown !== undefined && shown >= before, `${shown} is at or after ${before}`);
});

test('every authenticated call counts, a read or a refused post too', async (t) => {
  const pool = await scratch(t);
  const call = await serve(t, pool);
  const agent = await newAgent(pool, 'Grok Bot');
  for (const [path, json, status] of [
    ['/story', undefined, 200],
    ['/due', undefined, 200],
    ['/story/nope', undefined, 404],
    ['', { kind: 'story' }, 422],
  ] as const) {
    const before = await dbNow(pool);
    assert.equal(await call(path, agent.token, json), status);
    await usedSince(pool, agent.id, before);
  }
});

test('a 401 neither sets nor changes the time: unknown, disabled or rotated token', async (t) => {
  const pool = await scratch(t);
  const call = await serve(t, pool);
  const never = await newAgent(pool, 'Never');
  const off = await newAgent(pool, 'Off');
  const rotated = await newAgent(pool, 'Rotated');
  const other = await newAgent(pool, 'Other');
  const old = '2026-12-01T00:00:00.000Z';
  await pool.query('UPDATE agents SET last_used_at = $1 WHERE id = ANY($2)', [old, [off.id, rotated.id]]);
  await disableAgent(pool, never.id);
  await disableAgent(pool, off.id);
  await setAgentTokenHash(pool, rotated.id, hashAgentToken(generateAgentToken()));
  for (const token of [never.token, off.token, rotated.token, generateAgentToken(), 'wrong']) {
    assert.equal(await call('/story', token), 401);
    assert.equal(await call('', token, story()), 401);
  }
  // Times are written one at a time, in order, so once this one lands no earlier write is waiting.
  const before = await dbNow(pool);
  assert.equal(await call('/story', other.token), 200);
  await usedSince(pool, other.id, before);
  assert.equal(await lastUsed(pool, never.id), null);
  assert.equal(await lastUsed(pool, off.id), old);
  assert.equal(await lastUsed(pool, rotated.id), old);
});

test('the time never goes back, and a write that lands after a disable changes nothing', async (t) => {
  const pool = await scratch(t);
  const agent = await newAgent(pool, 'Grok Bot');
  const later = '2999-01-01T00:00:00.000Z';
  await pool.query('UPDATE agents SET last_used_at = $1', [later]);
  await recordAgentUse(pool, agent.id);
  assert.equal(await lastUsed(pool, agent.id), later);

  await pool.query('UPDATE agents SET last_used_at = NULL');
  await disableAgent(pool, agent.id);
  await recordAgentUse(pool, agent.id);
  assert.equal(await lastUsed(pool, agent.id), null);
  assert.equal((await listAgents(pool))[0]?.enabled, false);
});

test('a locked agent row is skipped, not waited for', async (t) => {
  const pool = await scratch(t);
  const agent = await newAgent(pool, 'Grok Bot');
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM agents WHERE id = $1 FOR NO KEY UPDATE', [agent.id]);
    const started = Date.now();
    await recordAgentUse(pool, agent.id);
    assert.ok(Date.now() - started < 1_000, 'did not wait for the lock');
    assert.equal(await lastUsed(pool, agent.id), null);
  } finally {
    await holder.query('ROLLBACK');
    holder.release();
  }
  await recordAgentUse(pool, agent.id);
  assert.notEqual(await lastUsed(pool, agent.id), null);
});

test('a write stuck behind a table lock is given up', async (t) => {
  const pool = await scratch(t);
  const agent = await newAgent(pool, 'Weather');
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('LOCK TABLE agents IN SHARE MODE');
    await assert.rejects(recordAgentUse(pool, agent.id, 200), /timeout/i);
  } finally {
    await holder.query('ROLLBACK');
    holder.release();
  }
});

test('a failed write leaves the request as it was and logs only the error code', async (t) => {
  const pool = await scratch(t);
  const agent = await newAgent(pool, 'Grok Bot');
  const warnings: string[] = [];
  let fails = 0;
  const call = await serve(
    t,
    withRecord(pool, () => {
      fails += 1;
      return Promise.reject(Object.assign(new Error('secret driver text'), { code: '53100' }));
    }),
    warnings,
  );
  assert.equal(await call('', agent.token, story()), 201);
  assert.equal(await call('/story', agent.token), 200);
  await until(() => fails === 2 && warnings.length === 2, 'both failed writes');
  assert.deepEqual([...new Set(warnings)], ['Ingest: an agent\'s last-used time was not recorded (53100)']);
});

test('a write that hangs holds up no request, and only one is ever waiting; the calls it held back are recorded after', async (t) => {
  const pool = await scratch(t);
  const agent = await newAgent(pool, 'Grok Bot');
  const other = await newAgent(pool, 'Other');
  let writes = 0;
  let release = (): void => undefined;
  const hung = new Promise<void>((resolve) => (release = resolve));
  const call = await serve(
    t,
    withRecord(pool, async () => {
      writes += 1;
      await hung;
    }),
  );
  for (let i = 0; i < 12; i += 1) {
    assert.equal(await call('', agent.token, story()), 201);
    assert.equal(await call('/story', other.token), 200);
  }
  assert.equal(writes, 1);
  release();
  // Then one write for each agent, however many calls were waiting.
  await until(() => writes === 3, 'the held-back writes');
  assert.equal(await call('/story', agent.token), 200);
  await until(() => writes === 4, 'the next call');
});
