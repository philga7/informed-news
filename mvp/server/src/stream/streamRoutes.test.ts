import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_TOKEN, testPool } from '../testing/dashboardTestDb.js';
import { changeKindOf, changePayload, createChangeFeed, parseChangePayload } from './changeFeed.js';

/** NEWS-384: GET /api/stream and the NOTIFY after an ingest write. */

const saved = {
  SESSION_SECRET: process.env.SESSION_SECRET,
  MVP_PASSWORD: process.env.MVP_PASSWORD,
  MVP_PASSWORD_HASH: process.env.MVP_PASSWORD_HASH,
  INFORMED_NEWS_CHANGE_CHANNEL: process.env.INFORMED_NEWS_CHANGE_CHANNEL,
};
/** This file's own channel: other test files post to the shared database at the same time. */
const CHANNEL = `informed_news_changes_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

before(async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.INFORMED_NEWS_CHANGE_CHANNEL = CHANNEL;
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  // Require the database, as the other store tests do. Do not skip the file.
  const pool = testPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  await pool.end();
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/**
 * One cleanup per test, in order: streams, then the server, then the scratch schema. The pool
 * cannot end while the stream's LISTEN client is still out.
 */
const cleanups = new WeakMap<TestContext, Array<() => Promise<void> | void>>();
function onCleanup(t: TestContext, step: () => Promise<void> | void, first = false): void {
  let steps = cleanups.get(t);
  if (!steps) {
    steps = [];
    cleanups.set(t, steps);
    const list = steps;
    t.after(async () => {
      for (const run of list) await run();
    });
  }
  if (first) steps.unshift(step);
  else steps.push(step);
}

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  onCleanup(t, async () => {
    // The listener goes back to the pool once its last stream closes.
    const start = Date.now();
    while (pool.totalCount > pool.idleCount && Date.now() - start < 2_000) await new Promise((r) => setTimeout(r, 20));
    await drop();
  });
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

function ingest(pool: Pool | null): IngestConfig {
  return { pool, ready: async () => undefined };
}

async function serve(t: TestContext, deps: CreateAppDeps): Promise<string> {
  const app = createApp(deps);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  onCleanup(
    t,
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
    true,
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function login(base: string): Promise<string> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'pw' }),
  });
  assert.equal(resp.status, 200, await resp.text());
  return resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; ');
}

type Stream = {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: () => string;
  ended: () => boolean;
  waitFor: (pattern: RegExp, timeoutMs?: number) => Promise<string>;
  close: () => void;
};

/** Opens the stream with a raw request, so each chunk is seen as it arrives. */
function openStream(t: TestContext, base: string, cookie = ''): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const req = http.get(`${base}/api/stream`, { headers: cookie ? { cookie } : {} }, (res) => {
      let body = '';
      let done = false;
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      res.on('end', () => {
        done = true;
      });
      const stream: Stream = {
        status: res.statusCode ?? 0,
        headers: res.headers,
        text: () => body,
        ended: () => done,
        async waitFor(pattern, timeoutMs = 3_000) {
          const start = Date.now();
          while (Date.now() - start < timeoutMs) {
            const match = pattern.exec(body);
            if (match) return match[0];
            await new Promise((r) => setTimeout(r, 20));
          }
          throw new Error(`timed out waiting for ${pattern}; got ${JSON.stringify(body)}`);
        },
        close: () => req.destroy(),
      };
      onCleanup(t, () => void req.destroy(), true);
      resolve(stream);
    });
    req.on('error', (error) => {
      if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(error);
    });
  });
}

async function post(base: string, body: unknown, path = ''): Promise<number> {
  const resp = await fetch(`${base}/api/ingest${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  await resp.text();
  return resp.status;
}

/** Fixed for the file, so a re-post is the same item. */
const AT = new Date(Date.now() - 60_000).toISOString();

const breaking = (id: string, headline = 'Secret headline text') => ({
  kind: 'breaking',
  id,
  occurredAt: AT,
  headline,
  label: 'reported',
});

test('the stream is signed-in only: 401 with no session', async (t) => {
  const base = await serve(t, { ingest: ingest(null) });
  const resp = await fetch(`${base}/api/stream`);
  assert.equal(resp.status, 401);
});

test('the stream answers 503 when there is no database', async (t) => {
  const base = await serve(t, { ingest: ingest(null) });
  const cookie = await login(base);
  const resp = await fetch(`${base}/api/stream`, { headers: { cookie } });
  assert.equal(resp.status, 503);
});

test('the stream opens with event-stream headers, a first comment and unbuffered output', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  const stream = await openStream(t, base, await login(base));
  assert.equal(stream.status, 200);
  assert.match(String(stream.headers['content-type']), /^text\/event-stream/);
  assert.equal(stream.headers['x-accel-buffering'], 'no');
  assert.match(String(stream.headers['cache-control']), /no-cache/);
  assert.match(String(stream.headers['cache-control']), /no-transform/);
  assert.equal(stream.headers['content-encoding'], undefined);
  await stream.waitFor(/^: connected\n\n/);
});

test('an ingest post sends one change event naming only its kind, with no content', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  const stream = await openStream(t, base, await login(base));
  await stream.waitFor(/: connected/);
  // Give the listener a moment to LISTEN before the write.
  await new Promise((r) => setTimeout(r, 150));
  const started = Date.now();
  assert.equal(await post(base, breaking('b-1')), 201);
  const event = await stream.waitFor(/event: change\ndata: (.*)\n\n/);
  assert.ok(Date.now() - started < 1_000, 'the event arrives within about a second');
  assert.equal(event, 'event: change\ndata: {"kinds":["breaking"]}\n\n');
  assert.doesNotMatch(stream.text(), /Secret headline|b-1/);
});

test('a batch sends one event with each kind that changed; an unchanged re-post sends none', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  const stream = await openStream(t, base, await login(base));
  await stream.waitFor(/: connected/);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await post(base, breaking('b-2')), 201);
  await stream.waitFor(/"kinds":\["breaking"\]/);
  const before = stream.text().length;
  assert.equal(await post(base, breaking('b-2')), 200);
  assert.equal(
    await post(base, {
      items: [
        breaking('b-2'),
        { kind: 'cfp_item', id: 'c-1', roundupAt: AT, topic: 'Iran', title: 'CFP text', sourceName: 'AP' },
      ],
    }),
    200,
  );
  const next = await stream.waitFor(/event: change\ndata: \{"kinds":\["cfp"\]\}\n\n/);
  assert.ok(next);
  // Only the batch's event came after the first one: the unchanged re-post sent nothing.
  assert.equal(stream.text().slice(before).match(/event: change/g)?.length, 1);
});

test('a removal sends a change event for the removed kind', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool) });
  assert.equal(await post(base, breaking('b-3')), 201);
  const stream = await openStream(t, base, await login(base));
  await stream.waitFor(/: connected/);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await post(base, { reason: 'duplicate' }, '/breaking/b-3/remove'), 200);
  await stream.waitFor(/event: change\ndata: \{"kinds":\["breaking"\]\}\n\n/);
});

test('keep-alive comments go out on an idle stream', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool), stream: { keepAliveMs: 50 } });
  const stream = await openStream(t, base, await login(base));
  await stream.waitFor(/(: keep-alive\n\n[\s\S]*){2}/);
});

test('the stream says bye and closes at its age limit, so the next connect checks the session again', async (t) => {
  const pool = await scratch(t);
  const base = await serve(t, { ingest: ingest(pool), stream: { maxAgeMs: 150 } });
  const stream = await openStream(t, base, await login(base));
  await stream.waitFor(/event: bye\n/);
  const start = Date.now();
  while (!stream.ended() && Date.now() - start < 2_000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(stream.ended(), true);
});

test('the change feed holds its LISTEN connection only while someone listens', async (t) => {
  const pool = await scratch(t);
  const feed = createChangeFeed(pool, { warn: () => undefined });
  onCleanup(t, () => feed.close(), true);
  const got: string[][] = [];
  const off = feed.subscribe((kinds) => got.push(kinds));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(feed.size(), 1);
  await pool.query('SELECT pg_notify($1, $2)', [CHANNEL, changePayload(['morning'])]);
  // A payload that is not ours is ignored.
  await pool.query('SELECT pg_notify($1, $2)', [CHANNEL, '{"headline":"x"}']);
  const start = Date.now();
  while (got.length === 0 && Date.now() - start < 2_000) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got, [['morning']]);
  off();
  assert.equal(feed.size(), 0);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(pool.totalCount - pool.idleCount, 0, 'the listener went back to the pool');
});

test('payloads carry kinds only', () => {
  assert.equal(changePayload(['cfp', 'breaking', 'cfp']), '{"kinds":["breaking","cfp"]}');
  assert.deepEqual(parseChangePayload('{"kinds":["entry","story"]}'), ['entry', 'story']);
  assert.equal(parseChangePayload('{"kinds":["secret"]}'), null);
  assert.equal(parseChangePayload('{"kinds":[]}'), null);
  assert.equal(parseChangePayload('not json'), null);
  assert.equal(changeKindOf('cfp_day_note'), 'cfp');
  assert.equal(changeKindOf('artifact'), 'story');
  assert.equal(changeKindOf('agent'), null);
});

test('a page that subscribes while the last one is leaving still gets events', async (t) => {
  const pool = await scratch(t);
  const feed = createChangeFeed(pool, { warn: () => undefined });
  onCleanup(t, () => feed.close(), true);
  const got: string[][] = [];
  const offA = feed.subscribe(() => undefined);
  offA();
  const offB = feed.subscribe((kinds) => got.push(kinds));
  onCleanup(t, () => offB(), true);
  await new Promise((r) => setTimeout(r, 200));
  await pool.query('SELECT pg_notify($1, $2)', [CHANNEL, changePayload(['entry'])]);
  const start = Date.now();
  while (got.length === 0 && Date.now() - start < 2_000) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got, [['entry']]);
});

test('after the listener loses its connection, it listens again and tells pages to read everything', async (t) => {
  const pool = await scratch(t);
  const feed = createChangeFeed(pool, { warn: () => undefined, retryMs: [50] });
  onCleanup(t, () => feed.close(), true);
  const got: string[][] = [];
  const off = feed.subscribe((kinds) => got.push(kinds));
  onCleanup(t, () => off(), true);
  await new Promise((r) => setTimeout(r, 200));
  // End the listener's backend, as a Postgres restart would.
  await pool.query(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query = 'LISTEN ' || $1 AND pid <> pg_backend_pid()",
    [CHANNEL],
  );
  const start = Date.now();
  while (got.length === 0 && Date.now() - start < 3_000) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got, [['breaking', 'cfp', 'entry', 'morning', 'story']]);
  await pool.query('SELECT pg_notify($1, $2)', [CHANNEL, changePayload(['story'])]);
  while (got.length < 2 && Date.now() - start < 5_000) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got.at(-1), ['story']);
});
