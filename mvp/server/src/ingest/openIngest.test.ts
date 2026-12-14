import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import { listCategories, storyCategorySeed } from '../store/postgres/categoryStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_TOKEN } from '../testing/dashboardTestDb.js';
import { createIngestRouter } from './ingestRoutes.js';
import { openIngest } from './openIngest.js';

test('ready() applies the schema and seeds the story categories, so a story can be tagged world (NEWS-406)', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const logs: string[] = [];
  const keepOpen = Object.assign(Object.create(pool), { end: async () => {} });
  const ingest = openIngest({ POSTGRES_PASSWORD: 'unused' }, { createPool: () => keepOpen, log: (m) => logs.push(m) });

  await ingest.ready();
  assert.deepEqual(await listCategories(pool), storyCategorySeed());
  assert.ok(logs.includes(`Seeded ${storyCategorySeed().length} story categories`), logs.join('\n'));

  // A later start adds nothing and says nothing about it.
  const again: string[] = [];
  await openIngest({ POSTGRES_PASSWORD: 'unused' }, { createPool: () => keepOpen, log: (m) => again.push(m) }).ready();
  assert.equal(again.some((m) => m.startsWith('Seeded')), false);

  await ensureTestAgent(pool);
  const app = express().use('/api/ingest', createIngestRouter(ingest));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ingest`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'story',
      id: 'storydesk:story:pilot',
      role: 'hub',
      title: 'Pilot',
      status: 'developing',
      categoryIds: ['world', 'israel'],
    }),
  });
  assert.equal(res.status, 201, await res.text());
  const tagged = await pool.query(
    `SELECT category_id FROM story_categories WHERE story_id = 'storydesk:story:pilot' ORDER BY category_id`,
  );
  assert.deepEqual(tagged.rows, [{ category_id: 'israel' }, { category_id: 'world' }]);
});

test('a failed category seed is logged and does not fail ready(), and ingest still takes a story', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  const warnings: string[] = [];
  const keepOpen = Object.assign(Object.create(pool), { end: async () => {} });
  const ingest = openIngest(
    { POSTGRES_PASSWORD: 'unused' },
    {
      createPool: () => keepOpen,
      log: () => {},
      warn: (m) => warnings.push(m),
      seedCategories: async () => {
        throw new Error('topics seed: topics must be an array');
      },
    },
  );
  await ingest.ready();
  assert.deepEqual(warnings, ['Category seed failed (topics seed: topics must be an array)']);
  assert.deepEqual(await listCategories(pool), []);

  await ensureTestAgent(pool);
  const app = express().use('/api/ingest', createIngestRouter(ingest));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ingest`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'story', id: 'storydesk:story:untagged', role: 'hub', title: 'Untagged', status: 'developing' }),
  });
  assert.equal(res.status, 201, await res.text());
});
