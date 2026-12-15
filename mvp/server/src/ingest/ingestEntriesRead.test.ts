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

/** The recent-entries read (NEWS-420): a story's latest entries for an agent, newest first. */

type Api = (path: string, init?: { json?: unknown; token?: string | null }) => Promise<Response>;

async function setup(t: TestContext): Promise<{ pool: Pool; api: Api; other: string; logs: string[] }> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  const token = generateAgentToken();
  await addAgent(pool, { name: 'Other agent', tokenHash: hashAgentToken(token) });
  const logs: string[] = [];
  const app = express().use(
    '/api/ingest',
    createIngestRouter({ pool, ready: () => Promise.resolve() }, { warn: () => {}, log: (line) => logs.push(line) }),
  );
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
  return { pool, api, other: token, logs };
}

const story = (id: string, over: object = {}) => ({ kind: 'story', id, role: 'hub', title: `Title ${id}`, status: 'developing', ...over });
const entry = (id: string, storyId: string, occurredAt: string, over: object = {}) => ({
  kind: 'entry',
  id,
  storyId,
  precision: 'time',
  occurredAt,
  headline: `Headline ${id}`,
  label: 'reported',
  ...over,
});

async function post(api: Api, json: unknown, token?: string): Promise<void> {
  const res = await api('/api/ingest', { json, ...(token === undefined ? {} : { token }) });
  assert.ok(res.status === 200 || res.status === 201, `post ${JSON.stringify(json)} answered ${res.status}`);
}

type EntryItem = {
  id: string;
  occurredAt: string;
  precision: string;
  headline: string;
  label: string;
  changes: string[];
  occurredUntil: string | null;
  corrects: string | null;
  sources: { url: string | null; label: string | null; sourceId: string | null }[];
};
const entries = async (api: Api, storyId: string, query = '', token?: string) => {
  const res = await api(`/api/ingest/story/${encodeURIComponent(storyId)}/entries${query}`, token === undefined ? {} : { token });
  return { status: res.status, body: (await res.json()) as { storyId?: string; items?: EntryItem[]; error?: string; reason?: string } };
};

test('entries come newest first (by time, then id), with their content, and removed ones left out', async (t) => {
  const { api, logs } = await setup(t);
  await post(api, story('s1'));
  await post(api, {
    items: [
      entry('e-old', 's1', '2026-12-10T08:00:00Z'),
      entry('e-b', 's1', '2026-12-12T08:00:00Z'),
      entry('e-a', 's1', '2026-12-12T08:00:00Z'),
      entry('e-new', 's1', '2026-12-13T09:30:00-05:00', {
        label: 'official',
        changes: ['Start moved to Wednesday'],
        sources: [
          { url: 'https://www.dhs.gov/news/1', label: 'DHS' },
          { url: 'https://www.cbp.gov/news/2', label: 'CBP' },
        ],
      }),
      entry('e-gone', 's1', '2026-12-14T08:00:00Z'),
    ],
  });
  const removed = await api('/api/ingest/entry/e-gone/remove', { json: { reason: 'withdrawn' } });
  assert.equal(removed.status, 200);

  const { status, body } = await entries(api, 's1');
  assert.equal(status, 200);
  assert.equal(body.storyId, 's1');
  assert.deepEqual(body.items?.map((e) => e.id), ['e-new', 'e-b', 'e-a', 'e-old']);
  const newest = body.items?.[0];
  assert.equal(newest?.occurredAt, '2026-12-13T14:30:00.000Z');
  assert.equal(newest?.precision, 'time');
  assert.equal(newest?.headline, 'Headline e-new');
  assert.equal(newest?.label, 'official');
  assert.deepEqual(newest?.changes, ['Start moved to Wednesday']);
  assert.deepEqual(newest?.sources.map((s) => [s.url, s.label]), [
    ['https://www.dhs.gov/news/1', 'DHS'],
    ['https://www.cbp.gov/news/2', 'CBP'],
  ]);
  assert.ok(newest?.sources.every((s) => 'sourceId' in s));
  assert.equal(newest?.occurredUntil, null);
  assert.equal(newest?.corrects, null);
  assert.deepEqual(body.items?.[3]?.changes, []);
  assert.match(logs.at(-1) ?? '', /^Ingest: entries read by agent test-agent: 4 entries$/);
});

test('limit: 10 by default, up to 50; a bad limit or any other parameter answers 422', async (t) => {
  const { api } = await setup(t);
  await post(api, story('s1'));
  const many = Array.from({ length: 55 }, (_, i) =>
    entry(`e${String(i).padStart(2, '0')}`, 's1', new Date(Date.UTC(2026, 11, 1) + i * 3600_000).toISOString()),
  );
  await post(api, { items: many });
  assert.equal((await entries(api, 's1')).body.items?.length, 10);
  assert.equal((await entries(api, 's1')).body.items?.[0]?.id, 'e54');
  assert.equal((await entries(api, 's1', '?limit=3')).body.items?.length, 3);
  assert.equal((await entries(api, 's1', '?limit=50')).body.items?.length, 50);
  for (const query of ['?limit=0', '?limit=51', '?limit=abc', '?limit=1&limit=2', '?cursor=x']) {
    const { status, body } = await entries(api, 's1', query);
    assert.equal(status, 422, query);
    assert.equal(body.reason, 'invalid');
  }
});

test('an unknown story answers 404; a story with no entries answers an empty list', async (t) => {
  const { api } = await setup(t);
  assert.equal((await entries(api, 'nope')).status, 404);
  await post(api, story('empty'));
  const { status, body } = await entries(api, 'empty');
  assert.equal(status, 200);
  assert.deepEqual(body.items, []);
});

test('a private story reads only for the agent that created it; a shared one for any agent', async (t) => {
  const { pool, api, other } = await setup(t);
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'h', displayName: 'O' });
  await post(api, story('private', { ownerUserId: owner.id }));
  await post(api, entry('p1', 'private', '2026-12-13T08:00:00Z'));
  await post(api, story('shared'));
  await post(api, entry('s1', 'shared', '2026-12-13T08:00:00Z'));

  assert.equal((await entries(api, 'private')).status, 200);
  const hidden = await entries(api, 'private', '', other);
  assert.equal(hidden.status, 404);
  assert.equal(hidden.body.error, 'no story with this id');
  assert.deepEqual((await entries(api, 'shared', '', other)).body.items?.map((e) => e.id), ['s1']);
});

test('the read needs an agent token', async (t) => {
  const { api } = await setup(t);
  await post(api, story('s1'));
  assert.equal((await api('/api/ingest/story/s1/entries', { token: null })).status, 401);
  assert.equal((await api('/api/ingest/story/s1/entries', { token: 'in_agent_not-a-real-token' })).status, 401);
});
