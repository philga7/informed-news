import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from './accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import { generateAgentToken, hashAgentToken } from '../ingest/agentToken.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import { addAgent } from '../store/postgres/agentStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { SITE_STORY_AGENT } from '../store/postgres/ingestStore.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_TOKEN, testPool } from '../testing/dashboardTestDb.js';

/** Creating and editing stories as the admin (NEWS-522). */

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
  /** Posts one item to ingest as an agent (the test agent by default). */
  agentPost: (item: object, token?: string) => Promise<Sent>;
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
  const agentPost = async (item: object, token = TEST_AGENT_TOKEN): Promise<Sent> => {
    const res = await fetch(`${base}/api/ingest`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(item),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text, cacheControl: null };
  };
  return {
    pool,
    base,
    admin,
    reader,
    agentPost,
    adminCookie: await login(base, { email: admin.email, password: 'secret' }),
    readerCookie: await login(base, { email: reader.email, password: 'secret' }),
  };
}

async function newAgent(pool: Pool, name: string): Promise<{ id: string; token: string }> {
  const token = generateAgentToken();
  const { agent } = await addAgent(pool, { name, tokenHash: hashAgentToken(token) });
  return { id: agent.id, token };
}

const NOT_FOUND = { ok: false, error: 'not found' };
const NEEDS_EMAIL = { ok: false, error: 'sign in with your email to change stories' };

const hub = (id: string, over: object = {}) => ({
  kind: 'story',
  id,
  role: 'hub',
  title: `Story ${id}`,
  status: 'developing',
  nowSummary: 'Talks resume.',
  nowUpdatedAt: '2026-12-18T12:00:00Z',
  ...over,
});

const entry = (id: string, storyId: string) => ({
  kind: 'entry',
  id,
  storyId,
  precision: 'day',
  occurredAt: '2026-12-18',
  headline: 'Update',
  label: 'reported',
});

type Desk = World & {
  runner: { id: string; token: string };
  call: (method: string, path: string, json?: unknown) => Promise<Sent>;
  agentGet: (path: string, token?: string) => Promise<Sent>;
  draft: (over?: object) => Promise<string>;
};

/** The world plus the agent that checks site stories, two categories and the admin's calls. */
async function desk(t: TestContext): Promise<Desk> {
  const w = await world(t);
  const runner = await newAgent(w.pool, SITE_STORY_AGENT);
  await w.pool.query(`INSERT INTO categories (id, name, sort) VALUES ('c-law', 'Law', 1), ('c-gas', 'Gas', 2)`);
  const call = (method: string, path: string, json?: unknown) =>
    send(w.base, method, `/api/admin/stories${path}`, w.adminCookie, json);
  const agentGet = async (path: string, token = runner.token): Promise<Sent> => {
    const res = await fetch(`${w.base}/api/ingest/${path}`, { headers: { authorization: `Bearer ${token}` } });
    const text = await res.text();
    return { status: res.status, body: JSON.parse(text), text, cacheControl: null };
  };
  const draft = async (over: object = {}): Promise<string> => {
    const made = await call('POST', '', { title: 'A new story', status: 'developing', cadence: 'Daily, 9 AM', ...over });
    assert.equal(made.status, 201, made.text);
    return made.body.id as string;
  };
  return { ...w, runner, call, agentGet, draft };
}

const entryForm = (over: object = {}) => ({
  occurredAt: '2026-12-18',
  precision: 'day',
  headline: 'The court ruled',
  label: 'official',
  sources: [{ url: 'https://example.com/a', label: '' }],
  ...over,
});

test('only the admin, signed in by email, creates or edits', async (t) => {
  const d = await desk(t);
  await d.agentPost(hub('s1'));
  for (const [method, path] of [['POST', ''], ['GET', '/s1'], ['PATCH', '/s1'], ['POST', '/s1/publish'], ['POST', '/s1/entries'], ['POST', '/s1/entries/e1/remove']] as const) {
    const body = method === 'GET' ? undefined : {};
    const reader = await send(d.base, method, `/api/admin/stories${path}`, d.readerCookie, body);
    assert.deepEqual([reader.status, reader.body], [404, NOT_FOUND], `${method} ${path}`);
    assert.equal((await send(d.base, method, `/api/admin/stories${path}`, '', body)).status, 401);
  }
  const shared = await login(d.base, { password: 'pw' });
  const refused = await send(d.base, 'PATCH', '/api/admin/stories/s1', shared, { title: 'x' });
  assert.deepEqual([refused.status, refused.body], [403, NEEDS_EMAIL]);
  assert.equal((await send(d.base, 'GET', '/api/admin/stories/s1', shared)).status, 200);
  assert.equal((await d.pool.query(`SELECT title FROM stories WHERE id = 's1'`)).rows[0].title, 'Story s1');
});

test('a draft is seen by the admin alone, off every list, and is not checked', async (t) => {
  const d = await desk(t);
  const id = await d.draft({ categoryIds: ['c-law'], nowSummary: 'Where it stands.', watchInstructions: 'Skip opinion.' });
  const read = await d.call('GET', `/${id}`);
  assert.equal(read.cacheControl, 'private, no-store');
  assert.deepEqual(read.body.story, {
    id, title: 'A new story', role: 'hub', status: 'developing', nowSummary: 'Where it stands.', categoryIds: ['c-law'],
    cadence: 'Daily, 9 AM', watchInstructions: 'Skip opinion.', kept: ['title', 'categories', 'cadence'], draft: true,
    hub: null, agentName: 'Claude runner', nextCheckAt: null, writers: {},
  });
  const list = await d.call('GET', '');
  assert.deepEqual(list.body.counts, { public: 0, draft: 1, private: 0, closed: 0, removed: 0 });
  assert.equal(list.body.stories[0].draft, true);

  assert.equal((await send(d.base, 'GET', `/api/stories/${id}/timeline`, d.readerCookie)).status, 404);
  const page = await send(d.base, 'GET', `/api/stories/${id}/timeline`, d.adminCookie);
  assert.deepEqual([page.status, page.body.draft], [200, true]);
  for (const cookie of [d.adminCookie, d.readerCookie]) {
    assert.ok(!(await send(d.base, 'GET', '/api/stories', cookie)).text.includes(id));
  }
  // The runner may read and write it, no other agent knows it, and no list or due read names it.
  assert.equal((await d.agentGet(`story/${id}`, TEST_AGENT_TOKEN)).status, 404);
  assert.ok(!(await d.agentGet('story')).text.includes(id));
  await d.agentPost(hub(id, { title: 'A new story', cadence: 'Daily, 9 AM', nextCheckAt: '2026-12-01T00:00:00Z' }), d.runner.token);
  assert.equal((await d.call('GET', `/${id}`)).body.story.nextCheckAt, null);
  assert.deepEqual((await d.agentGet('due')).body.items, []);

  for (const [action, body] of [['close', {}], ['reassign', { to: 'x' }], ['check-now', {}], ['skip', {}], ['visibility', { visibility: 'shared' }], ['feature', {}]] as const) {
    assert.equal((await d.call('POST', `/${id}/${action}`, body)).status, 409, action);
  }
});

test('publishing shows the story to everyone and makes it due; publishing twice is refused', async (t) => {
  const d = await desk(t);
  const id = await d.draft();
  assert.equal((await d.call('POST', `/${id}/publish`, {})).status, 200);
  assert.deepEqual([(await d.call('POST', `/${id}/publish`, {})).status], [409]);
  const page = await send(d.base, 'GET', `/api/stories/${id}/timeline`, d.readerCookie);
  assert.deepEqual([page.status, page.body.private, page.body.draft], [200, false, undefined]);
  assert.deepEqual((await d.agentGet('due')).body.items.map((item: { id: string }) => item.id), [id]);

  const unchecked = await d.draft({ cadence: null });
  await d.call('POST', `/${unchecked}/publish`, {});
  assert.equal((await d.call('GET', `/${unchecked}`)).body.story.nextCheckAt, null);
});

test('part of a larger story: the draft becomes its branch when published', async (t) => {
  const d = await desk(t);
  await d.agentPost(hub('big'));
  const id = await d.draft({ hubId: 'big' });
  assert.deepEqual((await d.call('GET', `/${id}`)).body.story.hub, { id: 'big', title: 'Story big' });
  await d.call('POST', `/${id}/publish`, {});
  const story = (await d.agentGet(`story/${id}`)).body.item;
  assert.deepEqual([story.role, story.hubId, story.ownerUserId], ['branch', 'big', null]);

  const branch = await d.call('POST', '', { title: 'x', status: 'active', hubId: id });
  assert.deepEqual([branch.status, branch.body.error], [409, 'the larger story is itself part of another story']);
  const late = await d.draft({ hubId: 'big' });
  await d.call('POST', '/big/remove', { reason: 'merged' });
  const stuck = await d.call('POST', `/${late}/publish`, {});
  assert.equal(stuck.status, 409);
  assert.match(stuck.body.error, /larger story was removed/);
  assert.equal((await d.call('GET', `/${late}`)).body.story.draft, true);
});

test('creating needs the agent that checks site stories', async (t) => {
  const d = await desk(t);
  await d.pool.query('UPDATE agents SET enabled = false WHERE id = $1', [d.runner.id]);
  const off = await d.call('POST', '', { title: 'x', status: 'active' });
  assert.equal(off.status, 409);
  assert.match(off.body.error, /"Claude runner".* is off/);
});

test('a form out of bounds is refused and stores nothing', async (t) => {
  const d = await desk(t);
  const good = { title: 'x', status: 'active' };
  for (const bad of [{ status: 'active' }, { title: ' ', status: 'active' }, { title: 'x' }, { ...good, status: 'closed' },
    { ...good, status: 'odd' }, { ...good, title: 'x'.repeat(301) }, { ...good, watchInstructions: 'x'.repeat(2001) },
    { ...good, cadence: 'x'.repeat(201) }, { ...good, categoryIds: ['nope'] }, { ...good, draft: false }]) {
    assert.equal((await d.call('POST', '', bad)).status, 422, JSON.stringify(bad).slice(0, 80));
  }
  assert.equal((await d.pool.query('SELECT 1 FROM stories')).rowCount, 0);
});

test('an edit changes only what it sends, and the changed title, categories and schedule stay over a re-post', async (t) => {
  const d = await desk(t);
  const post = { cadence: 'Daily, 9 AM', nextCheckAt: '2027-02-01T14:00:00Z', categoryIds: ['c-gas'] };
  await d.agentPost(hub('s1', post));
  // The page sent an unchanged title: it is not kept.
  await d.call('PATCH', '/s1', { title: 'Story s1', watchInstructions: 'Bill numbers.' });
  assert.deepEqual((await d.call('GET', '/s1')).body.story.kept, []);

  const edited = await d.call('PATCH', '/s1', { title: 'My title', cadence: 'Weekly, Mondays 9 AM', categoryIds: ['c-law'] });
  assert.equal(edited.body.outcome, 'updated');
  assert.deepEqual(edited.body.story.kept, ['title', 'categories', 'cadence']);
  assert.equal(edited.body.story.nextCheckAt, '2027-02-01T14:00:00.000Z');
  assert.equal(edited.body.story.nowSummary, 'Talks resume.');

  const again = await d.agentPost(hub('s1', { ...post, status: 'active', nowSummary: 'New line.' }));
  assert.deepEqual([again.status, again.body.fieldsKept], [200, ['title', 'cadence', 'categories']]);
  const story = (await d.call('GET', '/s1')).body.story;
  assert.deepEqual(
    [story.title, story.cadence, story.categoryIds, story.status, story.nowSummary, story.watchInstructions],
    ['My title', 'Weekly, Mondays 9 AM', ['c-law'], 'active', 'New line.', 'Bill numbers.'],
  );
  // A post that agrees with the admin has nothing kept.
  const agrees = await d.agentPost(hub('s1', { title: 'My title', cadence: 'Weekly, Mondays 9 AM', status: 'active', nowSummary: 'New line.' }));
  assert.equal(agrees.body.fieldsKept, undefined);
});

test('no checks sticks: a re-post cannot schedule one, and a schedule set again starts at once', async (t) => {
  const d = await desk(t);
  await d.agentPost(hub('s1', { cadence: 'Daily, 9 AM', nextCheckAt: '2027-02-01T14:00:00Z' }));
  assert.equal((await d.call('PATCH', '/s1', { cadence: null })).body.story.nextCheckAt, null);
  await d.agentPost(hub('s1', { cadence: 'Daily, 9 AM', nextCheckAt: '2027-02-02T14:00:00Z' }));
  assert.deepEqual((await d.agentGet('due', TEST_AGENT_TOKEN)).body.items, []);
  assert.equal((await d.call('GET', '/s1')).body.story.nextCheckAt, null);
  await d.call('PATCH', '/s1', { cadence: 'Daily, 9 AM' });
  assert.equal((await d.agentGet('due', TEST_AGENT_TOKEN)).body.items.length, 1);
});

test('a closed, private or removed story', async (t) => {
  const d = await desk(t);
  await d.agentPost(hub('shut'));
  await d.call('POST', '/shut/close', {});
  assert.equal((await d.call('PATCH', '/shut', { status: 'active' })).status, 409);
  assert.equal((await d.call('PATCH', '/shut', { nowSummary: '' })).status, 409);
  const fixed = await d.call('PATCH', '/shut', { title: 'Better', cadence: 'Daily, 9 AM' });
  assert.deepEqual([fixed.status, fixed.body.story.status, fixed.body.story.nextCheckAt], [200, 'closed', null]);

  await d.agentPost(hub('mine', { ownerUserId: d.reader.id }));
  await d.agentPost(hub('gone'));
  await d.call('POST', '/gone/remove', { reason: 'x' });
  for (const id of ['mine', 'gone']) {
    assert.equal((await d.call('PATCH', `/${id}`, { title: 'x' })).status, 409, id);
    assert.equal((await d.call('GET', `/${id}`)).status, 409, id);
    assert.equal((await d.call('POST', `/${id}/entries`, entryForm())).status, 409, id);
  }
  assert.equal((await d.call('PATCH', '/nope', { title: 'x' })).status, 404);
});

test("entries: add, correct an agent's, and remove one, on a shared story and on a draft", async (t) => {
  const d = await desk(t);
  await d.agentPost(hub('s1'));
  await d.agentPost({ ...entry('e1', 's1') });
  const corrected = await d.call('POST', '/s1/entries', entryForm({ corrects: 'e1' }));
  assert.equal(corrected.status, 201, corrected.text);
  const story = (await d.call('GET', '/s1')).body.story;
  assert.deepEqual(story.writers, { e1: 'Test agent', [corrected.body.id]: 'admin' });

  assert.equal((await d.call('POST', '/s1/entries/e1/remove', { reason: ' ' })).status, 422);
  const removed = await d.call('POST', '/s1/entries/e1/remove', { reason: 'Wrong story' });
  assert.deepEqual([removed.status, removed.body.outcome], [200, 'removed']);
  const row = (await d.pool.query(`SELECT removed_by_user_id, removed_reason FROM story_entries WHERE id = 'e1'`)).rows[0];
  assert.deepEqual(row, { removed_by_user_id: d.admin.id, removed_reason: 'Wrong story' });
  await d.agentPost(hub('s2'));
  assert.equal((await d.call('POST', `/s2/entries/${corrected.body.id}/remove`, { reason: 'x' })).status, 404);

  const id = await d.draft();
  const first = await d.call('POST', `/${id}/entries`, entryForm());
  assert.equal(first.status, 201, first.text);
  assert.equal((await d.call('POST', `/${id}/entries`, entryForm({ corrects: first.body.id }))).status, 201);
  // The reader's own route does not open the admin's draft either.
  assert.equal((await send(d.base, 'POST', `/api/my-stories/${id}/entries`, d.readerCookie, entryForm())).status, 404);
});

test('the watch instructions go to the Claude runner, beside the item, and to no one else', async (t) => {
  const d = await desk(t);
  // Another agent's story: that agent never gets them, and the runner does.
  await d.agentPost(hub('s1'));
  assert.equal('watchInstructions' in (await d.agentGet('story/s1')).body, false);
  await d.call('PATCH', '/s1', { watchInstructions: 'Bill numbers.' });
  const runner = (await d.agentGet('story/s1', d.runner.token)).body;
  // A private note leaves the story's writer as it was.
  assert.equal((await d.pool.query(`SELECT written_by_user_id FROM stories WHERE id = 's1'`)).rows[0].written_by_user_id, null);
  assert.equal(runner.watchInstructions, 'Bill numbers.');
  assert.ok(!JSON.stringify(runner.item).includes('Bill numbers.'));
  assert.ok(!(await d.agentGet('story/s1', TEST_AGENT_TOKEN)).text.includes('Bill numbers.'));
  for (const cookie of [d.readerCookie, d.adminCookie]) {
    assert.ok(!(await send(d.base, 'GET', '/api/stories/s1/timeline', cookie)).text.includes('Bill numbers.'));
  }
});

test('a schedule the admin set is not ended by a post that has no next check; closing ends it', async (t) => {
  const d = await desk(t);
  await d.agentPost(hub('s1'));
  const due = (await d.call('PATCH', '/s1', { cadence: 'Daily, 9 AM' })).body.story.nextCheckAt;
  assert.ok(due);
  await d.agentPost(hub('s1', { nowSummary: 'New line.' }));
  assert.equal((await d.call('GET', '/s1')).body.story.nextCheckAt, due);
  await d.agentPost(hub('s1', { status: 'closed', nowSummary: 'Done.' }));
  assert.equal((await d.call('GET', '/s1')).body.story.nextCheckAt, null);
});

test("a correction keeps what the form can't show of an agent's entry", async (t) => {
  const d = await desk(t);
  await d.agentPost(hub('s1', { sources: [{ id: 'src1', title: 'Court calendar', outlet: 'The court' }] }));
  const posted = await d.agentPost({
    kind: 'entry', id: 'e1', storyId: 's1', precision: 'time', occurredAt: '2026-12-07T14:00:20Z', occurredUntil: '2026-12-07T18:00:00Z',
    headline: 'Hearing', label: 'official', sources: [{ sourceId: 'src1', label: 'The court' }], tags: [{ slug: 'scotus', name: 'Supreme Court' }],
  });
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  const fixed = {
    precision: 'time', occurredAt: '2026-12-07T14:00:00.000Z', headline: 'Hearing held', label: 'official', body: null, changes: [],
    tags: ['Supreme Court', 'New one'], sources: [{ url: '', label: 'The court' }], corrects: 'e1',
  };
  const made = await d.call('POST', '/s1/entries', fixed);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const item = (await d.agentGet(`entry/${made.body.id}`, TEST_AGENT_TOKEN)).body.item;
  assert.equal(new Date(item.occurredUntil).toISOString(), '2026-12-07T18:00:00.000Z');
  assert.deepEqual([...item.tags].sort(), ['new-one', 'scotus']);
  assert.deepEqual(item.sources.map((source: { sourceId: string | null }) => source.sourceId), ['src1']);
  // Without an entry to correct, a source still needs a link.
  assert.equal((await d.call('POST', '/s1/entries', { ...fixed, corrects: null })).status, 422);
});

test("a discarded draft's page no longer offers to publish it, and a draft's entries stay off the admin's Sources", async (t) => {
  const d = await desk(t);
  const id = await d.draft();
  const entry = { ...entryForm(), sources: [{ url: 'https://only-in-the-draft.example/x', label: 'Draft Gazette' }] };
  assert.equal((await d.call('POST', `/${id}/entries`, entry)).status, 201);
  assert.ok(!(await send(d.base, 'GET', '/api/sources', d.adminCookie)).text.includes('Draft Gazette'));
  await d.call('POST', `/${id}/remove`, { reason: 'Draft discarded' });
  assert.equal('draft' in (await send(d.base, 'GET', `/api/stories/${id}/timeline`, d.adminCookie)).body, false);
});

test('a story no agent has claimed is refused in words', async (t) => {
  const d = await desk(t);
  await d.pool.query(`INSERT INTO stories (id, role, title, status) VALUES ('old', 'hub', 'Old', 'active')`);
  const answer = await d.call('PATCH', '/old', { title: 'x' });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /claim it/);
});
