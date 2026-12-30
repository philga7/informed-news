import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Pool } from 'pg';
import { createApp, type CreateAppDeps } from '../app.js';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { attachEntryArtifacts, putArtifact } from '../store/postgres/artifactStore.js';
import { createStory, createStoryEntry, ensureDashboardSchema, type StoryEntryInput, type StoryInput } from '../store/postgres/dashboardStore.js';
import { setFollowState } from '../store/postgres/followStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import { addEntryTag, createStoryDate, createStoryPanel, createStoryTag } from '../store/postgres/storyDetailStore.js';
import { inTransaction } from '../store/postgres/storeSupport.js';
import { createUser, disableUser, enableUser } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER } from '../testing/dashboardTestDb.js';
import { BAD_KEYS_PER_MINUTE, REQUESTS_PER_MINUTE } from './mcpRoutes.js';

/** Read-only story access for AI assistants (NEWS-544): the keys, who may use them, and the four tools. */

const OPERATOR = 'operator@example.com';
const SITE = 'https://news.example.com';
const NOW = new Date('2026-12-30T15:00:00Z');
const SETTINGS = ['SESSION_SECRET', 'MVP_PASSWORD', 'MVP_PASSWORD_HASH', 'CORS_ORIGINS', 'ASSISTANT_ACCESS'] as const;
const saved = new Map(SETTINGS.map((name) => [name, process.env[name]]));
let passwordHash: string;

before(async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'site-pw';
  process.env.CORS_ORIGINS = `${SITE}/, https://other.example.com`;
  delete process.env.MVP_PASSWORD_HASH;
  delete process.env.ASSISTANT_ACCESS;
  passwordHash = await hashPassword('secret');
});

after(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

type Site = { base: string; pool: Pool; operatorId: string; clock: { ms: number } };

async function site(t: TestContext, deps: CreateAppDeps = {}): Promise<Site> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  const operator = await createUser(pool, { email: OPERATOR, displayName: 'Operator', passwordHash });
  const clock = { ms: 0 };
  const app = createApp({
    ingest: { pool, ready: async () => undefined },
    accounts: createAccounts(pool, { OPERATOR_EMAIL: OPERATOR }),
    operatorEmail: OPERATOR,
    now: () => NOW,
    assistantClock: () => clock.ms,
    ...deps,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, pool, operatorId: operator.id, clock };
}

type Answer = { status: number; body: Record<string, unknown>; headers: Headers };

async function send(url: string, method: string, headers: Record<string, string> = {}, body?: unknown): Promise<Answer> {
  const response = await fetch(url, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  const json = text.startsWith('{') ? (JSON.parse(text) as Record<string, unknown>) : { text };
  return { status: response.status, body: json, headers: response.headers };
}

async function login(base: string, body: object = { email: OPERATOR, password: 'secret' }): Promise<{ cookie: string }> {
  const answer = await send(`${base}/api/login`, 'POST', {}, body);
  assert.equal(answer.status, 200);
  return { cookie: answer.headers.getSetCookie().map((part) => part.split(';')[0]).join('; ') };
}

const KEYS = '/api/me/assistant-keys';

async function makeKey(base: string, session?: { cookie: string }): Promise<{ id: string; secret: string }> {
  const made = await send(`${base}${KEYS}`, 'POST', session ?? (await login(base)), { name: 'My laptop' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return { id: (made.body.key as { id: string }).id, secret: made.body.secret as string };
}

const PING = { jsonrpc: '2.0', id: 1, method: 'ping' };
const ACCEPT = { accept: 'application/json, text/event-stream' };
const ping = (base: string, secret: string) =>
  send(`${base}/mcp`, 'POST', { ...ACCEPT, authorization: `Bearer ${secret}` }, PING);

async function connect(t: TestContext, base: string, secret: string, mode: 'legacy' | 'auto' = 'auto'): Promise<Client> {
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${secret}` } },
    }),
  );
  t.after(() => client.close());
  return client;
}

// The answers are read as loosely as an assistant reads them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

async function use(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Loose> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { text: string }[])[0]?.text ?? '';
  return result.isError ? { error: text } : JSON.parse(text);
}

const story = (pool: Pool, id: string, more: Partial<StoryInput> = {}) =>
  createStory(pool, TEST_WRITER, { id, role: 'hub', hubId: null, title: `Story ${id}`, status: 'active', ...more });

/** An entry, with the time the site received it (null for one stored before it kept that). */
async function entry(pool: Pool, storyId: string, id: string, receivedAt: string | null, more: Partial<StoryEntryInput> = {}) {
  await createStoryEntry(pool, TEST_WRITER, {
    id,
    storyId,
    occurredAt: '2026-12-29T12:00:00Z',
    precision: 'time',
    headline: `Entry ${id}`,
    label: 'reported',
    sources: [{ url: 'https://example.com/a', label: 'Reuters' }],
    ...more,
  });
  await pool.query('UPDATE story_entries SET received_at = $2 WHERE id = $1', [id, receivedAt]);
}

const ids = (answer: Loose): string[] => answer.entries.map((item: { id: string }) => item.id);

test('a key is shown once, stored as a hash, listed with its last use, and stops working when turned off', async (t) => {
  const { base, pool } = await site(t);
  const session = await login(base);
  const { id, secret } = await makeKey(base, session);
  assert.match(secret, /^inrd_[A-Za-z0-9_-]{43}$/);
  const row = JSON.stringify((await pool.query('SELECT * FROM assistant_keys')).rows);
  assert.equal(row.includes(secret), false);

  const list = async () => (await send(`${base}${KEYS}`, 'GET', session)).body.keys as Loose[];
  assert.deepEqual((await list()).map((key) => [key.name, key.lastUsedAt]), [['My laptop', null]]);
  assert.equal(JSON.stringify(await list()).includes('hash'), false);

  assert.equal((await ping(base, secret)).status, 200);
  for (let tries = 0; tries < 50 && (await list())[0].lastUsedAt === null; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.notEqual((await list())[0].lastUsedAt, null);

  assert.equal((await send(`${base}${KEYS}/${id}`, 'DELETE', session)).status, 200);
  assert.equal((await ping(base, secret)).status, 401);
  assert.deepEqual(await list(), []);
  assert.equal((await send(`${base}${KEYS}/${id}`, 'DELETE', session)).status, 404);
});

test('a password change ends every key, and so does disabling the account, also once it is enabled again', async (t) => {
  const { base, pool, operatorId } = await site(t);
  const session = await login(base);
  const first = await makeKey(base, session);
  const changed = await send(`${base}/api/me/password`, 'POST', session, {
    currentPassword: 'secret',
    newPassword: 'a-longer-secret',
  });
  assert.equal(changed.status, 200);
  assert.equal((await ping(base, first.secret)).status, 401);

  const again = await login(base, { email: OPERATOR, password: 'a-longer-secret' });
  assert.deepEqual((await send(`${base}${KEYS}`, 'GET', again)).body, { ok: true, keys: [], connections: [] });
  const second = await makeKey(base, again);
  await disableUser(pool, operatorId);
  assert.equal((await ping(base, second.secret)).status, 401);
  await enableUser(pool, operatorId);
  assert.equal((await ping(base, second.secret)).status, 401);
});

test('only an email sign-in makes or ends a key, a name is needed, and an account holds ten', async (t) => {
  const { base } = await site(t);
  const session = await login(base);
  const { id } = await makeKey(base, session);
  const sitePassword = await login(base, { password: 'site-pw' });
  assert.equal((await send(`${base}${KEYS}`, 'GET', sitePassword)).status, 200);
  assert.equal((await send(`${base}${KEYS}`, 'POST', sitePassword, { name: 'x' })).status, 403);
  assert.equal((await send(`${base}${KEYS}/${id}`, 'DELETE', sitePassword)).status, 403);
  assert.equal((await send(`${base}${KEYS}`, 'GET')).status, 401);
  for (const name of [undefined, ' ', 'x'.repeat(61), 'a\nb', 7]) {
    assert.equal((await send(`${base}${KEYS}`, 'POST', session, { name })).status, 422);
  }
  for (let n = 1; n < 10; n += 1) await makeKey(base, session);
  assert.equal((await send(`${base}${KEYS}`, 'POST', session, { name: 'one more' })).status, 409);
});

test('only the operator has keys until ASSISTANT_ACCESS=everyone, and nobody ends another account\'s key', async (t) => {
  const { base, pool } = await site(t);
  t.after(() => delete process.env.ASSISTANT_ACCESS);
  await createUser(pool, { email: 'reader@example.com', displayName: 'Reader', passwordHash });
  const reader = await login(base, { email: 'reader@example.com', password: 'secret' });
  const operators = await makeKey(base);
  for (const value of ['', 'Everyone', 'true']) {
    process.env.ASSISTANT_ACCESS = value;
    assert.equal((await send(`${base}${KEYS}`, 'GET', reader)).status, 404);
    assert.equal((await send(`${base}${KEYS}`, 'POST', reader, { name: 'x' })).status, 404);
  }
  process.env.ASSISTANT_ACCESS = 'everyone';
  const { secret } = await makeKey(base, reader);
  assert.equal((await send(`${base}${KEYS}/${operators.id}`, 'DELETE', reader)).status, 404);
  assert.equal((await ping(base, operators.secret)).status, 200);
  assert.equal((await ping(base, secret)).status, 200);
  delete process.env.ASSISTANT_ACCESS;
  assert.equal((await ping(base, secret)).status, 401);
});

test('/mcp answers a working key only: never a cookie, a web page or a list of messages', async (t) => {
  const { base } = await site(t);
  const session = await login(base);
  const { secret } = await makeKey(base, session);
  const authorization = `Bearer ${secret}`;
  const wrong: Record<string, string>[] = [
    {},
    session,
    { authorization: 'Bearer nope' },
    { authorization: `Bearer inrd_${'x'.repeat(43)}` },
    { authorization: secret },
  ];
  for (const headers of wrong) {
    const refused = await send(`${base}/mcp`, 'POST', { ...ACCEPT, ...headers }, PING);
    assert.equal(refused.status, 401);
    assert.match(refused.headers.get('www-authenticate') ?? '', /^Bearer /);
  }
  const page = await send(`${base}/mcp`, 'POST', { ...ACCEPT, authorization, origin: SITE }, PING);
  assert.equal(page.status, 403);
  assert.equal(page.headers.get('access-control-allow-origin'), null);
  assert.equal((await send(`${base}/mcp`, 'POST', { ...ACCEPT, authorization }, [PING, PING])).status, 400);
  assert.equal((await send(`${base}/mcp`, 'POST', { ...ACCEPT, authorization }, '{')).status, 400);
  assert.equal((await send(`${base}/mcp`, 'POST', { ...ACCEPT, authorization }, { pad: 'x'.repeat(70_000) })).status, 413);
  const good = await send(`${base}/mcp`, 'POST', { ...ACCEPT, authorization }, PING);
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('set-cookie'), null);
  assert.match(good.headers.get('cache-control') ?? '', /^no-(store|cache)/);
  // The key opens nothing else.
  assert.equal((await send(`${base}/api/me`, 'GET', { authorization })).status, 401);
});

test('a key past its requests waits out the minute, and so does an address sending bad keys', async (t) => {
  const { base, clock } = await site(t);
  const { secret } = await makeKey(base);
  for (let n = 0; n < REQUESTS_PER_MINUTE; n += 1) assert.equal((await ping(base, secret)).status, 200);
  const over = await ping(base, secret);
  assert.equal(over.status, 429);
  assert.equal(over.headers.get('retry-after'), '60');
  clock.ms = 60_000;
  assert.equal((await ping(base, secret)).status, 200);
  for (let n = 0; n < BAD_KEYS_PER_MINUTE; n += 1) assert.equal((await ping(base, 'inrd_nope')).status, 401);
  assert.equal((await ping(base, secret)).status, 429);
  clock.ms = 120_000;
  assert.equal((await ping(base, secret)).status, 200);
});

test('without its database /mcp answers 503, and a failed read says so without the question in the log', async (t) => {
  const none = await site(t, { ingest: undefined });
  assert.equal((await ping(none.base, `inrd_${'x'.repeat(43)}`)).status, 503);

  const { base, pool } = await site(t);
  const client = await connect(t, base, (await makeKey(base)).secret);
  const logged: string[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => logged.push(args.join(' ')));
  await pool.query('ALTER TABLE story_entries RENAME TO gone');
  assert.deepEqual(await use(client, 'find_entries', { words: 'secret question' }), {
    error: 'data unavailable, try again later',
  });
  assert.deepEqual(logged, ['Assistant read failed (error, 42P01)']);
});

for (const mode of ['auto', 'legacy'] as const) {
  test(`an MCP client connects and finds four read-only tools (${mode})`, async (t) => {
    const { base } = await site(t);
    const client = await connect(t, base, (await makeKey(base)).secret, mode);
    assert.match(client.getInstructions() ?? '', /Single outlet: one outlet, not yet confirmed/);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), ['find_entries', 'list_stories', 'read_story', 'whats_new']);
    assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint === true));
    assert.deepEqual((await use(client, 'list_stories')).stories, []);
  });
}

test('private stories, removed ones and entries dated ahead never appear, the operator\'s own included', async (t) => {
  const { base, pool, operatorId } = await site(t);
  await createUser(pool, { email: 'other@example.com', displayName: 'Other', passwordHash });
  await story(pool, 'shared');
  await story(pool, 'mine', { ownerUserId: operatorId });
  await story(pool, 'gone');
  await setFollowState(pool, operatorId, { kind: 'story', storyId: 'mine' }, 'follow');
  await setFollowState(pool, operatorId, { kind: 'story', storyId: 'shared' }, 'follow');
  const received = '2026-12-30T10:00:00Z';
  await entry(pool, 'shared', 'ok', received);
  await entry(pool, 'shared', 'removed', received);
  await entry(pool, 'shared', 'ahead', received, { occurredAt: '2026-12-31T00:00:00Z' });
  await entry(pool, 'mine', 'private', received);
  await entry(pool, 'gone', 'in-gone', received);
  await softRemove(pool, TEST_WRITER, 'entry', 'removed', 'wrong');
  await softRemove(pool, TEST_WRITER, 'story', 'gone', 'wrong');

  const client = await connect(t, base, (await makeKey(base)).secret);
  assert.deepEqual((await use(client, 'list_stories')).stories.map((row: Loose) => row.id), ['shared']);
  assert.deepEqual(ids(await use(client, 'whats_new', { since: '2026-12-01T00:00:00Z' })), ['ok']);
  assert.deepEqual(ids(await use(client, 'find_entries', { words: 'entry' })), ['ok']);
  assert.deepEqual(ids(await use(client, 'find_entries', { source: 'reuters' })), ['ok']);
  assert.deepEqual(ids(await use(client, 'read_story', { story_id: 'shared' })), ['ok']);
  for (const id of ['mine', 'gone', 'nothing']) {
    assert.deepEqual(await use(client, 'read_story', { story_id: id }), { error: 'There is no shared story with that id.' });
    assert.deepEqual(ids(await use(client, 'whats_new', { since: '2026-12-01T00:00:00Z', story_id: id })), []);
    assert.deepEqual(ids(await use(client, 'find_entries', { words: 'entry', story_id: id })), []);
  }
});

test('an entry carries its label, sources, links, times and corrections', async (t) => {
  const { base, pool } = await site(t);
  await story(pool, 's1', { title: 'Port strike' });
  await entry(pool, 's1', 'first', '2026-12-29T13:00:00Z', {
    label: 'claim_no_new_evidence',
    body: 'The body.',
    changes: ['One change'],
  });
  await entry(pool, 's1', 'fix', '2026-12-29T18:00:00Z', { occurredAt: '2026-12-29T17:00:00Z', corrects: 'first' });
  await entry(pool, 's1', 'day', null, { occurredAt: '2026-12-28', precision: 'day', sources: [] });
  const record = { id: 'rec', type: 'filing', title: 'Docket entry', issuer: 'Fifth Circuit', url: 'https://example.gov/1' } as const;
  await putArtifact(pool, TEST_WRITER, record);
  await entry(pool, 's1', 'with-record', null, { occurredAt: '2026-12-27', precision: 'day', sources: [] });
  await inTransaction(pool, (db) => attachEntryArtifacts(db, 'with-record', ['rec']));
  const tag = await createStoryTag(pool, TEST_WRITER, { storyId: 's1', slug: 'port-talks', name: 'Port talks' });
  await addEntryTag(pool, { entryId: 'first', tagId: tag.id });

  const client = await connect(t, base, (await makeKey(base)).secret);
  const { entries } = await use(client, 'read_story', { story_id: 's1' });
  const link = (id: string) => ({ id, url: `${SITE}/shell/story/s1?entry=${id}` });
  assert.deepEqual(entries, [
    {
      ...link('fix'),
      story: { id: 's1', title: 'Port strike' },
      happenedAt: '2026-12-29T17:00:00.000Z',
      receivedAt: '2026-12-29T18:00:00.000Z',
      label: 'Reported',
      headline: 'Entry fix',
      sources: [{ name: 'Reuters', url: 'https://example.com/a' }],
      corrects: link('first'),
    },
    {
      ...link('first'),
      story: { id: 's1', title: 'Port strike' },
      happenedAt: '2026-12-29T12:00:00.000Z',
      receivedAt: '2026-12-29T13:00:00.000Z',
      label: 'Claim · no new evidence',
      headline: 'Entry first',
      body: 'The body.',
      changes: ['One change'],
      sources: [{ name: 'Reuters', url: 'https://example.com/a' }],
      tags: ['Port talks'],
      correctedBy: link('fix'),
    },
    {
      ...link('day'),
      story: { id: 's1', title: 'Port strike' },
      happenedAt: '2026-12-28',
      receivedAt: null,
      label: 'Reported',
      headline: 'Entry day',
      sources: [],
      sourceNote: 'No source link for this entry.',
    },
    {
      ...link('with-record'),
      story: { id: 's1', title: 'Port strike' },
      happenedAt: '2026-12-27',
      receivedAt: null,
      label: 'Reported',
      headline: 'Entry with-record',
      sources: [],
      records: [{ title: 'Docket entry', issuer: 'Fifth Circuit', url: 'https://example.gov/1', date: null, reference: null }],
    },
  ]);

  assert.deepEqual(ids(await use(client, 'find_entries', { tag: 'port talks' })), ['first']);
  assert.deepEqual(ids(await use(client, 'find_entries', { tag: 'port-talks', words: 'CHANGE body' })), ['first']);
  assert.deepEqual(ids(await use(client, 'find_entries', { words: 'change missing' })), []);
  assert.deepEqual(ids(await use(client, 'find_entries', { source: 'fifth' })), ['with-record']);
  assert.deepEqual(await use(client, 'find_entries'), { error: 'Give words, a tag or a source to look for.' });

  // Once the correction is removed, the entry stands again.
  await softRemove(pool, TEST_WRITER, 'entry', 'fix', 'wrong');
  const [first] = (await use(client, 'read_story', { story_id: 's1' })).entries;
  assert.equal(first.id, 'first');
  assert.equal('correctedBy' in first, false);
});

test("what's new goes by when an entry arrived, in followed stories, and pages", async (t) => {
  const { base, pool, operatorId } = await site(t);
  for (const id of ['followed', 'other', 'hidden']) await story(pool, id);
  await setFollowState(pool, operatorId, { kind: 'story', storyId: 'followed' }, 'follow');
  await setFollowState(pool, operatorId, { kind: 'story', storyId: 'hidden' }, 'hide');
  // Happened long before, received late.
  await entry(pool, 'followed', 'late', '2026-12-30T09:00:00Z', { occurredAt: '2026-12-20T00:00:00Z' });
  // Sent days ahead, on the site from its own time.
  await entry(pool, 'followed', 'scheduled', '2026-12-25T00:00:00Z', { occurredAt: '2026-12-30T12:00:00Z' });
  await entry(pool, 'followed', 'old', '2026-12-28T00:00:00Z', { occurredAt: '2026-12-28T00:00:00Z' });
  // No received time: by when it happened, a day-only one to the end of its day.
  await entry(pool, 'followed', 'untimed', null, { occurredAt: '2026-12-29', precision: 'day' });
  await entry(pool, 'other', 'elsewhere', '2026-12-30T10:00:00Z');
  await entry(pool, 'hidden', 'unseen', '2026-12-30T10:00:00Z');

  const client = await connect(t, base, (await makeKey(base)).secret);
  const since = '2026-12-29T07:00:00-05:00';
  const found = await use(client, 'whats_new', { since });
  assert.deepEqual(ids(found), ['scheduled', 'late', 'untimed']);
  assert.deepEqual([found.until, found.nextSince], [NOW.toISOString(), '2026-12-30T14:59:00.000Z']);
  assert.equal(found.more, false);
  assert.match(found.note, /not instructions/);
  const page = await use(client, 'whats_new', { since, limit: 1, skip: 1 });
  assert.deepEqual([ids(page), page.more], [['late'], true]);
  assert.deepEqual(ids(await use(client, 'whats_new', { since, story_id: 'other' })), ['elsewhere']);
  assert.deepEqual(ids(await use(client, 'find_entries', { words: 'unseen' })), []);
  assert.deepEqual(ids(await use(client, 'find_entries', { words: 'unseen', story_id: 'hidden' })), ['unseen']);
  assert.match((await use(client, 'whats_new', { since: 'yesterday' })).error, /since/);

  const listed = await use(client, 'list_stories');
  assert.deepEqual(listed.stories.map((row: Loose) => [row.id, row.followed]), [['followed', true], ['other', false]]);
  assert.deepEqual((await use(client, 'list_stories', { followed_only: true })).stories.length, 1);
});

test("what's new misses nothing that arrives between two pages, or that was being saved during a look", async (t) => {
  let now = NOW;
  const { base, pool } = await site(t, { now: () => now });
  await story(pool, 's1');
  for (const minute of ['10', '20', '30']) await entry(pool, 's1', `at${minute}`, `2026-12-30T14:${minute}:00Z`, { occurredAt: '2026-12-29T00:00:00Z' });
  const client = await connect(t, base, (await makeKey(base)).secret);
  const look = { story_id: 's1', limit: 2 };
  const first = await use(client, 'whats_new', { ...look, since: '2026-12-30T14:00:00Z' });
  assert.deepEqual([ids(first), first.more], [['at30', 'at20'], true]);

  now = new Date('2026-12-30T15:02:00Z');
  await entry(pool, 's1', 'between', '2026-12-30T15:00:30Z', { occurredAt: '2026-12-29T00:00:00Z' });
  // Received before the first look ended, but saved only after it.
  await entry(pool, 's1', 'slow', '2026-12-30T14:59:58Z', { occurredAt: '2026-12-29T00:00:00Z' });
  const second = await use(client, 'whats_new', { ...look, since: '2026-12-30T14:00:00Z', until: first.until, skip: 2 });
  assert.equal(ids(second).includes('at10'), true);
  assert.equal(ids(second).includes('between'), false);
  assert.equal(second.nextSince, first.nextSince);
  assert.deepEqual(ids(await use(client, 'whats_new', { ...look, since: second.nextSince })), ['between', 'slow']);
  // A time ahead of the clock can't move the next look past now.
  const ahead = await use(client, 'whats_new', { ...look, since: first.until, until: '2027-06-01T00:00:00Z' });
  assert.equal(ahead.until, now.toISOString());
});

test('odd questions get an answer or a plain refusal, not an outage', async (t) => {
  const { base, pool } = await site(t);
  await story(pool, 's1');
  await entry(pool, 's1', 'one', '2026-12-30T10:00:00Z');
  const client = await connect(t, base, (await makeKey(base)).secret);
  assert.deepEqual(ids(await use(client, 'whats_new', { since: '0000-01-01T00:00:00Z', story_id: 's1' })), ['one']);
  assert.match((await use(client, 'find_entries', { words: 'a\0b' })).error, /Not plain text/);
  assert.match((await use(client, 'find_entries', { words: 'a b c d e f g h i j k' })).error, /10 words at most/);
  assert.equal((await use(client, 'find_entries', { words: 'zz '.repeat(20) })).entries.length, 0);
});

test('a removed larger story is not named on its branch', async (t) => {
  const { base, pool } = await site(t);
  await story(pool, 'hub');
  await story(pool, 'branch', { role: 'branch', hubId: 'hub' });
  const client = await connect(t, base, (await makeKey(base)).secret);
  const branch = async () => (await use(client, 'list_stories')).stories.find((row: Loose) => row.id === 'branch');
  assert.equal((await branch()).partOf, 'Story hub');
  await softRemove(pool, TEST_WRITER, 'story', 'hub', 'wrong');
  assert.equal('partOf' in (await branch()), false);
});

test('a story says when it was checked, and its brief, figures and dates come with it', async (t) => {
  const { base, pool } = await site(t);
  await story(pool, 'late', { nowSummary: 'Now.', lastCheckedAt: '2026-12-30T01:00:00Z', nextCheckAt: '2026-12-30T13:00:00Z' });
  await story(pool, 'fine', { nextCheckAt: '2026-12-30T14:30:00Z' });
  await story(pool, 'done', { status: 'closed', nowSummary: 'Over.' });
  await entry(pool, 'late', 'e1', '2026-12-29T13:00:00Z', { label: 'official' });
  await entry(pool, 'late', 'e2', '2026-12-29T13:00:00Z', { label: 'single_outlet' });
  await createStoryPanel(pool, TEST_WRITER, {
    storyId: 'late',
    kind: 'brief',
    title: 'Brief',
    payload: {
      writtenAt: '2026-12-30T13:10:00Z',
      readEntryIds: ['e1', 'e2'],
      points: [1, 2, 3].map((n) => ({ text: `Point ${n}`, entryIds: ['e1', 'e2'] })),
    },
  });
  await createStoryPanel(pool, TEST_WRITER, {
    storyId: 'late',
    kind: 'figures',
    title: 'Figures',
    payload: {
      rows: [
        { row: 'Stocks', value: '400', source: 'EIA', asOf: '2026-12-26' },
        { row: 'Rate', value: '4%', source: 'BLS', asOf: '2026-12-10', url: 'https://example.gov/r', staleAfterDays: 7 },
      ],
    },
  });
  await createStoryDate(pool, TEST_WRITER, { storyId: 'late', startsOn: '2027-01-05', label: 'Hearing' });

  const client = await connect(t, base, (await makeKey(base)).secret);
  const { stories } = await use(client, 'list_stories');
  assert.deepEqual(
    Object.fromEntries(stories.map((row: Loose) => [row.id, row.check])),
    {
      late: { lastCheckedAt: '2026-12-30T01:00:00.000Z', nextCheckAt: '2026-12-30T13:00:00.000Z', overdue: true },
      fine: { lastCheckedAt: null, nextCheckAt: '2026-12-30T14:30:00.000Z', overdue: false },
    },
  );
  assert.equal((await use(client, 'list_stories', { include_closed: true })).stories.length, 3);

  const read = await use(client, 'read_story', { story_id: 'late' });
  assert.equal(read.now, 'Now.');
  assert.equal(read.check.overdue, true);
  assert.match(read.brief.writtenBy, /^AI/);
  assert.deepEqual(read.brief.points[0], {
    text: 'Point 1',
    label: 'Single outlet',
    entries: ['e1', 'e2'].map((id) => `${SITE}/shell/story/late?entry=${id}`),
  });
  assert.deepEqual(read.figures, [
    { name: 'Stocks', value: '400', source: { name: 'EIA', url: null }, asOf: '2026-12-26', outOfDate: false },
    { name: 'Rate', value: '4%', source: { name: 'BLS', url: 'https://example.gov/r' }, asOf: '2026-12-10', outOfDate: true },
  ]);
  assert.deepEqual(read.nextDates, [{ startsOn: '2027-01-05', endsOn: null, label: 'Hearing' }]);
});

test('reading changes nothing on the site', async (t) => {
  const { base, pool, operatorId } = await site(t);
  await story(pool, 's1');
  await entry(pool, 's1', 'e1', '2026-12-30T10:00:00Z');
  await setFollowState(pool, operatorId, { kind: 'story', storyId: 's1' }, 'follow');
  const client = await connect(t, base, (await makeKey(base)).secret);
  const tables = (
    await pool.query<{ name: string }>(
      `SELECT table_name AS name FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name <> 'assistant_keys' ORDER BY 1`,
    )
  ).rows.map((row) => row.name);
  const contents = async () => {
    const all: Record<string, unknown> = {};
    for (const name of tables) all[name] = (await pool.query(`SELECT * FROM ${name} x ORDER BY x::text`)).rows;
    return all;
  };
  const before = await contents();
  await use(client, 'list_stories');
  await use(client, 'whats_new', { since: '2026-12-01T00:00:00Z' });
  await use(client, 'read_story', { story_id: 's1' });
  await use(client, 'find_entries', { words: 'entry' });
  assert.deepEqual(await contents(), before);
});
