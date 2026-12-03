import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import express from 'express';
import type { Pool } from 'pg';
import { addAgent } from '../store/postgres/agentStore.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { createUser } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_TOKEN } from '../testing/dashboardTestDb.js';
import { generateAgentToken, hashAgentToken } from './agentToken.js';
import { createIngestRouter } from './ingestRoutes.js';

/** The list read (NEWS-264): fixed ids, so each test gets a schema of its own. */

type Api = (path: string, init?: { json?: unknown; token?: string | null }) => Promise<Response>;

async function setup(t: TestContext): Promise<{ pool: Pool; api: Api; other: { id: string; token: string } }> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  const token = generateAgentToken();
  const { agent } = await addAgent(pool, { name: 'Other agent', tokenHash: hashAgentToken(token) });
  const app = express().use('/api/ingest', createIngestRouter({ pool, ready: () => Promise.resolve() }, { warn: () => {} }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const api: Api = (path, { json, token: given = TEST_AGENT_TOKEN } = {}) =>
    fetch(`${base}${path}`, {
      method: json === undefined ? 'GET' : 'POST',
      headers: {
        ...(given === null ? {} : { authorization: `Bearer ${given}` }),
        ...(json === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: json === undefined ? null : JSON.stringify(json),
    });
  return { pool, api, other: { id: agent.id, token } };
}

const story = (id: string, over: object = {}) => ({
  kind: 'story',
  id,
  role: 'hub',
  title: `Title ${id}`,
  status: 'developing',
  ...over,
});
const entry = (id: string, storyId: string, over: object = {}) => ({
  kind: 'entry',
  id,
  storyId,
  precision: 'time',
  occurredAt: '2026-11-26T08:00:00Z',
  headline: `Headline ${id}`,
  label: 'reported',
  ...over,
});

async function post(api: Api, json: unknown, token?: string): Promise<void> {
  const res = await api('/api/ingest', { json, ...(token === undefined ? {} : { token }) });
  assert.ok(res.status === 200 || res.status === 201, `post ${JSON.stringify(json)} answered ${res.status}`);
}

type Item = {
  id: string;
  removed: boolean;
  latestEntry: { id: string; headline: string; occurredAt: string; precision: string } | null;
};
type Page = { items: Item[]; nextCursor: string | null };
const list = async (api: Api, query = '', token?: string): Promise<Page> => {
  const res = await api(`/api/ingest/story${query}`, token === undefined ? {} : { token });
  assert.equal(res.status, 200);
  return (await res.json()) as Page;
};

test('the list shows shared stories with their latest entry, and a private story only to its creator', async (t) => {
  const { pool, api, other } = await setup(t);
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  await post(api, story('s1', { lastCheckedAt: '2026-11-26T10:00:00Z', nextCheckAt: '2026-11-27T10:00:00Z' }));
  await post(api, story('s2'));
  await post(api, story('s3', { ownerUserId: owner.id }), other.token);
  await post(api, story('s4', { ownerUserId: owner.id }));
  await post(api, entry('e1', 's1', { occurredAt: '2026-11-26T08:00:00Z' }));
  await post(api, entry('e2', 's1', { occurredAt: '2026-11-26T09:00:00Z' }));
  await post(api, entry('e3', 's2', { precision: 'day', occurredAt: '2026-11-25', headline: 'A day' }));

  const mine = await list(api);
  assert.deepEqual(mine.items.map((i) => i.id), ['s1', 's2', 's4']);
  assert.equal(mine.nextCursor, null);
  assert.deepEqual(mine.items[0], {
    id: 's1',
    role: 'hub',
    hubId: null,
    title: 'Title s1',
    status: 'developing',
    lastCheckedAt: '2026-11-26T10:00:00.000Z',
    nextCheckAt: '2026-11-27T10:00:00.000Z',
    removed: false,
    latestEntry: { id: 'e2', headline: 'Headline e2', occurredAt: '2026-11-26T09:00:00.000Z', precision: 'time' },
  });
  assert.deepEqual(mine.items[1]?.latestEntry, {
    id: 'e3',
    headline: 'A day',
    occurredAt: '2026-11-25T00:00:00.000Z',
    precision: 'day',
  });
  assert.equal(mine.items[2]?.latestEntry, null);

  const theirs = await list(api, '', other.token);
  assert.deepEqual(theirs.items.map((i) => i.id), ['s1', 's2', 's3']);
});

test('a private story with no creator is listed for no agent', async (t) => {
  const { pool, api } = await setup(t);
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  await post(api, story('s1', { ownerUserId: owner.id }));
  await post(api, story('s2'));
  await pool.query("UPDATE stories SET created_by_agent_id = NULL, written_by_agent_id = NULL WHERE id = 's1'");
  assert.deepEqual((await list(api)).items.map((i) => i.id), ['s2']);
});

test('the latest entry is the greatest occurred_at, then the greatest id', async (t) => {
  const { api } = await setup(t);
  await post(api, story('s1'));
  await post(api, entry('a', 's1', { occurredAt: '2026-11-26T08:00:00Z' }));
  await post(api, entry('b', 's1', { occurredAt: '2026-11-26T08:00:00Z' }));
  await post(api, entry('c', 's1', { occurredAt: '2026-11-25T08:00:00Z' }));
  assert.equal((await list(api)).items[0]?.latestEntry?.id, 'b');
});

test('limit and cursor page through every story once; bad ones answer 422 invalid', async (t) => {
  const { api } = await setup(t);
  const ids = ['s1', 's2', 's3', 's4', 's5'];
  for (const id of ids) await post(api, story(id));

  const seen: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page: Page = await list(api, `?limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
    assert.ok(page.items.length <= 2);
    seen.push(...page.items.map((i) => i.id));
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== null && pages < 10);
  assert.deepEqual(seen, ids);
  assert.equal(pages, 3);
  assert.equal((await list(api, '?limit=200')).items.length, 5);

  const invalid = [
    '?limit=0',
    '?limit=201',
    '?limit=1.5',
    '?limit=abc',
    '?limit=',
    '?limit=-1',
    '?limit=1&limit=2',
    '?cursor=nope',
    `?cursor=${Buffer.from('{"after":"s1"}').toString('base64url')}`,
    `?cursor=${Buffer.from('s1').toString('base64url')}`,
  ];
  for (const query of invalid) {
    const res = await api(`/api/ingest/story${query}`);
    assert.equal(res.status, 422, query);
    assert.equal(((await res.json()) as { reason: string }).reason, 'invalid', query);
  }
});

test('the list needs a valid token and a database', async (t) => {
  const { api } = await setup(t);
  assert.equal((await api('/api/ingest/story', { token: null })).status, 401);
  assert.equal((await api('/api/ingest/story', { token: generateAgentToken() })).status, 401);
  assert.equal((await api('/api/ingest/story', { token: 'wrong' })).status, 401);

  const off = express().use('/api/ingest', createIngestRouter({ pool: null, ready: () => Promise.resolve() }));
  const server = off.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ingest/story`, {
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}` },
  });
  assert.equal(res.status, 503);
});

test("a removed shared story and the creator's removed private story stay listed, and the private one stays off another agent's list", async (t) => {
  const { pool, api, other } = await setup(t);
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  await post(api, story('live'));
  await post(api, story('shared'));
  await post(api, story('mine', { ownerUserId: owner.id }));
  for (const id of ['shared', 'mine']) {
    const res = await api(`/api/ingest/story/${id}/remove`, { json: { reason: 'withdrawn' } });
    assert.equal(res.status, 200, id);
  }

  const mine = await list(api);
  const flagged = Object.fromEntries(mine.items.map((item) => [item.id, item.removed]));
  assert.deepEqual(flagged, { live: false, mine: true, shared: true });

  const theirs = await list(api, '', other.token);
  assert.deepEqual(
    theirs.items.map((item) => item.id),
    ['live', 'shared'],
  );
  assert.equal(theirs.items.find((item) => item.id === 'shared')?.removed, true);
  assert.equal(theirs.items.some((item) => item.id === 'mine'), false);
});

test('the latest entry is the newest one that is not removed, and null when every entry is removed', async (t) => {
  const { api } = await setup(t);
  await post(api, story('s1'));
  await post(api, entry('older', 's1', { occurredAt: '2026-11-26T08:00:00Z' }));
  await post(api, entry('newer', 's1', { occurredAt: '2026-11-26T09:00:00Z' }));
  const removeNewer = await api('/api/ingest/entry/newer/remove', { json: { reason: 'superseded' } });
  assert.equal(removeNewer.status, 200);

  const afterNewer = (await list(api)).items[0];
  assert.equal(afterNewer?.removed, false);
  assert.equal(afterNewer?.latestEntry?.id, 'older');

  const removeOlder = await api('/api/ingest/entry/older/remove', { json: { reason: 'withdrawn' } });
  assert.equal(removeOlder.status, 200);
  const afterBoth = (await list(api)).items[0];
  assert.equal(afterBoth?.removed, false);
  assert.equal(afterBoth?.latestEntry, null);
});
