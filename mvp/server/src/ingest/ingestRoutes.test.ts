import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import express from 'express';
import type { Pool } from 'pg';
import { createApp } from '../app.js';
import { addAgent, disableAgent, setAgentTokenHash } from '../store/postgres/agentStore.js';
import { createMorningItem, ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { addCategory } from '../store/postgres/categoryStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import { createUser } from '../store/postgres/userStore.js';
import { ensureTestAgent, TEST_AGENT_ID, TEST_AGENT_TOKEN, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';
import { generateAgentToken, hashAgentToken } from './agentToken.js';
import { createIngestRouter } from './ingestRoutes.js';
import { openIngest, type IngestConfig } from './openIngest.js';

const TOKEN = TEST_AGENT_TOKEN;
const saved = { SESSION_SECRET: process.env.SESSION_SECRET, MVP_PASSWORD: process.env.MVP_PASSWORD };
let pool: Pool;

before(async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  pool = testPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
});

/** A new agent with its own token, as `npm run agents -- add` makes one. */
async function newAgent(name = `agent ${randomUUID()}`): Promise<{ id: string; token: string; name: string }> {
  const token = generateAgentToken();
  const { agent } = await addAgent(pool, { name, tokenHash: hashAgentToken(token) });
  return { id: agent.id, token, name };
}

after(async () => {
  await pool.end();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function config(over: Partial<IngestConfig> = {}): IngestConfig {
  return { pool, ready: () => Promise.resolve(), ...over };
}

async function serve(
  t: TestContext,
  ingest: IngestConfig | undefined,
  options: { whole?: boolean; warnings?: string[] } = {},
): Promise<(path: string, init?: RequestInit & { json?: unknown; token?: string | null }) => Promise<Response>> {
  const warn = (message: string) => options.warnings?.push(message);
  const app = options.whole ? createApp({ ingest }) : express().use('/api/ingest', createIngestRouter(ingest, { warn }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return (path, init = {}) => {
    const { json, token = TOKEN, ...rest } = init;
    const headers: Record<string, string> = {};
    if (token !== null) headers.authorization = `Bearer ${token}`;
    if (json !== undefined) headers['content-type'] = 'application/json';
    return fetch(`${base}${path}`, {
      method: json === undefined ? 'GET' : 'POST',
      ...rest,
      headers: { ...headers, ...(rest.headers as Record<string, string> | undefined) },
      body: json === undefined ? (rest.body ?? null) : typeof json === 'string' ? json : JSON.stringify(json),
    });
  };
}

const uid = (prefix: string) => `${prefix}:${randomUUID()}`;
const story = (id = uid('story'), over: object = {}) => ({
  kind: 'story',
  id,
  role: 'hub',
  title: 'Democratic proposals to curb Musk and SpaceX',
  status: 'developing',
  ...over,
});

test('a missing, malformed, unknown or disabled token answers 401 and reads no body; no database answers 503', async (t) => {
  const off = await serve(t, config({ pool: null }));
  assert.equal((await off('/api/ingest', { json: story() })).status, 503);
  // A malformed token is refused before the database is needed.
  assert.equal((await off('/api/ingest', { json: story(), token: 'wrong' })).status, 401);
  const none = await serve(t, undefined);
  assert.equal((await none('/api/ingest', { json: story() })).status, 503);

  const disabled = await newAgent();
  assert.equal(await disableAgent(pool, disabled.id), true);
  const on = await serve(t, config());
  const unknown = generateAgentToken();
  for (const token of [null, 'wrong', `${TOKEN}x`, TOKEN.slice(1), unknown, disabled.token]) {
    const res = await on('/api/ingest', { json: story(), token });
    assert.equal(res.status, 401, String(token));
    assert.equal(res.headers.get('www-authenticate'), 'Bearer');
  }
  const scheme = await on('/api/ingest', { json: story(), token: null, headers: { authorization: `Token ${TOKEN}` } });
  assert.equal(scheme.status, 401);
  // A wrong token with a broken body is still 401: the body is not read before the token check.
  assert.equal((await on('/api/ingest', { json: '{', token: 'wrong' })).status, 401);
  assert.equal((await on('/api/ingest', { json: '{', token: unknown })).status, 401);
  assert.equal((await on('/api/ingest/story/x', { token: null })).status, 401);
  assert.equal((await on('/api/ingest/story/x', { token: disabled.token })).status, 401);
});

test('a rotated token works at once and the old one stops; a disabled agent stays off', async (t) => {
  const post = await serve(t, config());
  const agent = await newAgent();
  assert.equal((await post('/api/ingest', { json: story(), token: agent.token })).status, 201);
  const next = generateAgentToken();
  assert.equal(await setAgentTokenHash(pool, agent.id, hashAgentToken(next)), true);
  assert.equal((await post('/api/ingest', { json: story(), token: agent.token })).status, 401);
  assert.equal((await post('/api/ingest', { json: story(), token: next })).status, 201);
  await disableAgent(pool, agent.id);
  assert.equal((await post('/api/ingest', { json: story(), token: next })).status, 401);
  const after = generateAgentToken();
  await setAgentTokenHash(pool, agent.id, hashAgentToken(after));
  assert.equal((await post('/api/ingest', { json: story(), token: after })).status, 401, 'rotating does not re-enable');
});

test('each agent writes as itself: a story keeps its creator, and its last writer moves on a change', async (t) => {
  const post = await serve(t, config());
  const other = await newAgent();
  const item = story();
  assert.equal((await post('/api/ingest', { json: item })).status, 201);
  // The same story again from another agent changes nothing, so the writer stays.
  assert.equal((await post('/api/ingest', { json: item, token: other.token })).status, 200);
  const writers = async () =>
    (
      await pool.query(
        `SELECT created_by_agent_id, written_by_agent_id, written_by_user_id FROM stories WHERE id = $1`,
        [item.id],
      )
    ).rows[0];
  assert.deepEqual(await writers(), {
    created_by_agent_id: TEST_AGENT_ID,
    written_by_agent_id: TEST_AGENT_ID,
    written_by_user_id: null,
  });
  assert.equal((await post('/api/ingest', { json: { ...item, status: 'stalled' }, token: other.token })).status, 200);
  assert.deepEqual(await writers(), {
    created_by_agent_id: TEST_AGENT_ID,
    written_by_agent_id: other.id,
    written_by_user_id: null,
  });
  const read = (await (await post(`/api/ingest/story/${encodeURIComponent(item.id)}`)).json()) as {
    item: { createdBy: unknown; writtenBy: unknown };
  };
  assert.deepEqual(read.item.createdBy, { agent: TEST_AGENT_ID, name: 'Test agent' });
  assert.deepEqual(read.item.writtenBy, { agent: other.id, name: other.name });

  const ping = { kind: 'breaking', id: uid('b'), occurredAt: '2026-11-26T09:00:00-05:00', headline: 'Ping', label: 'reported' };
  assert.equal((await post('/api/ingest', { json: ping, token: other.token })).status, 201);
  // A fixed item posted again by another agent with the same content is unchanged, and keeps its writer.
  assert.equal((await post('/api/ingest', { json: ping })).status, 200);
  const readPing = (await (await post(`/api/ingest/breaking/${encodeURIComponent(ping.id)}`)).json()) as {
    item: { writtenBy: unknown };
  };
  assert.deepEqual(readPing.item.writtenBy, { agent: other.id, name: other.name });
});

test('a read-back of an item an agent wrote keeps the agent id and adds that agent name, including after the agent is turned off', async (t) => {
  const post = await serve(t, config());
  const name = `Desk ${randomUUID()}`;
  const agent = await newAgent(name);
  const ping = {
    kind: 'breaking',
    id: uid('b'),
    occurredAt: '2026-11-26T09:00:00-05:00',
    headline: 'Ping',
    label: 'reported',
  };
  assert.equal((await post('/api/ingest', { json: ping, token: agent.token })).status, 201);
  assert.equal(await disableAgent(pool, agent.id), true);
  const read = (await (await post(`/api/ingest/breaking/${encodeURIComponent(ping.id)}`)).json()) as {
    item: { writtenBy: unknown };
  };
  assert.deepEqual(read.item.writtenBy, { agent: agent.id, name });
});

test("a story read-back names its creator on createdBy and its last writer on writtenBy", async (t) => {
  const post = await serve(t, config());
  const creatorName = `First ${randomUUID()}`;
  const editorName = `Second ${randomUUID()}`;
  const creator = await newAgent(creatorName);
  const editor = await newAgent(editorName);
  const item = story();
  assert.equal((await post('/api/ingest', { json: item, token: creator.token })).status, 201);
  assert.equal((await post('/api/ingest', { json: { ...item, status: 'stalled' }, token: editor.token })).status, 200);
  const read = (await (await post(`/api/ingest/story/${encodeURIComponent(item.id)}`)).json()) as {
    item: { createdBy: unknown; writtenBy: unknown };
  };
  assert.deepEqual(read.item.createdBy, { agent: creator.id, name: creatorName });
  assert.deepEqual(read.item.writtenBy, { agent: editor.id, name: editorName });
});

test('a user-written row still names only the user id, and an unclaimed row still names no one', async (t) => {
  const post = await serve(t, config());
  const person = await createUser(pool, {
    email: `${randomUUID()}@example.com`,
    passwordHash: 'h',
    displayName: 'Ada Lovelace',
  });
  const byUser = uid('b');
  const unclaimed = uid('b');
  await pool.query(
    `INSERT INTO breaking_items (id, occurred_at, headline, label, written_by_user_id)
     VALUES ($1, '2026-11-26T14:00:00Z', 'From a person', 'reported', $2)`,
    [byUser, person.id],
  );
  await pool.query(
    `INSERT INTO breaking_items (id, occurred_at, headline, label)
     VALUES ($1, '2026-11-26T14:00:00Z', 'Before agents', 'reported')`,
    [unclaimed],
  );
  const read = async (id: string) =>
    (await (await post(`/api/ingest/breaking/${encodeURIComponent(id)}`)).json()) as {
      item: { writtenBy: unknown };
    };
  assert.deepEqual((await read(byUser)).item.writtenBy, { user: person.id });
  assert.equal((await read(unclaimed)).item.writtenBy, null);
});

test('a private story, its entries, and a Breaking item about it read back only for the agent that created the story', async (t) => {
  const get = await serve(t, config());
  const second = await newAgent();
  const third = await newAgent();
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  const hub = story(uid('story'));
  const entry = (id: string) => ({
    kind: 'entry',
    id,
    storyId: hub.id,
    precision: 'time',
    occurredAt: '2026-11-26T08:00:00-05:00',
    headline: 'Update',
    label: 'reported',
  });
  const ownEntry = entry(uid('e'));
  const theirEntry = entry(uid('e'));
  const ping = { kind: 'breaking', id: uid('b'), occurredAt: '2026-11-26T09:00:00-05:00', headline: 'Ping', label: 'reported', storyId: hub.id };
  // While the story is shared, any agent may post about it.
  assert.equal((await get('/api/ingest', { json: hub })).status, 201);
  assert.equal((await get('/api/ingest', { json: ownEntry })).status, 201);
  assert.equal((await get('/api/ingest', { json: theirEntry, token: second.token })).status, 201);
  assert.equal((await get('/api/ingest', { json: ping, token: second.token })).status, 201);
  // Then its creator makes it private.
  assert.equal((await get('/api/ingest', { json: { ...hub, ownerUserId: owner.id } })).status, 200);

  const at = (kind: string, id: string) => `/api/ingest/${kind}/${encodeURIComponent(id)}`;
  // The creator reads everything.
  for (const path of [at('story', hub.id), at('entry', ownEntry.id), at('entry', theirEntry.id), at('breaking', ping.id)]) {
    assert.equal((await get(path)).status, 200, path);
  }
  // Another agent gets the answer an unknown id gets, even for an entry it wrote.
  for (const path of [at('story', hub.id), at('entry', theirEntry.id)]) {
    const res = await get(path, { token: second.token });
    assert.equal(res.status, 404, path);
    assert.deepEqual(await res.json(), { error: `no ${path.split('/')[3]} with this id` });
  }
  // A Breaking item reads back for its own writer too, and for nobody else.
  assert.equal((await get(at('breaking', ping.id), { token: second.token })).status, 200);
  assert.equal((await get(at('breaking', ping.id), { token: third.token })).status, 404);

  // Made shared again, the story reads back for every agent.
  assert.equal((await get('/api/ingest', { json: hub })).status, 200);
  assert.equal((await get(at('story', hub.id), { token: third.token })).status, 200);
  assert.equal((await get(at('entry', theirEntry.id), { token: third.token })).status, 200);
});

test('another agent cannot re-post a private story, or post an entry or Breaking item about it', async (t) => {
  const post = await serve(t, config());
  const other = await newAgent();
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  const hub = story(uid('story'), { ownerUserId: owner.id, nowSummary: 'Secret' });
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);

  // Clearing the owner would make it shared: refused, and the story is untouched.
  for (const attempt of [{ ...hub, ownerUserId: null }, hub, { ...hub, title: 'Changed' }]) {
    const res = await post('/api/ingest', { json: attempt, token: other.token });
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { kind: 'story', id: hub.id, error: `story id ${hub.id} is taken`, reason: 'conflict' });
  }
  const stored = await pool.query(`SELECT owner_user_id, title, written_by_agent_id FROM stories WHERE id = $1`, [hub.id]);
  assert.deepEqual(stored.rows, [{ owner_user_id: owner.id, title: hub.title, written_by_agent_id: TEST_AGENT_ID }]);
  assert.equal((await post(`/api/ingest/story/${encodeURIComponent(hub.id)}`, { token: other.token })).status, 404);

  const entry = { kind: 'entry', id: uid('e'), storyId: hub.id, precision: 'day', occurredAt: '2026-11-26', headline: 'U', label: 'reported' };
  const ping = { kind: 'breaking', id: uid('b'), occurredAt: '2026-11-26T09:00:00Z', headline: 'P', label: 'reported', storyId: hub.id };
  for (const item of [entry, ping]) {
    const res = await post('/api/ingest', { json: item, token: other.token });
    assert.equal(res.status, 422);
    assert.deepEqual(await res.json(), {
      kind: item.kind,
      id: item.id,
      error: `storyId ${hub.id} does not exist`,
      reason: 'missing',
    });
  }
  // The creator still can.
  assert.equal((await post('/api/ingest', { json: { ...hub, title: 'Changed' } })).status, 200);
  assert.equal((await post('/api/ingest', { json: entry })).status, 201);
  assert.equal((await post('/api/ingest', { json: ping })).status, 201);
});

test('no database answers 503 after a well-formed token, and a schema that cannot be applied answers 503', async (t) => {
  const warnings: string[] = [];
  const noDb = await serve(t, config({ pool: null }));
  assert.equal((await noDb('/api/ingest', { json: story() })).status, 503);
  const down = await serve(t, config({ ready: () => Promise.reject(Object.assign(new Error('x'), { code: '08006' })) }), { warnings });
  const res = await down('/api/ingest', { json: story() });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'the database cannot be reached; retry later', reason: 'unavailable' });
  assert.deepEqual(warnings, ['Ingest: the dashboard schema is not ready (08006)']);
});

test('one item: created 201, then unchanged 200; a story re-post is updated 200', async (t) => {
  const post = await serve(t, config());
  const item = story();
  const first = await post('/api/ingest', { json: item });
  assert.equal(first.status, 201);
  assert.deepEqual(await first.json(), { kind: 'story', id: item.id, outcome: 'created' });
  assert.deepEqual(await (await post('/api/ingest', { json: item })).json(), { kind: 'story', id: item.id, outcome: 'unchanged' });
  const update = await post('/api/ingest', { json: { ...item, status: 'stalled' } });
  assert.equal(update.status, 200);
  assert.equal(((await update.json()) as { outcome: string }).outcome, 'updated');

  const read = await post(`/api/ingest/story/${encodeURIComponent(item.id)}`);
  assert.equal(read.status, 200);
  const body = (await read.json()) as { kind: string; item: { status: string; sources: unknown[] } };
  assert.equal(body.kind, 'story');
  assert.equal(body.item.status, 'stalled');
  assert.deepEqual(body.item.sources, []);
  assert.equal((await post('/api/ingest/story/no-such-story')).status, 404);
  assert.equal((await post('/api/ingest/widget/x')).status, 404);
});

test('a Morning item reads back with its card as `card`, not `kind` (NEWS-272)', async (t) => {
  const post = await serve(t, config());
  for (const card of ['bluf', 'weather', 'market']) {
    const data =
      card === 'weather'
        ? { unit: 'F', issuedAt: '2026-11-20T06:32:00-05:00', days: ['2026-11-20'], locations: [{ name: 'Dahlonega', days: [{ high: 57, low: 51 }] }] }
        : card === 'market' ? { quotes: [{ label: 'S&P', value: 7520.93 }] } : undefined;
    const item = { kind: 'morning', id: uid('m'), card, body: `The ${card} card.`, postedAt: '2026-11-23T11:32:00Z', ...(data ? { data } : {}) };
    assert.equal((await post('/api/ingest', { json: item })).status, 201, card);
    const read = (await (await post(`/api/ingest/morning/${encodeURIComponent(item.id)}`)).json()) as {
      kind: string;
      item: Record<string, unknown>;
    };
    assert.equal(read.kind, 'morning');
    assert.equal(read.item.card, card);
    assert.equal('kind' in read.item, false, 'the card name is not under kind');
    assert.equal(read.item.body, item.body);
  }
});

test('Morning sections post on every card taken and read back as sent; BLUF data must be only sections (NEWS-367)', async (t) => {
  const post = await serve(t, config());
  const sections = [
    { heading: 'Intel', body: 'Washington is pairing talks with force protection.\nTehran denies any talks.', sources: [{ label: 'Reuters', url: 'https://example.com/r' }, { label: 'IRNA' }] },
  ];
  const own: Record<string, Record<string, unknown>> = {
    bluf: {},
    weather: { unit: 'F', issuedAt: '2026-11-20T06:32:00-05:00', days: ['2026-11-20'], locations: [{ name: 'Dahlonega', days: [{ high: 57, low: 51 }] }] },
    market: { quotes: [{ label: 'S&P', value: 7520.93 }] },
  };
  for (const card of ['bluf', 'weather', 'market']) {
    const item = { kind: 'morning', id: uid('m'), card, body: `The ${card} card.`, postedAt: '2026-11-23T11:32:00Z', data: { ...own[card], sections } };
    const first = await post('/api/ingest', { json: item });
    assert.equal(first.status, 201, `${card}: ${await first.clone().text()}`);
    const again = await post('/api/ingest', { json: item });
    assert.equal(again.status, 200, card);
    assert.equal(((await again.json()) as { outcome: string }).outcome, 'unchanged');
    const read = (await (await post(`/api/ingest/morning/${encodeURIComponent(item.id)}`)).json()) as { item: { data: unknown } };
    assert.deepEqual(read.item.data, item.data, card);
  }

  const refused: Array<[Record<string, unknown>, RegExp]> = [
    [{ card: 'bluf', data: { sections, watch: 'x' } }, /a BLUF item carries no data/],
    [{ card: 'bluf', data: { watch: 'x' } }, /a BLUF item carries no data/],
    [{ card: 'bluf', data: { sections: [] } }, /data.sections must hold 1 to 8/],
    [{ card: 'bluf', data: { sections: [{ heading: 'h', body: 'b', sources: [{ label: 'A', url: 'javascript:alert(1)' }] }] } }, /must start with http/],
    [{ card: 'market', data: { ...own.market, sections: [{ heading: 'h', body: 'b', extra: 1 }] } }, /unknown field extra/],
  ];
  for (const [fields, message] of refused) {
    const res = await post('/api/ingest', { json: { kind: 'morning', id: uid('m'), body: 'B', postedAt: '2026-11-23T11:32:00Z', ...fields } });
    const body = (await res.json()) as { error: string };
    assert.equal(res.status, 422, body.error);
    assert.match(body.error, message);
  }

  const plain = { kind: 'morning', id: uid('m'), card: 'bluf', body: 'No data.', postedAt: '2026-11-23T11:32:00Z' };
  assert.equal((await post('/api/ingest', { json: plain })).status, 201);
  assert.equal((await post('/api/ingest', { json: plain })).status, 200);
  const plainRead = (await (await post(`/api/ingest/morning/${encodeURIComponent(plain.id)}`)).json()) as { item: { data: unknown } };
  assert.equal(plainRead.item.data, null);
});

test('a new OSINT card is refused, and a stored one still reads and can be removed (NEWS-419)', async (t) => {
  const post = await serve(t, config());
  const id = `osint:${uid('m')}`;
  const res = await post('/api/ingest', { json: { kind: 'morning', id, card: 'osint', body: 'B', postedAt: '2026-11-23T11:32:00Z', data: { watch: 'w' } } });
  assert.equal(res.status, 422);
  assert.match(((await res.json()) as { error: string }).error, /the OSINT card is retired/);
  assert.equal((await post(`/api/ingest/morning/${encodeURIComponent(id)}`)).status, 404);

  // One from before, as the store holds it.
  await createMorningItem(pool, TEST_WRITER, { id, kind: 'osint', body: 'Stored', link: null, postedAt: '2026-11-23T11:32:00Z', data: { watch: 'w' } });
  const read = (await (await post(`/api/ingest/morning/${encodeURIComponent(id)}`)).json()) as { item: Record<string, unknown> };
  assert.equal(read.item.card, 'osint');
  assert.deepEqual(read.item.data, { watch: 'w' });
  assert.equal((await post(`/api/ingest/morning/${encodeURIComponent(id)}/remove`, { json: { reason: 'Wrong' } })).status, 200);
});

test('a missing reference answers 422 missing and names the field and id, never a constraint (NEWS-273)', async (t) => {
  const post = await serve(t, config());
  const hub = story();
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  const entry = { kind: 'entry', id: uid('entry'), storyId: hub.id, occurredAt: '2026-11-23T18:45:00Z', precision: 'time', headline: 'H', label: 'working' };
  assert.equal((await post('/api/ingest', { json: entry })).status, 201);
  const breaking = { kind: 'breaking', occurredAt: '2026-11-23T21:00:00Z', headline: 'Ping', label: 'single_outlet' };

  const cases: Array<[string, string, unknown]> = [
    ['storyId', 'qa:none', { ...breaking, id: uid('b'), storyId: 'qa:none' }],
    ['entryId', 'qa:no-entry', { ...breaking, id: uid('b'), storyId: hub.id, entryId: 'qa:no-entry' }],
    ['storyId', 'qa:none', { ...entry, id: uid('entry'), storyId: 'qa:none' }],
    ['sourceId', 'qa:no-source', { ...entry, id: uid('entry'), sources: [{ sourceId: 'qa:no-source' }] }],
    ['hubId', 'qa:no-hub', story(undefined, { role: 'branch', hubId: 'qa:no-hub' })],
  ];
  for (const [field, id, json] of cases) {
    const res = await post('/api/ingest', { json });
    const body = (await res.json()) as { error: string; reason: string };
    assert.equal(res.status, 422, body.error);
    assert.equal(body.reason, 'missing');
    assert.equal(body.error, `${field} ${id} does not exist`);
    assert.doesNotMatch(body.error, /_fkey|_id\b|breaking_items|story_entries|stories/);
  }
});

test('a refused item answers 409 or 422 with a reason and no SQL text', async (t) => {
  const post = await serve(t, config());
  const item = story();
  await post('/api/ingest', { json: item });
  const entry = {
    kind: 'entry',
    id: uid('entry'),
    storyId: item.id,
    occurredAt: '2026-11-23T18:45:00-0500',
    precision: 'time',
    headline: 'Democrats vow probes of Musk businesses',
    label: 'reported',
    changes: ['Probes vowed'],
    tags: [{ slug: 'probes', name: '#probes' }],
    sources: [{ url: 'https://example.com/axios', label: 'Axios' }],
  };
  assert.equal((await post('/api/ingest', { json: entry })).status, 201);
  const cases: Array<[unknown, number, RegExp]> = [
    [{ ...entry, headline: 'Other' }, 409, /already stored with different content/],
    [{ ...entry, id: uid('entry'), label: 'debunked' }, 422, /unexpected label debunked/],
    [{ ...entry, id: uid('entry'), occurredAt: '2026-11-23T18:45:00' }, 422, /zone offset/],
    [{ ...entry, id: uid('entry'), storyId: 'no-such-story' }, 422, /does not exist/],
    [{ ...entry, id: uid('entry'), headline: 'x'.repeat(201) }, 422, /headline is longer than 200/],
    [{ ...entry, id: uid('entry'), changes: Array(11).fill('c') }, 422, /changes holds more than 10/],
    [{ ...entry, id: uid('entry'), changes: ['x'.repeat(281)] }, 422, /changes\[0\] is longer than 280/],
    [{ ...entry, id: uid('entry'), tags: Array.from({ length: 21 }, (_, i) => ({ slug: `t${i}`, name: 'T' })) }, 422, /tags holds more than 20/],
    [{ ...entry, id: uid('entry'), headlin: 'typo' }, 422, /unknown field headlin/],
    [{ ...entry, id: 'has space' }, 422, /id must be 1 to 200/],
    [{ ...entry, kind: 'update' }, 422, /kind must be one of/],
    [{ kind: 'morning', id: uid('m'), card: 'weather', body: 'Rain', postedAt: '2026-11-23T11:32:00Z', data: { unit: 'K' } }, 422, /data.unit must be F or C/],
    [story(undefined, { ownerUserId: 'no-such-user' }), 422, /does not exist/],
    [[1, 2], 422, /an item must be an object/],
  ];
  for (const [json, status, message] of cases) {
    const res = await post('/api/ingest', { json });
    const body = (await res.json()) as { error: string; reason: string };
    assert.equal(res.status, status, `${JSON.stringify(json).slice(0, 80)} → ${body.error}`);
    assert.match(body.error, message);
    assert.doesNotMatch(body.error, /INSERT|SELECT|violates/);
  }
  assert.equal((await post('/api/ingest', { json: '{' })).status, 400);
});

test('a confirmed CFP item is stored and read back; a status outside the list is refused (NEWS-270)', async (t) => {
  const post = await serve(t, config());
  const item = { kind: 'cfp_item', id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Strike', status: 'confirmed' };
  assert.equal((await post('/api/ingest', { json: item })).status, 201);
  const read = await post(`/api/ingest/cfp_item/${item.id}`);
  assert.equal(read.status, 200);
  assert.equal(((await read.json()) as { item: { status: string } }).item.status, 'confirmed');

  const refused = await post('/api/ingest', { json: { ...item, id: uid('cfp'), status: 'verified' } });
  assert.equal(refused.status, 422);
  assert.match(((await refused.json()) as { error: string }).error, /unexpected CFP status verified/);
});

test('a CFP item with a storyId is stored and read back with it; without one it is as before (NEWS-442)', async (t) => {
  const post = await serve(t, config());
  const hub = story(uid('story'));
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  const plain = { kind: 'cfp_item', id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Plain' };
  assert.equal((await post('/api/ingest', { json: plain })).status, 201);
  const readPlain = (await (await post(`/api/ingest/cfp_item/${plain.id}`)).json()) as { item: { storyId: string | null } };
  assert.equal(readPlain.item.storyId, null);

  const linked = { ...plain, id: uid('cfp'), title: 'Linked', storyId: hub.id };
  assert.equal((await post('/api/ingest', { json: linked })).status, 201);
  const read = (await (await post(`/api/ingest/cfp_item/${linked.id}`)).json()) as { item: { storyId: string } };
  assert.equal(read.item.storyId, hub.id);

  const again = await post('/api/ingest', { json: linked });
  assert.equal(again.status, 200);
  assert.equal(((await again.json()) as { outcome: string }).outcome, 'unchanged');
  const other = story(uid('story'));
  assert.equal((await post('/api/ingest', { json: other })).status, 201);
  assert.equal((await post('/api/ingest', { json: { ...linked, storyId: other.id } })).status, 409);
  assert.equal((await post('/api/ingest', { json: { ...linked, storyId: null } })).status, 409);

  const unknown = await post('/api/ingest', { json: { ...plain, id: uid('cfp'), storyId: 'no-such-story' } });
  assert.equal(unknown.status, 422);
  assert.match(((await unknown.json()) as { error: string }).error, /storyId no-such-story does not exist/);
});

test('a batch runs in order with a result per item, and one bad item does not stop the others', async (t) => {
  const post = await serve(t, config());
  const reader = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'R' });
  const hub = story(uid('story'), { ownerUserId: reader.id });
  const items = [
    hub,
    { kind: 'entry', id: uid('entry'), storyId: hub.id, occurredAt: '2026-11-03', precision: 'day', headline: 'H', label: 'working' },
    { kind: 'entry', id: uid('entry'), storyId: hub.id, occurredAt: 'yesterday', precision: 'time', headline: 'H', label: 'working' },
    { kind: 'breaking', id: uid('b'), occurredAt: '2026-11-23T21:00:00Z', headline: 'Private story ping', label: 'single_outlet', storyId: hub.id },
    { kind: 'cfp_item', id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Iran blockade', sourceName: '@Osint613', status: 'unconfirmed' },
    { kind: 'cfp_day_note', day: '2026-11-23', stillWorking: 'Iran blockade', dropped: null },
    { kind: 'morning', id: uid('m'), card: 'market', body: 'Indices slipped.', postedAt: '2026-11-23T11:32:00Z', data: { quotes: [{ label: 'VIX', value: 18.65 }] } },
  ];
  const res = await post('/api/ingest', { json: { items } });
  assert.equal(res.status, 200);
  const { results } = (await res.json()) as { results: Array<{ index: number; kind: string; status: number; outcome?: string; error?: string }> };
  assert.deepEqual(
    results.map((r) => [r.index, r.kind, r.status]),
    [
      [0, 'story', 201],
      [1, 'entry', 201],
      [2, 'entry', 422],
      [3, 'breaking', 201],
      [4, 'cfp_item', 201],
      [5, 'cfp_day_note', results[5]?.status === 201 ? 201 : 200],
      [6, 'morning', 201],
    ],
  );
  assert.match(results[2]?.error ?? '', /occurredAt must be a timestamp/);

  for (const bad of [{ items: [] }, { items: 'x' }, { items: Array(101).fill(hub) }, { items: [hub], kind: 'story' }]) {
    assert.equal((await post('/api/ingest', { json: bad })).status, 422);
  }
});

test("only a story's creator can change who can see it; another agent may still re-post its other fields", async (t) => {
  const post = await serve(t, config());
  const other = await newAgent();
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  const hub = story(uid('story'));
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);

  const privately = await post('/api/ingest', { json: { ...hub, ownerUserId: owner.id }, token: other.token });
  assert.equal(privately.status, 409);
  assert.deepEqual(await privately.json(), {
    kind: 'story',
    id: hub.id,
    error: "only the story's creator can change who can see it",
    reason: 'conflict',
  });
  const stored = await pool.query(`SELECT owner_user_id FROM stories WHERE id = $1`, [hub.id]);
  assert.deepEqual(stored.rows, [{ owner_user_id: null }]);

  // Other fields: answer 7 stands.
  assert.equal((await post('/api/ingest', { json: { ...hub, status: 'stalled' }, token: other.token })).status, 200);
  // The creator may make it private, and share it again.
  assert.equal((await post('/api/ingest', { json: { ...hub, ownerUserId: owner.id } })).status, 200);
  assert.equal((await post('/api/ingest', { json: hub })).status, 200);
});

test('mounted in the app: no session needed, ahead of the 100 KB /api parser, up to 1 MB', async (t) => {
  const post = await serve(t, config(), { whole: true });
  // Without the token the app's own session guard is not what answers.
  const unauth = await post('/api/ingest', { json: story(), token: null });
  assert.equal(unauth.status, 401);
  assert.deepEqual(await unauth.json(), { error: 'a valid ingest token is required' });

  const big = story(uid('story'), {
    sources: Array.from({ length: 200 }, (_, i) => ({ id: uid(`s${i}`), outlet: 'Outlet', note: 'n'.repeat(800) })),
  });
  assert.ok(JSON.stringify(big).length > 150_000);
  assert.equal((await post('/api/ingest', { json: big })).status, 201);

  const huge = { items: [story(uid('story'), { nowSummary: 'x'.repeat(1_100_000) })] };
  assert.equal((await post('/api/ingest', { json: huge })).status, 413);
});

test('openIngest: off without Postgres settings; a leftover INGEST_TOKEN is ignored with a warning that has no value', () => {
  const logs: string[] = [];
  const warnings: string[] = [];
  const opts = { log: (m: string) => logs.push(m), warn: (m: string) => warnings.push(m) };
  const off = openIngest({}, opts);
  assert.equal(off.pool, null);
  assert.ok(logs.some((m) => m.startsWith('Ingest off')));
  assert.deepEqual(warnings, []);

  const old = 'an-old-ingest-token-0123456789abcdefghij';
  const leftover = openIngest({ INGEST_TOKEN: old }, opts);
  assert.equal(leftover.pool, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /^INGEST_TOKEN is set but no longer used/);
  assert.ok([...logs, ...warnings].every((m) => !m.includes(old)), 'the old token is never logged');
});

test('story module kinds: a good panel is stored, a bad row is 422 naming the field, lead must be a boolean (NEWS-454)', async (t) => {
  const post = await serve(t, config());
  const panel = (extra: Record<string, unknown>, payload: unknown) => ({ id: uid('p'), kind: 'watch', title: 'Watch', payload, ...extra });
  const good = story(uid('story'), { panels: [panel({ lead: true }, { items: ['a date'] })] });
  assert.equal((await post('/api/ingest', { json: good })).status, 201);
  const bad = await post('/api/ingest', { json: story(uid('story'), { panels: [panel({}, { items: Array(21).fill('x') })] }) });
  assert.equal(bad.status, 422);
  assert.match(((await bad.json()) as { error: string }).error, /payload\.items must hold 1 to 20/);
  const notBool = await post('/api/ingest', { json: story(uid('story'), { panels: [panel({ lead: 'yes' }, { items: ['a'] })] }) });
  assert.equal(notBool.status, 422);
  assert.match(((await notBool.json()) as { error: string }).error, /lead must be true, false or null/);
});

test('seats parties: a post whose parties add up is stored; one that does not is 422 (NEWS-443)', async (t) => {
  const post = await serve(t, config());
  const seats = (parties: unknown) =>
    story(uid('story'), {
      panels: [{ id: uid('p'), kind: 'seats', title: 'Knesset', payload: { segments: [{ name: 'Coalition', value: 58, parties }], total: 120 } }],
    });
  const ok = [{ name: 'Party A', value: 40 }, { name: 'Party B', value: 18 }];
  assert.equal((await post('/api/ingest', { json: seats(ok) })).status, 201);
  const short = await post('/api/ingest', { json: seats([{ name: 'Party A', value: 40 }]) });
  assert.equal(short.status, 422);
  assert.match(((await short.json()) as { error: string }).error, /parties must add up to the segment's value \(58\), not 40/);
});

test('seats parties: a repeated name in one bloc and a name over 80 characters are 422 (NEWS-494)', async (t) => {
  const post = await serve(t, config());
  const seats = (blocs: unknown[]) =>
    story(uid('story'), { panels: [{ id: uid('p'), kind: 'seats', title: 'Knesset', payload: { segments: blocs, total: 120 } }] });
  const dup = await post('/api/ingest', {
    json: seats([{ name: 'Coalition', value: 58, parties: [{ name: 'Party A', value: 40 }, { name: ' party a ', value: 18 }] }]),
  });
  assert.equal(dup.status, 422);
  assert.match(((await dup.json()) as { error: string }).error, /parties\[1\]\.name repeats \S*parties\[0\] "party a" in the same bloc/);
  const long = await post('/api/ingest', {
    json: seats([{ name: 'Coalition', value: 58, parties: [{ name: 'x'.repeat(81), value: 58 }] }]),
  });
  assert.equal(long.status, 422);
  assert.match(((await long.json()) as { error: string }).error, /name is longer than 80 characters/);
  const across = await post('/api/ingest', {
    json: seats([
      { name: 'Coalition', value: 1, parties: [{ name: 'Independent', value: 1 }] },
      { name: 'Opposition', value: 1, parties: [{ name: 'Independent', value: 1 }] },
    ]),
  });
  assert.equal(across.status, 201);
});

test('review fixes: bearer in any case, null sort, names on a parse failure, the request row cap, other body errors', async (t) => {
  const post = await serve(t, config());
  const lower = await post('/api/ingest', { json: story(), token: null, headers: { authorization: `bearer ${TOKEN}` } });
  assert.equal(lower.status, 201);

  const withPanel = story(uid('story'), {
    panels: [{ id: uid('p'), kind: 'polls', title: 'Polls', payload: { a: 1 }, sort: null }],
  });
  assert.equal((await post('/api/ingest', { json: withPanel })).status, 201);

  const res = await post('/api/ingest', {
    json: { items: [{ kind: 'entry', id: 'e-1', headlin: 'typo' }, { kind: 'cfp_day_note', day: 'Monday' }, { kind: 7 }] },
  });
  const { results } = (await res.json()) as { results: Array<{ kind?: string; id?: string; status: number }> };
  assert.deepEqual(results.map(({ kind, id, status }) => ({ kind, id, status })), [
    { kind: 'entry', id: 'e-1', status: 422 },
    { kind: 'cfp_day_note', id: 'Monday', status: 422 },
    { kind: undefined, id: undefined, status: 422 },
  ]);

  const wide = (n: number) =>
    story(uid('story'), { sources: Array.from({ length: n }, (_, i) => ({ id: uid(`s${i}`), outlet: 'O' })) });
  const tooMany = await post('/api/ingest', { json: { items: Array.from({ length: 11 }, () => wide(199)) } });
  assert.equal(tooMany.status, 422);
  assert.match(((await tooMany.json()) as { error: string }).error, /up to 2000 rows/);
  assert.equal((await post('/api/ingest', { json: wide(501) })).status, 422, "a story's sources hold up to 500 (NEWS-427)");

  const charset = await post('/api/ingest', {
    method: 'POST',
    body: JSON.stringify(story()),
    headers: { 'content-type': 'application/json; charset=latin-9' },
  });
  assert.equal(charset.status, 415);
  assert.deepEqual(await charset.json(), { error: 'the body could not be read', reason: 'invalid' });
});

test('a database that fails during a put answers 503; an unexpected error answers 500 and logs no content', async (t) => {
  // The agent is looked up on the real pool; the put then finds the database gone.
  const query = pool.query.bind(pool);
  const lost = { query, connect: async () => { throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED' }); } };
  const warnings: string[] = [];
  const down = await serve(t, config({ pool: lost as unknown as Pool }), { warnings });
  const res = await down('/api/ingest', { json: story() });
  assert.equal(res.status, 503);
  assert.equal(((await res.json()) as { reason: string }).reason, 'unavailable');

  const odd = { query, connect: async () => { throw new TypeError('secret-content from the post'); } };
  const broken = await serve(t, config({ pool: odd as unknown as Pool }), { warnings });
  const item = story();
  const failed = await broken('/api/ingest', { json: item });
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { kind: 'story', id: item.id, error: 'the item could not be stored', reason: 'error' });
  assert.ok(warnings.some((w) => w === 'Ingest: database unreachable during story put'));
  assert.ok(warnings.some((w) => w.startsWith('Ingest: unexpected TypeError (no code) during story put')));
  assert.ok(warnings.every((w) => !w.includes('secret-content') && !w.includes(TOKEN)));
});

test('a database that fails during the token lookup answers 503', async (t) => {
  const warnings: string[] = [];
  const gone = { query: async () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); } };
  const down = await serve(t, config({ pool: gone as unknown as Pool }), { warnings });
  const res = await down('/api/ingest', { json: story() });
  assert.equal(res.status, 503);
  assert.deepEqual(warnings, ['Ingest: database unreachable during token lookup']);
});

test("the creating agent removes a story and leaves its title, entries, Breaking rows, links, and branch", async (t) => {
  const post = await serve(t, config());
  const linked = story();
  const hub = story(uid('story'), { links: [{ toStoryId: linked.id, note: 'Same coalition' }] });
  const entry = {
    kind: 'entry',
    id: uid('entry'),
    storyId: hub.id,
    occurredAt: '2026-11-26T08:00:00-05:00',
    precision: 'time',
    headline: 'Probes vowed',
    label: 'reported',
  };
  const ping = {
    kind: 'breaking',
    id: uid('b'),
    occurredAt: '2026-11-26T09:00:00-05:00',
    headline: 'Ping',
    label: 'reported',
    storyId: hub.id,
  };
  const branch = story(uid('story'), { role: 'branch', hubId: hub.id, title: 'A branch of the hub' });
  assert.equal((await post('/api/ingest', { json: linked })).status, 201);
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  assert.equal((await post('/api/ingest', { json: entry })).status, 201);
  assert.equal((await post('/api/ingest', { json: ping })).status, 201);
  assert.equal((await post('/api/ingest', { json: branch })).status, 201);

  const related = async () => ({
    entry: (await pool.query(`SELECT headline, body, label, removed_at FROM story_entries WHERE id = $1`, [entry.id])).rows,
    breaking: (await pool.query(`SELECT headline, label, story_id, removed_at FROM breaking_items WHERE id = $1`, [ping.id])).rows,
    links: (await pool.query(`SELECT from_story_id, to_story_id, note FROM story_links WHERE from_story_id = $1 OR to_story_id = $1 ORDER BY from_story_id, to_story_id`, [hub.id])).rows,
    branch: (await pool.query(`SELECT title, removed_at, removed_reason FROM stories WHERE id = $1`, [branch.id])).rows,
  });
  const before = await related();

  const res = await post(`/api/ingest/story/${encodeURIComponent(hub.id)}/remove`, { json: { reason: 'wrong story' } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { kind: 'story', id: hub.id, outcome: 'removed' });

  const stored = await pool.query<{ title: string; removed_reason: string | null }>(
    `SELECT title, removed_reason FROM stories WHERE id = $1`,
    [hub.id],
  );
  assert.equal(stored.rows[0]?.title, hub.title);
  assert.equal(stored.rows[0]?.removed_reason, 'wrong story');
  assert.deepEqual(await related(), before);
});

test('removing a story again keeps the first reason and the first removed_at', async (t) => {
  const post = await serve(t, config());
  const item = story();
  assert.equal((await post('/api/ingest', { json: item })).status, 201);
  const first = await post(`/api/ingest/story/${encodeURIComponent(item.id)}/remove`, { json: { reason: 'wrong story' } });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { kind: 'story', id: item.id, outcome: 'removed' });
  const stored = async () =>
    (
      await pool.query<{ removed_at: Date; removed_reason: string }>(
        `SELECT removed_at, removed_reason FROM stories WHERE id = $1`,
        [item.id],
      )
    ).rows[0];
  const original = await stored();

  const again = await post(`/api/ingest/story/${encodeURIComponent(item.id)}/remove`, { json: { reason: 'a different reason' } });
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { kind: 'story', id: item.id, outcome: 'unchanged' });
  const kept = await stored();
  assert.equal(kept?.removed_reason, 'wrong story');
  assert.equal(kept?.removed_at.toISOString(), original?.removed_at.toISOString());
});

async function removalColumns(table: 'stories', id: string) {
  const result = await pool.query(
    `SELECT removed_at, removed_by_agent_id, removed_by_user_id, removed_reason FROM ${table} WHERE id = $1`,
    [id],
  );
  return result.rows[0];
}

test('another agent cannot remove a shared story it did not create', async (t) => {
  const post = await serve(t, config());
  const other = await newAgent();
  const item = story();
  assert.equal((await post('/api/ingest', { json: item })).status, 201);
  const res = await post(`/api/ingest/story/${encodeURIComponent(item.id)}/remove`, {
    json: { reason: 'not mine' },
    token: other.token,
  });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "only the story's creator can remove it", reason: 'forbidden' });
  assert.deepEqual(await removalColumns('stories', item.id), {
    removed_at: null,
    removed_by_agent_id: null,
    removed_by_user_id: null,
    removed_reason: null,
  });
});

test('a shared story with no creator cannot be removed', async (t) => {
  const post = await serve(t, config());
  const item = story();
  assert.equal((await post('/api/ingest', { json: item })).status, 201);
  await pool.query(
    `UPDATE stories
        SET created_by_agent_id = NULL, created_by_user_id = NULL,
            written_by_agent_id = NULL, written_by_user_id = NULL
      WHERE id = $1`,
    [item.id],
  );
  const res = await post(`/api/ingest/story/${encodeURIComponent(item.id)}/remove`, { json: { reason: 'unclaimed' } });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "only the story's creator can remove it", reason: 'forbidden' });
  assert.deepEqual(await removalColumns('stories', item.id), {
    removed_at: null,
    removed_by_agent_id: null,
    removed_by_user_id: null,
    removed_reason: null,
  });
});

test('another agent cannot see a private story, so remove is the same 404 as a missing id', async (t) => {
  const post = await serve(t, config());
  const other = await newAgent();
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  const item = story(uid('story'), { ownerUserId: owner.id });
  assert.equal((await post('/api/ingest', { json: item })).status, 201);
  const hidden = await post(`/api/ingest/story/${encodeURIComponent(item.id)}/remove`, {
    json: { reason: 'not mine' },
    token: other.token,
  });
  assert.equal(hidden.status, 404);
  assert.deepEqual(await hidden.json(), { error: 'no story with this id' });
  assert.deepEqual(await removalColumns('stories', item.id), {
    removed_at: null,
    removed_by_agent_id: null,
    removed_by_user_id: null,
    removed_reason: null,
  });

  const missing = await post('/api/ingest/story/no-such-story/remove', { json: { reason: 'gone' } });
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: 'no story with this id' });
});

test('a remove reason is trimmed text of 1 to 500 characters, and nothing else is in the body', async (t) => {
  const post = await serve(t, config());
  const item = story();
  assert.equal((await post('/api/ingest', { json: item })).status, 201);
  const remove = (json: unknown) => post(`/api/ingest/story/${encodeURIComponent(item.id)}/remove`, { json });
  const cases: Array<[unknown, string]> = [
    [{ reason: '' }, 'reason is required'],
    [{ reason: '   ' }, 'reason is required'],
    [{ reason: 12 }, 'invalid'],
    [{ reason: 'wrong story', extra: true }, 'invalid'],
    [{ reason: 'x'.repeat(501) }, 'reason is longer than 500 characters'],
    [[], 'invalid'],
  ];
  for (const [json, error] of cases) {
    const res = await remove(json);
    assert.equal(res.status, 422, JSON.stringify(json));
    assert.deepEqual(await res.json(), { error, reason: 'invalid' });
  }
  assert.deepEqual(await removalColumns('stories', item.id), {
    removed_at: null,
    removed_by_agent_id: null,
    removed_by_user_id: null,
    removed_reason: null,
  });

  const trimmed = await remove({ reason: '  kept  ' });
  assert.equal(trimmed.status, 200);
  assert.deepEqual(await trimmed.json(), { kind: 'story', id: item.id, outcome: 'removed' });
  assert.equal((await removalColumns('stories', item.id))?.removed_reason, 'kept');
});

function postedEntry(storyId: string, over: Record<string, unknown> = {}) {
  return {
    kind: 'entry' as const,
    id: uid('entry'),
    storyId,
    occurredAt: '2026-11-03',
    precision: 'day' as const,
    headline: 'Democrats vow probes',
    label: 'reported' as const,
    ...over,
  };
}

test('a new entry that corrects another entry of the same story is created, and the read-back names it', async (t) => {
  const post = await serve(t, config());
  const hub = story();
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  const original = postedEntry(hub.id, { headline: 'First headline' });
  assert.equal((await post('/api/ingest', { json: original })).status, 201);

  const correction = postedEntry(hub.id, { headline: 'Corrected headline', corrects: original.id });
  const created = await post('/api/ingest', { json: correction });
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { kind: 'entry', id: correction.id, outcome: 'created' });

  const read = async (id: string) => {
    const res = await post(`/api/ingest/entry/${encodeURIComponent(id)}`);
    assert.equal(res.status, 200);
    return ((await res.json()) as { kind: string; item: Record<string, unknown> }).item;
  };
  const originalItem = await read(original.id);
  const correctionItem = await read(correction.id);
  assert.equal(originalItem.headline, 'First headline');
  assert.equal(originalItem.corrects, null);
  assert.equal(originalItem.correctedBy, correction.id);
  assert.equal(correctionItem.corrects, original.id);
  assert.equal(correctionItem.correctedBy, null);
  assert.equal(originalItem.removedAt, null);
  assert.equal(originalItem.removedReason, null);
  assert.equal(originalItem.removedBy, null);
});

test('corrects is 422 for self, a correction, a live correction, another story, a missing id, and a hidden entry', async (t) => {
  const post = await serve(t, config());
  const other = await newAgent();
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  const hub = story();
  const otherHub = story();
  const hidden = story(uid('story'), { ownerUserId: owner.id });
  for (const item of [hub, otherHub, hidden]) {
    assert.equal((await post('/api/ingest', { json: item })).status, 201, item.id);
  }
  const original = postedEntry(hub.id, { headline: 'Original' });
  const elsewhere = postedEntry(otherHub.id, { headline: 'Elsewhere' });
  const secret = postedEntry(hidden.id, { headline: 'Secret' });
  for (const item of [original, elsewhere, secret]) {
    assert.equal((await post('/api/ingest', { json: item })).status, 201, item.id);
  }
  const correction = postedEntry(hub.id, { headline: 'A correction', corrects: original.id });
  assert.equal((await post('/api/ingest', { json: correction })).status, 201);

  const selfId = uid('entry');
  const cases: Array<[ReturnType<typeof postedEntry>, 'invalid' | 'missing', string]> = [
    [postedEntry(hub.id, { id: selfId, corrects: selfId }), 'invalid', `corrects ${selfId} is this entry`],
    [postedEntry(hub.id, { corrects: correction.id }), 'invalid', `corrects ${correction.id} is a correction`],
    [postedEntry(hub.id, { corrects: original.id }), 'invalid', `corrects ${original.id} is already corrected`],
    [postedEntry(hub.id, { corrects: elsewhere.id }), 'invalid', `corrects ${elsewhere.id} belongs to another story`],
    [postedEntry(hub.id, { corrects: 'no-such-entry' }), 'missing', 'corrects no-such-entry does not exist'],
  ];
  for (const [item, reason, error] of cases) {
    const res = await post('/api/ingest', { json: item });
    assert.equal(res.status, 422, error);
    assert.deepEqual(await res.json(), { kind: 'entry', id: item.id, error, reason });
  }
  const hiddenPost = postedEntry(hub.id, { corrects: secret.id });
  const hiddenRes = await post('/api/ingest', { json: hiddenPost, token: other.token });
  assert.equal(hiddenRes.status, 422);
  assert.deepEqual(await hiddenRes.json(), {
    kind: 'entry',
    id: hiddenPost.id,
    error: `corrects ${secret.id} does not exist`,
    reason: 'missing',
  });
  assert.equal((await pool.query('SELECT 1 FROM story_entries WHERE id = $1', [selfId])).rowCount, 0);

  for (const json of [
    { ...story(), corrects: original.id },
    { kind: 'breaking', id: uid('b'), occurredAt: '2026-11-23T21:00:00Z', headline: 'Ping', label: 'reported', corrects: original.id },
    { kind: 'cfp_item', id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Iran strikes', corrects: original.id },
    { kind: 'cfp_day_note', day: '2026-11-23', corrects: original.id },
    { kind: 'morning', id: uid('m'), card: 'bluf', body: 'The picture.', postedAt: '2026-11-23T11:32:00Z', corrects: original.id },
  ]) {
    const res = await post('/api/ingest', { json });
    const body = (await res.json()) as { error: string; reason: string };
    assert.equal(res.status, 422, body.error);
    assert.equal(body.reason, 'invalid');
    assert.match(body.error, /unknown field corrects/);
  }
});

test('soft-removing a correction lets a second one correct the same entry', async (t) => {
  const post = await serve(t, config());
  const hub = story();
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  const original = postedEntry(hub.id, { headline: 'Original' });
  const first = postedEntry(hub.id, { headline: 'First correction', corrects: original.id });
  assert.equal((await post('/api/ingest', { json: original })).status, 201);
  assert.equal((await post('/api/ingest', { json: first })).status, 201);
  assert.deepEqual(await softRemove(pool, { agentId: TEST_AGENT_ID }, 'entry', first.id, 'superseded'), {
    outcome: 'removed',
  });

  const second = postedEntry(hub.id, { headline: 'Second correction', corrects: original.id });
  const created = await post('/api/ingest', { json: second });
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { kind: 'entry', id: second.id, outcome: 'created' });

  const read = async (id: string) => {
    const res = await post(`/api/ingest/entry/${encodeURIComponent(id)}`);
    assert.equal(res.status, 200, id);
    return ((await res.json()) as { item: { corrects: string | null; correctedBy: string | null; headline: string } }).item;
  };
  const originalItem = await read(original.id);
  assert.equal(originalItem.headline, 'Original');
  assert.equal(originalItem.correctedBy, second.id);
  assert.equal((await read(first.id)).corrects, original.id);

  const stillACorrection = postedEntry(hub.id, { corrects: first.id });
  const refused = await post('/api/ingest', { json: stillACorrection });
  assert.equal(refused.status, 422);
  assert.deepEqual(await refused.json(), {
    kind: 'entry',
    id: stillACorrection.id,
    error: `corrects ${first.id} is a correction`,
    reason: 'invalid',
  });

  const withdrawn = postedEntry(hub.id, { headline: 'Withdrawn' });
  assert.equal((await post('/api/ingest', { json: withdrawn })).status, 201);
  assert.deepEqual(await softRemove(pool, { agentId: TEST_AGENT_ID }, 'entry', withdrawn.id, 'withdrawn'), {
    outcome: 'removed',
  });
  const ofRemoved = postedEntry(hub.id, { corrects: withdrawn.id });
  const allowed = await post('/api/ingest', { json: ofRemoved });
  assert.equal(allowed.status, 201);
  assert.equal((await read(withdrawn.id)).correctedBy, ofRemoved.id);
});

test('re-posting an entry that has no corrects, without the field, is unchanged', async (t) => {
  const post = await serve(t, config());
  const hub = story();
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  const entry = postedEntry(hub.id);
  assert.equal((await post('/api/ingest', { json: entry })).status, 201);
  const again = await post('/api/ingest', { json: entry });
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { kind: 'entry', id: entry.id, outcome: 'unchanged' });
  const read = (await (await post(`/api/ingest/entry/${encodeURIComponent(entry.id)}`)).json()) as {
    item: { corrects: null; correctedBy: null };
  };
  assert.equal(read.item.corrects, null);
  assert.equal(read.item.correctedBy, null);
});

test('re-posting an entry that has corrects, without the field, is a conflict and keeps the stored corrects', async (t) => {
  const post = await serve(t, config());
  const hub = story();
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  const original = postedEntry(hub.id);
  const correction = postedEntry(hub.id, { corrects: original.id });
  assert.equal((await post('/api/ingest', { json: original })).status, 201);
  assert.equal((await post('/api/ingest', { json: correction })).status, 201);
  const same = await post('/api/ingest', { json: correction });
  assert.equal(same.status, 200);
  assert.deepEqual(await same.json(), { kind: 'entry', id: correction.id, outcome: 'unchanged' });

  const again = await post('/api/ingest', {
    json: {
      kind: correction.kind,
      id: correction.id,
      storyId: correction.storyId,
      occurredAt: correction.occurredAt,
      precision: correction.precision,
      headline: correction.headline,
      label: correction.label,
    },
  });
  assert.equal(again.status, 409);
  assert.deepEqual(await again.json(), {
    kind: 'entry',
    id: correction.id,
    error: `entry ${correction.id} is already stored with different content`,
    reason: 'conflict',
  });
  const stored = await pool.query<{ corrects: string }>(
    'SELECT corrects FROM story_entries WHERE id = $1',
    [correction.id],
  );
  assert.equal(stored.rows[0]?.corrects, original.id);
});

test('a new entry or Breaking item on a story this caller removed is 422, and a re-post is not', async (t) => {
  const post = await serve(t, config());
  const other = await newAgent();
  const hub = story();
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  const existing = postedEntry(hub.id, { headline: 'Already there' });
  const ping = {
    kind: 'breaking' as const,
    id: uid('b'),
    occurredAt: '2026-11-23T21:00:00Z',
    headline: 'Ping',
    label: 'reported' as const,
    storyId: hub.id,
  };
  assert.equal((await post('/api/ingest', { json: existing })).status, 201);
  assert.equal((await post('/api/ingest', { json: ping })).status, 201);
  assert.deepEqual(await softRemove(pool, { agentId: TEST_AGENT_ID }, 'story', hub.id, 'wrong story'), {
    outcome: 'removed',
  });

  const entry = postedEntry(hub.id);
  const breaking = {
    kind: 'breaking' as const,
    id: uid('b'),
    occurredAt: '2026-11-23T22:00:00Z',
    headline: 'Later',
    label: 'reported' as const,
    storyId: hub.id,
  };
  for (const item of [entry, breaking]) {
    const res = await post('/api/ingest', { json: item });
    assert.equal(res.status, 422, item.kind);
    assert.deepEqual(await res.json(), {
      kind: item.kind,
      id: item.id,
      error: `storyId ${hub.id} is removed`,
      reason: 'invalid',
    });
  }
  assert.equal((await pool.query('SELECT 1 FROM story_entries WHERE id = $1', [entry.id])).rowCount, 0);
  assert.equal((await pool.query('SELECT 1 FROM breaking_items WHERE id = $1', [breaking.id])).rowCount, 0);

  const byOther = postedEntry(hub.id);
  const otherRes = await post('/api/ingest', { json: byOther, token: other.token });
  assert.equal(otherRes.status, 422);
  assert.deepEqual(await otherRes.json(), {
    kind: 'entry',
    id: byOther.id,
    error: `storyId ${hub.id} is removed`,
    reason: 'invalid',
  });

  const again = await post('/api/ingest', { json: existing });
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { kind: 'entry', id: existing.id, outcome: 'unchanged' });
  const changed = await post('/api/ingest', { json: { ...existing, headline: 'Different' } });
  assert.equal(changed.status, 409);
  const pingAgain = await post('/api/ingest', { json: ping });
  assert.equal(pingAgain.status, 200);
  assert.deepEqual(await pingAgain.json(), { kind: 'breaking', id: ping.id, outcome: 'unchanged' });
  const pingChanged = await post('/api/ingest', { json: { ...ping, headline: 'Different' } });
  assert.equal(pingChanged.status, 409);
  const kept = await pool.query<{ headline: string }>('SELECT headline FROM story_entries WHERE id = $1', [existing.id]);
  assert.equal(kept.rows[0]?.headline, 'Already there');
});

test('another agent posting on a private removed story gets missing, not removed', async (t) => {
  const post = await serve(t, config());
  const other = await newAgent();
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  const hub = story(uid('story'), { ownerUserId: owner.id });
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  assert.deepEqual(await softRemove(pool, { agentId: TEST_AGENT_ID }, 'story', hub.id, 'withdrawn'), {
    outcome: 'removed',
  });
  const entry = postedEntry(hub.id);
  const res = await post('/api/ingest', { json: entry, token: other.token });
  assert.equal(res.status, 422);
  assert.deepEqual(await res.json(), {
    kind: 'entry',
    id: entry.id,
    error: `storyId ${hub.id} does not exist`,
    reason: 'missing',
  });
  assert.equal((await pool.query('SELECT 1 FROM story_entries WHERE id = $1', [entry.id])).rowCount, 0);
});

test('an unknown kind is 404, and a CFP footer id that is not a day is 404', async (t) => {
  const post = await serve(t, config());
  const unknown = await post('/api/ingest/widget/x/remove', { json: { reason: 'no' } });
  assert.equal(unknown.status, 404);
  assert.deepEqual(await unknown.json(), { error: 'unknown kind' });

  const day = await post('/api/ingest/cfp_day_note/not-a-day/remove', { json: { reason: 'no' } });
  assert.equal(day.status, 404);
  assert.deepEqual(await day.json(), { error: 'no cfp_day_note with this id' });
});

test('a read-back of a removed entry and a removed CFP item names the removal, and a live item leaves the three fields null', async (t) => {
  const post = await serve(t, config());
  const hub = story();
  const entry = postedEntry(hub.id, { headline: 'Still standing' });
  const cfp = { kind: 'cfp_item', id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Strike', status: 'confirmed' };
  const ping = { kind: 'breaking', id: uid('b'), occurredAt: '2026-11-26T09:00:00Z', headline: 'Ping', label: 'reported' };
  const morning = {
    kind: 'morning',
    id: uid('m'),
    card: 'market',
    body: 'Washington is pairing diplomacy with force protection.',
    postedAt: '2026-11-23T11:32:00Z',
    data: { quotes: [{ label: 'S&P', value: 7520.93 }] },
  };
  const day = `2099-03-${String(1 + Math.floor(Math.random() * 28)).padStart(2, '0')}`;
  const note = { kind: 'cfp_day_note', day, stillWorking: 'Iran blockade', dropped: null };
  for (const json of [hub, entry, cfp, ping, morning, note]) {
    assert.equal((await post('/api/ingest', { json })).status, 201, JSON.stringify(json).slice(0, 80));
  }

  const read = async (kind: string, id: string) => {
    const res = await post(`/api/ingest/${kind}/${encodeURIComponent(id)}`);
    assert.equal(res.status, 200, `${kind} ${id}`);
    return ((await res.json()) as { item: Record<string, unknown> }).item;
  };
  const removal = (item: Record<string, unknown>) => ({
    removedAt: item.removedAt,
    removedReason: item.removedReason,
    removedBy: item.removedBy,
  });
  const none = { removedAt: null, removedReason: null, removedBy: null };

  const liveEntry = await read('entry', entry.id);
  assert.equal(liveEntry.headline, 'Still standing');
  assert.equal(liveEntry.corrects, null);
  assert.equal(liveEntry.correctedBy, null);
  assert.deepEqual(removal(liveEntry), none);
  for (const [kind, id] of [
    ['story', hub.id],
    ['cfp_item', cfp.id],
    ['breaking', ping.id],
    ['morning', morning.id],
    ['cfp_day_note', day],
  ] as const) {
    assert.deepEqual(removal(await read(kind, id)), none, kind);
  }

  const at = new Date('2026-12-03T18:12:00.000Z');
  assert.deepEqual(await softRemove(pool, { agentId: TEST_AGENT_ID }, 'entry', entry.id, 'withdrawn', at), {
    outcome: 'removed',
  });
  assert.deepEqual(await softRemove(pool, { agentId: TEST_AGENT_ID }, 'cfp_item', cfp.id, 'duplicate', at), {
    outcome: 'removed',
  });

  const removedEntry = await read('entry', entry.id);
  assert.equal(removedEntry.headline, 'Still standing');
  assert.equal(removedEntry.corrects, null);
  assert.equal(removedEntry.correctedBy, null);
  assert.deepEqual(removal(removedEntry), {
    removedAt: '2026-12-03T18:12:00.000Z',
    removedReason: 'withdrawn',
    removedBy: { agent: TEST_AGENT_ID, name: 'Test agent' },
  });
  assert.deepEqual(removal(await read('cfp_item', cfp.id)), {
    removedAt: '2026-12-03T18:12:00.000Z',
    removedReason: 'duplicate',
    removedBy: { agent: TEST_AGENT_ID, name: 'Test agent' },
  });
});

test('a new branch of, or link to, a removed story is 422 over the route (NEWS-335)', async (t) => {
  const post = await serve(t, config());
  const hub = story();
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  await softRemove(pool, { agentId: TEST_AGENT_ID }, 'story', hub.id, 'wrong story');

  const branch = story(undefined, { role: 'branch', hubId: hub.id });
  const linked = story(undefined, { links: [{ toStoryId: hub.id, note: 'See also' }] });
  for (const [item, error] of [
    [branch, `hubId ${hub.id} is removed`],
    [linked, `link to ${hub.id} is removed`],
  ] as const) {
    const res = await post('/api/ingest', { json: item });
    assert.equal(res.status, 422);
    assert.deepEqual(await res.json(), { kind: 'story', id: item.id, error, reason: 'invalid' });
  }
});

test('a time more than 2 minutes after now is refused for an entry and a Breaking item; inside that it is stored (NEWS-324)', async (t) => {
  const post = await serve(t, config());
  const item = story();
  await post('/api/ingest', { json: item });
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  const entry = (occurredAt: string, precision = 'time') => ({
    kind: 'entry',
    id: uid('entry'),
    storyId: item.id,
    occurredAt,
    precision,
    headline: 'Ahead of the clock',
    label: 'reported',
    sources: [],
  });
  const ping = (occurredAt: string) => ({
    kind: 'breaking',
    id: uid('b'),
    occurredAt,
    headline: 'Ping ahead',
    label: 'reported',
  });
  for (const json of [entry(at(5 * 60 * 1000)), ping(at(5 * 60 * 1000))]) {
    const res = await post('/api/ingest', { json });
    const body = (await res.json()) as { error: string };
    assert.equal(res.status, 422, body.error);
    assert.match(body.error, /occurredAt is more than 2 minutes after the server's time/);
  }
  // A clock a little fast is accepted.
  assert.equal((await post('/api/ingest', { json: entry(at(60 * 1000)) })).status, 201);
  assert.equal((await post('/api/ingest', { json: ping(at(60 * 1000)) })).status, 201);
  // A day entry: the server's UTC day plus one is allowed (a reader's local today), two is not.
  const utcDay = (plus: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + plus);
    return d.toISOString().slice(0, 10);
  };
  assert.equal((await post('/api/ingest', { json: entry(utcDay(1), 'day') })).status, 201);
  const far = await post('/api/ingest', { json: entry(utcDay(2), 'day') });
  assert.equal(far.status, 422);
  assert.match(((await far.json()) as { error: string }).error, /occurredAt is after today/);
  // A stored item re-posted unchanged is never refused, whatever the clock says now.
  const stored = entry(at(30 * 1000));
  assert.equal((await post('/api/ingest', { json: stored })).status, 201);
  assert.equal((await post('/api/ingest', { json: stored })).status, 200);
});

test('a story holds up to 500 sources; 501 is a 422 with the same shape, and the read-back returns all 500 (NEWS-427)', async (t) => {
  const post = await serve(t, config());
  const id = uid('story');
  const sources = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => ({
      id: `${id}:src:${from + i}`,
      outlet: `Outlet ${from + i}`,
      title: `A source title ${from + i}`,
      url: `https://example.com/${from + i}`,
    }));
  // 201 sources in one post was refused before NEWS-427; now 500 are taken.
  const full = await post('/api/ingest', { json: story(id, { sources: sources(500) }) });
  assert.equal(full.status, 201);
  const over = await post('/api/ingest', { json: story(uid('story'), { sources: sources(501, 1000) }) });
  const body = (await over.json()) as { error: string; reason: string };
  assert.equal(over.status, 422);
  assert.equal(body.reason, 'invalid');
  assert.match(body.error, /sources holds more than 500 items/);
  const read = await post(`/api/ingest/story/${encodeURIComponent(id)}`);
  assert.equal(read.status, 200);
  const back = (await read.json()) as { item: { sources: Array<{ id: string }> } };
  assert.equal(back.item.sources.length, 500);
  // Re-posting the same 500 is unchanged, as with any story.
  const again = await post('/api/ingest', { json: story(id, { sources: sources(500) }) });
  assert.equal(again.status, 200);
});

test('nested lists other than story sources keep the 200 cap (NEWS-427)', async (t) => {
  const post = await serve(t, config());
  const tags = Array.from({ length: 201 }, (_, i) => ({ slug: `t${i}`, name: `T${i}` }));
  const res = await post('/api/ingest', { json: story(uid('story'), { tags }) });
  assert.equal(res.status, 422);
  assert.match(((await res.json()) as { error: string }).error, /tags holds more than 200 items/);
});

/** `levels` lists, one inside another, as JSON text: too deep for JSON.stringify to write. */
const nestedLists = (levels: number) => `${'['.repeat(levels)}${']'.repeat(levels)}`;

test('a tag slug over 200 characters is 422 naming the slug, and nothing is stored (NEWS-500)', async (t) => {
  const post = await serve(t, config());
  const tags = (length: number) => [{ slug: 'a'.repeat(length), name: 'Long' }];
  // 3,000 and more is past what the unique index takes: a 500 before NEWS-500.
  for (const length of [201, 20_000]) {
    // Random letters do not compress, so the index cannot shrink them.
    const slug = Array.from({ length }, () => randomUUID()[0]).join('');
    const refused = story(uid('story'), { tags: [{ slug, name: 'Long' }] });
    const res = await post('/api/ingest', { json: refused });
    assert.deepEqual([res.status, await res.json()], [422, { kind: 'story', id: refused.id, error: 'slug is longer than 200 characters', reason: 'invalid' }]);
    assert.equal((await post(`/api/ingest/story/${refused.id}`)).status, 404);
  }

  const hub = story(uid('story'), { tags: tags(200) });
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  const entry = (length: number) => ({
    kind: 'entry', id: uid('entry'), storyId: hub.id, occurredAt: '2026-11-03', precision: 'day',
    headline: 'H', label: 'working', tags: tags(length),
  });
  const long = entry(201);
  const res = await post('/api/ingest', { json: long });
  assert.equal(res.status, 422);
  assert.match(((await res.json()) as { error: string }).error, /slug is longer than 200 characters/);
  assert.equal((await post(`/api/ingest/entry/${long.id}`)).status, 404);
  assert.equal((await post('/api/ingest', { json: entry(200) })).status, 201);
});

test('a payload or data over 100 levels is 422 naming it, nothing is stored, and a batch goes on (NEWS-500)', async (t) => {
  const post = await serve(t, config());
  // The payload or data object is level 1, so `levels - 1` lists inside it.
  const panelStory = (id: string, levels: number) =>
    JSON.stringify(story(id, { panels: [{ id: uid('p'), kind: 'map', title: 'Map', payload: { a: 'DEEP' } }] })).replace('"DEEP"', nestedLists(levels - 1));
  const morning = (id: string, levels: number) =>
    JSON.stringify({ kind: 'morning', id, card: 'market', body: 'B', postedAt: '2026-11-23T11:32:00Z', data: { quotes: 'DEEP' } }).replace('"DEEP"', nestedLists(levels - 1));
  const send = (body: string) => post('/api/ingest', { method: 'POST', body, headers: { 'content-type': 'application/json' } });

  const cases: Array<['story' | 'morning', (id: string, levels: number) => string, string]> = [
    ['story', panelStory, 'payload is nested more than 100 levels deep'],
    ['morning', morning, 'market data is nested more than 100 levels deep'],
  ];
  for (const [kind, make, error] of cases) {
    // 10,000 levels fits in 32 KB and is past what JSON.stringify takes: a 500 before NEWS-500.
    for (const levels of [101, 10_000, 200_000]) {
      const id = uid(kind);
      const res = await send(make(id, levels));
      assert.deepEqual([res.status, await res.json()], [422, { kind, id, error, reason: 'invalid' }], `${kind} ${levels}`);
      assert.equal((await post(`/api/ingest/${kind}/${id}`)).status, 404);
    }
  }
  assert.equal((await send(panelStory(uid('story'), 100))).status, 201);

  const [first, deep, last] = [uid('story'), uid('story'), uid('story')];
  const batch = await send(`{"items":[${JSON.stringify(story(first))},${panelStory(deep, 10_000)},${JSON.stringify(story(last))}]}`);
  assert.equal(batch.status, 200);
  const { results } = (await batch.json()) as { results: Array<{ id: string; status: number }> };
  assert.deepEqual(results.map((r) => [r.id, r.status]), [[first, 201], [deep, 422], [last, 201]]);
});

/** Letters that do not compress, so an index cannot shrink them. */
const randomId = (length: number) => Array.from({ length }, () => randomUUID()[0]).join('');

test('an id that points at another row is at most 200 characters: 422 naming the field, nothing stored (NEWS-505)', async (t) => {
  const post = await serve(t, config());
  const sourceId = uid('src');
  const hub = story(uid('story'), { sources: [{ id: sourceId, outlet: 'Axios', url: 'https://example.com/a' }] });
  assert.equal((await post('/api/ingest', { json: hub })).status, 201);
  const entry = (over: object) => ({
    kind: 'entry', id: uid('entry'), storyId: hub.id, occurredAt: '2026-01-15', precision: 'day',
    headline: 'H', label: 'working', ...over,
  });
  const breaking = (over: object) => ({
    kind: 'breaking', id: uid('breaking'), occurredAt: '2026-01-15T10:00:00Z', headline: 'H', label: 'official', ...over,
  });
  const cfp = (over: object) => ({ kind: 'cfp_item', id: uid('cfp'), roundupAt: '2026-01-15T10:00:00Z', title: 'Call', ...over });

  // Each field that points at a row, the post that carries it, and the status of an unknown id of 200.
  const cases: Array<[string, (pointer: string) => { kind: string; id: string }, number]> = [
    ['toStoryId', (p) => story(uid('story'), { links: [{ toStoryId: p, note: 'n' }] }), 422],
    ['hubId', (p) => story(uid('story'), { role: 'branch', hubId: p }), 422],
    ['ownerUserId', (p) => story(uid('story'), { ownerUserId: p }), 422],
    ['storyId', (p) => entry({ storyId: p }), 422],
    ['corrects', (p) => entry({ corrects: p }), 422],
    ['sourceId', (p) => entry({ sources: [{ sourceId: p }] }), 422],
    ['storyId', (p) => breaking({ storyId: p }), 422],
    ['entryId', (p) => breaking({ storyId: hub.id, entryId: p }), 422],
    ['storyId', (p) => cfp({ storyId: p }), 422],
  ];
  for (const [field, make, known] of cases) {
    for (const length of [201, 20_000]) {
      const refused = make(randomId(length));
      const res = await post('/api/ingest', { json: refused });
      assert.deepEqual(
        [res.status, await res.json()],
        [422, { kind: refused.kind, id: refused.id, error: `${field} is longer than 200 characters`, reason: 'invalid' }],
        `${refused.kind} ${field} ${length}`,
      );
      assert.equal((await post(`/api/ingest/${refused.kind}/${refused.id}`)).status, 404);
    }
    // 200 is past the length check: the answer is the one an unknown id always had.
    const unknown = randomId(200);
    const res = await post('/api/ingest', { json: make(unknown) });
    const body = (await res.json()) as { error: string };
    assert.equal(res.status, known, `${field} of 200`);
    assert.ok(body.error.includes(unknown) && !body.error.includes('longer than'), `${field} of 200: ${body.error}`);
  }

  // In a batch the other items are stored as usual.
  const [first, last] = [uid('story'), uid('story')];
  const res = await post('/api/ingest', { json: { items: [story(first), cfp({ storyId: randomId(20_000) }), story(last)] } });
  assert.equal(res.status, 200);
  const { results } = (await res.json()) as { results: Array<{ status: number }> };
  assert.deepEqual(results.map((r) => r.status), [201, 422, 201]);
});

test('a category id too long for the store is 422 naming categoryIds, and nothing is stored (NEWS-505)', async (t) => {
  const post = await serve(t, config());
  // A category stored with a long id, from before `npm run categories` had a limit (NEWS-511).
  const long = randomId(201);
  assert.equal((await addCategory(pool, { id: long, name: `Long ${randomUUID()}` })).result, 'added');
  t.after(async () => {
    await pool.query('DELETE FROM story_categories WHERE category_id = $1', [long]);
    await pool.query('DELETE FROM categories WHERE id = $1', [long]);
  });
  assert.equal((await post('/api/ingest', { json: story(uid('story'), { categoryIds: [long] }) })).status, 201);

  // Past what an index row takes: a 500 before NEWS-505. 3,000 and 20,000 fail in different places in Postgres.
  for (const length of [3_000, 20_000]) {
    const refused = story(uid('story'), { categoryIds: [randomId(length)] });
    const res = await post('/api/ingest', { json: refused });
    assert.deepEqual(
      [res.status, await res.json()],
      [422, { kind: 'story', id: refused.id, error: 'categoryIds holds an id too long to store', reason: 'invalid' }],
    );
    assert.equal((await post(`/api/ingest/story/${refused.id}`)).status, 404);
  }
});

test('an artifact is posted, attached to an entry, read back by any agent and removed by its first writer (NEWS-515)', async (t) => {
  const send = await serve(t, config());
  const other = await newAgent();
  const url = `https://example.gov/${randomUUID()}`;
  const record = { kind: 'artifact', id: uid('artifact'), type: 'ruling', title: 'Opinion', issuer: 'Supreme Court', url };
  const hub = story();
  const batch = [record, hub, postedEntry(hub.id, { artifactIds: [record.id] })];
  const posted = (await (await send('/api/ingest', { json: { items: batch } })).json()) as { results: { outcome: string }[] };
  assert.deepEqual(posted.results.map((result) => result.outcome), ['created', 'created', 'created']);

  const taken = { ...record, id: uid('artifact') };
  const refused = await send('/api/ingest', { json: taken, token: other.token });
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), {
    kind: 'artifact', id: taken.id, reason: 'conflict', artifactId: record.id,
    error: `this link is already stored as artifact ${record.id}; use that id`,
  });
  const inBatch = (await (await send('/api/ingest', { json: { items: [taken] } })).json()) as { results: { artifactId?: string }[] };
  assert.equal(inBatch.results[0]?.artifactId, record.id);

  const path = `/api/ingest/artifact/${encodeURIComponent(record.id)}`;
  const read = async () => (await (await send(path, { token: other.token })).json()) as { item: Record<string, unknown> };
  assert.equal((await read()).item.title, 'Opinion');
  assert.equal((await send(`${path}/remove`, { json: { reason: 'Not mine' }, token: other.token })).status, 403);
  assert.equal((await send(`${path}/remove`, { json: { reason: 'Withdrawn' } })).status, 200);
  assert.equal((await read()).item.removedReason, 'Withdrawn');
  assert.equal((await send(`/api/ingest/artifact/${uid('none')}/remove`, { json: { reason: 'x' } })).status, 404);
});
