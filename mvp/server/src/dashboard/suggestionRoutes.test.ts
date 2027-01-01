import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import { generateAgentToken, hashAgentToken } from '../ingest/agentToken.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { addAgent } from '../store/postgres/agentStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { SITE_STORY_AGENT } from '../store/postgres/ingestStore.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, testPool } from '../testing/dashboardTestDb.js';

/** Readers suggest stories, and the admin answers (NEWS-522). */

const saved = {
  SESSION_SECRET: process.env.SESSION_SECRET,
  MVP_PASSWORD: process.env.MVP_PASSWORD,
  MVP_PASSWORD_HASH: process.env.MVP_PASSWORD_HASH,
};

let passwordHash: string;

before(async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  const pool = testPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  await pool.end();
  passwordHash = await hashPassword('secret');
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

async function serve(t: TestContext, deps: CreateAppDeps): Promise<string> {
  const app = createApp(deps);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return `http://127.0.0.1:${(address as AddressInfo).port}`;
}

function ingest(pool: Pool): IngestConfig {
  return { pool, ready: async () => undefined };
}

async function login(base: string, body: { password: string; email?: string }): Promise<string> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  await resp.text();
  assert.equal(resp.status, 200);
  return resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; ');
}

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, { email: `${name}-${randomUUID()}@example.com`, displayName: name, passwordHash });
}

type Sent = { status: number; body: any; text: string; cacheControl: string | null };

async function send(base: string, method: string, path: string, cookie: string, json?: unknown): Promise<Sent> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text, cacheControl: res.headers.get('cache-control') };
}

type World = {
  pool: Pool;
  base: string;
  adminCookie: string;
  readerCookie: string;
  admin: UserRecord;
  reader: UserRecord;
};

async function world(t: TestContext): Promise<World> {
  const pool = await scratch(t);
  const admin = await user(pool, 'admin');
  const reader = await user(pool, 'Riley');
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, { OPERATOR_EMAIL: admin.email }),
    operatorEmail: admin.email,
  });
  return {
    pool,
    base,
    admin,
    reader,
    adminCookie: await login(base, { email: admin.email, password: 'secret' }),
    readerCookie: await login(base, { email: reader.email, password: 'secret' }),
  };
}


type Queue = World & {
  suggest: (over?: object, cookie?: string) => Promise<Sent>;
  own: () => Promise<any>;
  queue: () => Promise<any>;
  admin$: (path: string, json: unknown) => Promise<Sent>;
  draft: (suggestionId: string) => Promise<Sent>;
};

async function queue(t: TestContext): Promise<Queue> {
  const w = await world(t);
  await addAgent(w.pool, { name: SITE_STORY_AGENT, tokenHash: hashAgentToken(generateAgentToken()) });
  const admin$ = (path: string, json: unknown) => send(w.base, 'POST', `/api/admin/${path}`, w.adminCookie, json);
  return {
    ...w,
    admin$,
    suggest: (over = {}, cookie = w.readerCookie) => send(w.base, 'POST', '/api/suggestions', cookie, { subject: 'The compact', ...over }),
    own: async () => (await send(w.base, 'GET', '/api/suggestions', w.readerCookie)).body.suggestions,
    queue: async () => (await send(w.base, 'GET', '/api/admin/suggestions', w.adminCookie)).body,
    draft: (suggestionId) => admin$('stories', { title: 'The compact', status: 'developing', suggestionId }),
  };
}

test('a reader sends a suggestion, sees it waiting, and takes it back', async (t) => {
  const d = await queue(t);
  const sent = await d.suggest({ subject: '  The   compact ', reason: 'It changes elections.', link: 'https://example.com/a b' });
  assert.equal(sent.status, 201, sent.text);
  const [row] = await d.own();
  assert.deepEqual(
    [row.subject, row.reason, row.link, row.state, row.note, row.storyId],
    ['The compact', 'It changes elections.', 'https://example.com/a%20b', 'waiting', null, null],
  );
  const admin = await d.queue();
  assert.deepEqual(admin.counts, { waiting: 1, added: 0, declined: 0 });
  assert.deepEqual([admin.suggestions[0].from, admin.suggestions[0].draftId], ['Riley', null]);

  // Another account neither sees it nor takes it back.
  assert.deepEqual((await send(d.base, 'GET', '/api/suggestions', d.adminCookie)).body.suggestions, []);
  assert.equal((await send(d.base, 'POST', `/api/suggestions/${sent.body.id}/take-back`, d.adminCookie, {})).status, 404);
  assert.equal((await send(d.base, 'POST', `/api/suggestions/${sent.body.id}/take-back`, d.readerCookie, {})).status, 200);
  assert.deepEqual(await d.own(), []);
});

test('three can wait at a time, also when sent at once', async (t) => {
  const d = await queue(t);
  const statuses = (await Promise.all([1, 2, 3, 4, 5].map((n) => d.suggest({ subject: `S${n}` })))).map((sent) => sent.status);
  assert.deepEqual(statuses.sort(), [201, 201, 201, 409, 409]);
  const [first] = await d.own();
  await d.admin$(`suggestions/${first.id}/decline`, {});
  assert.equal((await d.suggest()).status, 201);
  const full = await d.suggest();
  assert.match(full.body.error, /3 suggestions waiting/);
});

test('declining answers the reader, with the note when there is one, once', async (t) => {
  const d = await queue(t);
  const { id } = (await d.suggest()).body;
  assert.equal((await d.admin$(`suggestions/${id}/decline`, { note: ' Covered already. ' })).status, 200);
  const [row] = await d.own();
  assert.deepEqual([row.state, row.note, row.answeredAt !== null], ['declined', 'Covered already.', true]);
  assert.equal((await d.admin$(`suggestions/${id}/decline`, {})).status, 409);
  assert.equal((await d.draft(id)).status, 409);
  assert.equal((await send(d.base, 'POST', `/api/suggestions/${id}/take-back`, d.readerCookie, {})).status, 409);
  assert.equal((await d.admin$('suggestions/nope/decline', {})).status, 404);
});

test('approving makes a draft; the reader sees Added only once it is published', async (t) => {
  const d = await queue(t);
  const { id } = (await d.suggest()).body;
  const story = (await d.draft(id)).body.id as string;
  const [waiting] = await d.own();
  assert.deepEqual([waiting.state, waiting.storyId], ['waiting', null]);
  assert.ok(!JSON.stringify(waiting).includes(story));
  assert.equal((await d.queue()).suggestions[0].draftId, story);
  const again = await d.draft(id);
  assert.deepEqual([again.status, again.body.error], [409, 'a draft was already made from this suggestion']);
  assert.match((await d.admin$(`suggestions/${id}/decline`, {})).body.error, /publish or discard it first/);

  assert.equal((await d.admin$(`stories/${story}/publish`, {})).status, 200);
  const [added] = await d.own();
  assert.deepEqual([added.state, added.storyId], ['added', story]);
  assert.deepEqual((await d.queue()).counts, { waiting: 0, added: 1, declined: 0 });
  // Once the story is removed there is nothing to open.
  await d.admin$(`stories/${story}/remove`, { reason: 'merged' });
  assert.deepEqual([(await d.own())[0].state, (await d.own())[0].storyId], ['added', null]);
});

test('a discarded draft frees its suggestion, and one taken back leaves the draft', async (t) => {
  const d = await queue(t);
  const { id } = (await d.suggest()).body;
  const first = (await d.draft(id)).body.id;
  await d.admin$(`stories/${first}/remove`, { reason: 'Draft discarded' });
  assert.equal((await d.queue()).suggestions[0].draftId, null);
  const second = (await d.draft(id)).body.id;
  assert.equal((await send(d.base, 'POST', `/api/suggestions/${id}/take-back`, d.readerCookie, {})).status, 200);
  assert.equal((await d.admin$(`stories/${second}/publish`, {})).status, 200);
  const gone = await d.draft(id);
  assert.deepEqual([gone.status, gone.body.error], [409, 'the suggestion was taken back']);
  assert.equal((await d.pool.query('SELECT 1 FROM stories')).rowCount, 2);
});

test('a form out of bounds is refused; the queue is the admin’s alone', async (t) => {
  const d = await queue(t);
  for (const bad of [{ subject: ' ' }, { subject: 7 }, { subject: 'a\0b' }, { subject: 'x'.repeat(201) }, { reason: 'x'.repeat(1001) },
    { link: 'javascript:alert(1)' }, { link: 'example.com' }, { link: `https://e.com/${'x'.repeat(2000)}` }, { state: 'added' }]) {
    assert.equal((await d.suggest(bad)).status, 422, JSON.stringify(bad).slice(0, 60));
  }
  const { id } = (await d.suggest()).body;
  assert.equal((await d.admin$(`suggestions/${id}/decline`, { note: 'x'.repeat(501) })).status, 422);
  for (const [method, path, json] of [['GET', '', undefined], ['POST', `/${id}/decline`, {}]] as const) {
    assert.equal((await send(d.base, method, `/api/admin/suggestions${path}`, d.readerCookie, json)).status, 404);
    assert.equal((await send(d.base, method, `/api/admin/suggestions${path}`, '', json)).status, 401);
  }
  const shared = await login(d.base, { password: 'pw' });
  assert.equal((await send(d.base, 'GET', '/api/suggestions', shared)).status, 403);
  assert.equal((await d.suggest({}, shared)).status, 403);
  assert.equal((await send(d.base, 'GET', '/api/admin/suggestions', shared)).status, 200);
  assert.equal((await send(d.base, 'POST', `/api/admin/suggestions/${id}/decline`, shared, {})).status, 403);
});

test('a decline or a second approve that waits for a first approve sees its draft', async (t) => {
  const d = await queue(t);
  const { id } = (await d.suggest()).body;
  const story = (await d.admin$('stories', { title: 'Made meanwhile', status: 'developing' })).body.id as string;
  await d.pool.query('UPDATE stories SET draft = false WHERE id = $1', [story]);
  const first = await d.pool.connect();
  try {
    await first.query('BEGIN');
    await first.query('SELECT 1 FROM story_suggestions WHERE id = $1 FOR UPDATE', [id]);
    await first.query('UPDATE stories SET draft = true WHERE id = $1', [story]);
    await first.query('UPDATE story_suggestions SET story_id = $2 WHERE id = $1', [id, story]);
    const waiting = [d.admin$(`suggestions/${id}/decline`, {}), d.draft(id)];
    for (;;) {
      const held = await d.pool.query(
        `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FROM story_suggestions WHERE id = $1 FOR UPDATE'`,
      );
      if ((held.rowCount ?? 0) >= 2) break;
      await new Promise((done) => setTimeout(done, 20));
    }
    await first.query('COMMIT');
    assert.deepEqual((await Promise.all(waiting)).map((answer) => answer.status), [409, 409]);
  } finally {
    first.release();
  }
});
