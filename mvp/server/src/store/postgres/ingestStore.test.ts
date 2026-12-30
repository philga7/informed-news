import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, test, type TestContext } from 'node:test';
import type { Pool, PoolClient } from 'pg';
import { hashAgentToken } from '../../ingest/agentToken.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_ID, TEST_WRITER, testPool } from '../../testing/dashboardTestDb.js';

const TEST_READER = { agentId: TEST_AGENT_ID };
import { ensureDashboardSchema, readStory } from './dashboardStore.js';
import {
  putBreakingItem,
  putCfpDayNote,
  putCfpItem,
  putEntry,
  putMorningItem,
  putStory,
  readIngested,
  type IngestedStory,
  type StoryPost,
} from './ingestStore.js';
import { featureStory } from './adminStories.js';
import { putArtifact } from './artifactStore.js';
import { addAgent, claimForAgent } from './agentStore.js';
import { reassignStory, type ReassignOutcome } from './dueChecks.js';
import { RemoveForbiddenError, removedOnText, softRemove } from './softRemove.js';
import { DashboardStoreError, type StoreErrorReason } from './storeSupport.js';
import { createCategory } from './storyDetailStore.js';
import { createUser } from './userStore.js';

before(async () => {
  const pool = testPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  try {
    await ensureDashboardSchema(pool);
    await ensureTestAgent(pool);
  } finally {
    await pool.end();
  }
});

function store(t: TestContext): Pool {
  const pool = testPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(() => pool.end());
  return pool;
}

const uid = (prefix: string) => `${prefix}:${randomUUID()}`;

async function refused(run: Promise<unknown>, reason: StoreErrorReason, message?: RegExp): Promise<void> {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof DashboardStoreError, String(error));
    assert.equal(error.reason, reason, error.message);
    if (message) assert.match(error.message, message);
    return true;
  });
}

async function user(pool: Pool) {
  return createUser(pool, {
    email: `${randomUUID()}@example.com`,
    passwordHash: 'hash',
    displayName: 'Reader',
  });
}

function storyPost(over: Partial<StoryPost> = {}): StoryPost {
  return { id: uid('story'), role: 'hub', title: 'Hub', status: 'developing', ...over };
}

test('a story post creates the story and its nested rows; the same post again changes nothing', async (t) => {
  const pool = store(t);
  const category = await createCategory(pool, { name: `Cat ${randomUUID()}` });
  const other = await putStory(pool, TEST_WRITER, storyPost());
  const post = storyPost({
    nowSummary: 'Talks resume',
    nowUpdatedAt: '2026-11-23 18:00-0500',
    sources: [{ id: uid('src'), outlet: 'Axios', url: 'https://example.com/a', groupLabel: 'US outlets' }],
    tags: [{ slug: 'ceasefire', name: '#ceasefire' }],
    categoryIds: [category.id],
    dates: [{ id: uid('date'), startsOn: '2026-11-27', endsOn: '2026-11-28', label: 'Vote' }],
    panels: [
      { id: uid('panel'), kind: 'seats', title: 'Seats', payload: { segments: [{ name: 'A', value: 61 }] } },
    ],
    links: [{ toStoryId: other.id, note: 'Same coalition' }],
  });

  assert.deepEqual(await putStory(pool, TEST_WRITER, post), { id: post.id, outcome: 'created' });
  assert.deepEqual(await putStory(pool, TEST_WRITER, post), { id: post.id, outcome: 'unchanged' });

  const read = (await readIngested(pool, 'story', post.id, TEST_READER)) as IngestedStory;
  assert.equal(read.nowUpdatedAt, '2026-11-23T23:00:00.000Z');
  assert.equal(read.sources[0]?.groupLabel, 'US outlets');
  assert.deepEqual(read.tags, [{ slug: 'ceasefire', name: '#ceasefire' }]);
  assert.deepEqual(read.categoryIds, [category.id]);
  assert.equal(read.dates[0]?.endsOn, '2026-11-28');
  assert.deepEqual(read.panels[0]?.payload, { segments: [{ name: 'A', value: 61 }] });
  assert.deepEqual(read.links, [{ fromStoryId: post.id, toStoryId: other.id, note: 'Same coalition' }]);
});

test('a story re-post replaces its fields, updates nested rows by id, and deletes nothing it leaves out', async (t) => {
  const pool = store(t);
  const sourceId = uid('src');
  const keptSource = uid('src');
  const post = storyPost({
    status: 'developing',
    sources: [
      { id: sourceId, outlet: 'Axios' },
      { id: keptSource, outlet: 'Reuters' },
    ],
    tags: [{ slug: 'talks', name: 'Talks' }],
  });
  await putStory(pool, TEST_WRITER, post);

  const update = {
    ...post,
    status: 'stalled' as const,
    nowSummary: 'No change',
    sources: [{ id: sourceId, outlet: 'Axios', title: 'Probes vowed' }],
    tags: [{ slug: 'talks', name: '#talks' }],
  };
  assert.equal((await putStory(pool, TEST_WRITER, update)).outcome, 'updated');
  const read = (await readIngested(pool, 'story', post.id, TEST_READER)) as IngestedStory;
  assert.equal(read.status, 'stalled');
  assert.equal(read.nowSummary, 'No change');
  assert.deepEqual(
    read.sources.map((source) => [source.id, source.title]).sort(),
    [
      [keptSource, null],
      [sourceId, 'Probes vowed'],
    ].sort(),
  );
  assert.deepEqual(read.tags, [{ slug: 'talks', name: '#talks' }]);

  // A nested change alone still counts as an update.
  assert.equal(
    (await putStory(pool, TEST_WRITER, { ...update, sources: [{ id: sourceId, outlet: 'Axios', title: 'Changed' }] })).outcome,
    'updated',
  );

  await refused(
    putStory(pool, TEST_WRITER, { ...update, role: 'branch', hubId: (await putStory(pool, TEST_WRITER, storyPost())).id }),
    'conflict',
    /role and hub cannot change/,
  );
});

test('a nested id that belongs to another story, a repeated id, or a missing category is refused', async (t) => {
  const pool = store(t);
  const first = storyPost({ sources: [{ id: uid('src'), outlet: 'Axios' }] });
  await putStory(pool, TEST_WRITER, first);
  const taken = first.sources?.[0]?.id ?? '';
  const second = storyPost({ sources: [{ id: taken, outlet: 'Axios' }] });
  await refused(putStory(pool, TEST_WRITER, second), 'conflict', /belongs to another story/);
  assert.equal(await readStory(pool, second.id), null, 'nothing of a refused post is kept');

  await refused(
    putStory(pool, TEST_WRITER, storyPost({ dates: [
      { id: 'd1', startsOn: '2026-11-27', label: 'A' },
      { id: 'd1', startsOn: '2026-11-28', label: 'B' },
    ] })),
    'invalid',
    /listed twice/,
  );
  await refused(putStory(pool, TEST_WRITER, storyPost({ categoryIds: ['no-such-category'] })), 'missing');
  await refused(
    putStory(pool, TEST_WRITER, storyPost({ panels: [{ id: uid('p'), kind: 'seats', title: 'Seats', payload: { segments: [] } }] })),
    'invalid',
    /segments must hold/,
  );
  await refused(
    putStory(
      pool,
      TEST_WRITER,
      storyPost({
        panels: [
          { id: uid('p'), kind: 'seats', title: 'Seats', payload: { segments: [{ name: 'A', value: 70 }], total: 60 } },
        ],
      }),
    ),
    'invalid',
    /total must be at least/,
  );
  await refused(putStory(pool, TEST_WRITER, storyPost({ id: 'bad id' })), 'invalid', /id must be/);
});

test('private stories: the owner is a user id, may change or clear, and the branch rules hold', async (t) => {
  const pool = store(t);
  const reader = await user(pool);
  const other = await user(pool);
  const post = storyPost({ ownerUserId: reader.id });
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'created');
  assert.equal((await readStory(pool, post.id))?.ownerUserId, reader.id);

  assert.equal((await putStory(pool, TEST_WRITER, { ...post, ownerUserId: other.id })).outcome, 'updated');
  assert.equal((await readStory(pool, post.id))?.ownerUserId, other.id);
  assert.equal((await putStory(pool, TEST_WRITER, { ...post, ownerUserId: null })).outcome, 'updated');
  assert.equal((await readStory(pool, post.id))?.ownerUserId, null, 'made shared');

  await refused(putStory(pool, TEST_WRITER, storyPost({ ownerUserId: 'no-such-user' })), 'missing');

  // A disabled account still has an id, and is accepted as an owner.
  await pool.query('UPDATE users SET disabled_at = now() WHERE id = $1', [other.id]);
  assert.equal((await putStory(pool, TEST_WRITER, storyPost({ ownerUserId: other.id }))).outcome, 'created');

  const sharedHub = storyPost();
  await putStory(pool, TEST_WRITER, sharedHub);
  await putStory(pool, TEST_WRITER, storyPost({ role: 'branch', hubId: sharedHub.id }));
  await refused(
    putStory(pool, TEST_WRITER, { ...sharedHub, ownerUserId: reader.id }),
    'invalid',
    /a hub that has branches cannot be private/,
  );
  await refused(
    putStory(pool, TEST_WRITER, storyPost({ role: 'branch', hubId: sharedHub.id, ownerUserId: reader.id })),
    'invalid',
    /a branch cannot be private/,
  );
  const privateHub = storyPost({ ownerUserId: reader.id });
  await putStory(pool, TEST_WRITER, privateHub);
  await refused(
    putStory(pool, TEST_WRITER, storyPost({ role: 'branch', hubId: privateHub.id })),
    'invalid',
    /cannot sit under a private hub/,
  );
});

test('an entry is fixed: the same post is unchanged, a different one is a conflict', async (t) => {
  const pool = store(t);
  const story = storyPost({ sources: [{ id: uid('src'), outlet: 'Axios', url: 'https://example.com/a' }] });
  await putStory(pool, TEST_WRITER, story);
  const sourceId = story.sources?.[0]?.id ?? '';
  const entry = {
    id: uid('entry'),
    storyId: story.id,
    occurredAt: '2026-11-03',
    occurredUntil: '2026-11-04',
    precision: 'day' as const,
    headline: 'Democrats vow probes',
    label: 'reported' as const,
    changes: ['Probes vowed', 'No backing for nationalizing'],
    sources: [{ sourceId }, { url: 'https://example.com/w', label: 'Wire' }],
    tags: [
      { slug: 'probes', name: '#probes' },
      { slug: 'spacex', name: '#spacex' },
    ],
  };
  assert.equal((await putEntry(pool, TEST_WRITER, entry)).outcome, 'created');
  assert.equal((await putEntry(pool, TEST_WRITER, entry)).outcome, 'unchanged');
  assert.equal(
    (await putEntry(pool, TEST_WRITER, { ...entry, tags: [...entry.tags].reverse() })).outcome,
    'unchanged',
    'tag order does not matter',
  );

  const read = (await readIngested(pool, 'entry', entry.id, TEST_READER)) as { body: unknown; tags: string[]; sources: Array<{ url: string; label: string }> };
  assert.equal(read.body, null);
  assert.deepEqual(read.tags, ['probes', 'spacex']);
  assert.deepEqual(read.sources.map((s) => s.label), ['Axios', 'Wire']);
  const story2 = (await readIngested(pool, 'story', story.id, TEST_READER)) as IngestedStory;
  assert.deepEqual(story2.tags.map((tag) => tag.slug), ['probes', 'spacex'], 'tags were created on the story');

  for (const change of [
    { headline: 'Other' },
    { label: 'official' as const },
    { changes: ['Probes vowed'] },
    { tags: [{ slug: 'probes', name: '#probes' }] },
    { sources: [{ sourceId }] },
  ]) {
    await refused(putEntry(pool, TEST_WRITER, { ...entry, ...change }), 'conflict', /already stored with different content/);
  }
  await refused(putEntry(pool, TEST_WRITER, { ...entry, id: uid('entry'), storyId: 'no-such-story' }), 'missing');
});

test('Breaking, CFP and Morning items are fixed; the CFP footer is replaced by day', async (t) => {
  const pool = store(t);
  const reader = await user(pool);
  const privateStory = storyPost({ ownerUserId: reader.id });
  await putStory(pool, TEST_WRITER, privateStory);

  const breaking = {
    id: uid('breaking'),
    occurredAt: '2026-11-23T21:00:00Z',
    headline: 'Ruling on the probe',
    label: 'official_ruling' as const,
    storyId: privateStory.id,
  };
  assert.equal((await putBreakingItem(pool, TEST_WRITER, breaking)).outcome, 'created', 'a private story is accepted');
  assert.equal((await putBreakingItem(pool, TEST_WRITER, breaking)).outcome, 'unchanged');
  await refused(putBreakingItem(pool, TEST_WRITER, { ...breaking, headline: 'Other' }), 'conflict');

  // NEWS-552: a credit link needs its words, and an admin-only item reads back for its own agent alone.
  const mine = { ...breaking, id: uid('breaking'), storyId: null, via: 'Finder', viaUrl: 'https://finder.example/1', adminOnly: true };
  await refused(putBreakingItem(pool, TEST_WRITER, { ...mine, via: null }), 'invalid');
  assert.equal((await putBreakingItem(pool, TEST_WRITER, mine)).outcome, 'created');
  assert.equal((await putBreakingItem(pool, TEST_WRITER, mine)).outcome, 'unchanged');
  await refused(putBreakingItem(pool, TEST_WRITER, { ...mine, adminOnly: false }), 'conflict');
  const back = (await readIngested(pool, 'breaking', mine.id, TEST_READER)) as { viaUrl: string; adminOnly: boolean };
  assert.deepEqual([back.viaUrl, back.adminOnly], ['https://finder.example/1', true]);
  assert.equal(await readIngested(pool, 'breaking', mine.id, { agentId: 'another' }), null);

  const cfp = { id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Iran strikes', url: null, status: 'working' as const };
  assert.equal((await putCfpItem(pool, TEST_WRITER, cfp)).outcome, 'created');
  assert.equal((await putCfpItem(pool, TEST_WRITER, cfp)).outcome, 'unchanged');
  await refused(putCfpItem(pool, TEST_WRITER, { ...cfp, status: 'unconfirmed' }), 'conflict');

  // NEWS-442: a CFP item may name its story, as a Breaking item does.
  const linked = { ...cfp, id: uid('cfp'), storyId: privateStory.id };
  assert.equal((await putCfpItem(pool, TEST_WRITER, linked)).outcome, 'created', 'a private story is accepted');
  assert.equal((await putCfpItem(pool, TEST_WRITER, linked)).outcome, 'unchanged');
  await refused(putCfpItem(pool, TEST_WRITER, { ...linked, storyId: null }), 'conflict');
  await refused(putCfpItem(pool, TEST_WRITER, { ...linked, id: uid('cfp'), storyId: uid('story') }), 'missing', /does not exist/);
  await refused(putCfpItem(pool, TEST_WRITER, { ...cfp, id: uid('cfp'), storyId: 'no-such-story' }), 'missing', /does not exist/);

  const morning = {
    id: uid('morning'),
    kind: 'market' as const,
    body: 'Indices slipped; chips jumped premarket.',
    link: null,
    postedAt: '2026-11-23T11:32:00Z',
    data: { quotes: [{ label: 'S&P', value: 7520.93, changePct: -0.38 }] },
  };
  assert.equal((await putMorningItem(pool, TEST_WRITER, morning)).outcome, 'created');
  assert.equal(
    (await putMorningItem(pool, TEST_WRITER, { ...morning, data: { quotes: [{ changePct: -0.38, value: 7520.93, label: 'S&P' }] } }))
      .outcome,
    'unchanged',
    'key order in data does not matter',
  );
  await refused(putMorningItem(pool, TEST_WRITER, { ...morning, body: 'Other' }), 'conflict');
  await refused(putMorningItem(pool, TEST_WRITER, { ...morning, id: uid('m'), data: { quotes: [] } }), 'invalid');

  const day = `20${String(Math.floor(Math.random() * 70) + 30)}-01-0${1 + Math.floor(Math.random() * 9)}`;
  await pool.query('DELETE FROM cfp_day_notes WHERE day = $1', [day]);
  const note = { day, stillWorking: 'Iran blockade', dropped: null };
  assert.deepEqual(await putCfpDayNote(pool, TEST_WRITER, note), { id: day, outcome: 'created' });
  assert.equal((await putCfpDayNote(pool, TEST_WRITER, note)).outcome, 'unchanged');
  assert.equal((await putCfpDayNote(pool, TEST_WRITER, { ...note, dropped: 'Cabinet rumor' })).outcome, 'updated');
  assert.deepEqual(await readIngested(pool, 'cfp_day_note', day, TEST_READER), {
    ...note,
    dropped: 'Cabinet rumor',
    writtenBy: { agent: TEST_AGENT_ID, name: 'Test agent' },
    removedAt: null,
    removedReason: null,
    removedBy: null,
  });
  assert.equal(await readIngested(pool, 'cfp_day_note', 'not-a-day', TEST_READER), null);
});

test('two posts racing on one new id: one is created, the other is unchanged or a conflict', async (t) => {
  const pool = store(t);
  const item = { id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Same', url: null };
  const results = await Promise.all([putCfpItem(pool, TEST_WRITER, item), putCfpItem(pool, TEST_WRITER, item), putCfpItem(pool, TEST_WRITER, item)]);
  assert.deepEqual(results.map((r) => r.outcome).sort(), ['created', 'unchanged', 'unchanged']);

  const other = { id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'A', url: null };
  const settled = await Promise.allSettled([putCfpItem(pool, TEST_WRITER, other), putCfpItem(pool, TEST_WRITER, { ...other, title: 'B' })]);
  assert.deepEqual(settled.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const loser = settled.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.equal((loser.reason as DashboardStoreError).reason, 'conflict');
});

test('review fixes: a citation copied from a source with no URL retries as unchanged; tagged entries race safely', async (t) => {
  const pool = store(t);
  const story = storyPost({ sources: [{ id: uid('src'), outlet: 'Pool report' }] });
  await putStory(pool, TEST_WRITER, story);
  const sourceId = story.sources?.[0]?.id ?? '';
  const entry = {
    id: uid('entry'),
    storyId: story.id,
    occurredAt: '2026-11-23T18:00:00Z',
    precision: 'time' as const,
    headline: 'Pool report',
    label: 'on_record' as const,
    sources: [{ sourceId }],
    tags: [{ slug: 'pool', name: '#pool' }],
  };
  const raced = await Promise.all([putEntry(pool, TEST_WRITER, entry), putEntry(pool, TEST_WRITER, entry), putEntry(pool, TEST_WRITER, entry)]);
  assert.deepEqual(raced.map((r) => r.outcome).sort(), ['created', 'unchanged', 'unchanged']);
  const read = (await readIngested(pool, 'entry', entry.id, TEST_READER)) as { sources: Array<{ url: string | null; label: string }>; tags: string[] };
  assert.deepEqual(read.sources.map(({ url, label }) => ({ url, label })), [{ url: null, label: 'Pool report' }]);
  assert.deepEqual(read.tags, ['pool']);
  assert.equal((await putEntry(pool, TEST_WRITER, entry)).outcome, 'unchanged');
});

test('review fixes: two first posts of one story id with different roles: one wins, the other is a conflict', async (t) => {
  const pool = store(t);
  const hub = storyPost();
  await putStory(pool, TEST_WRITER, hub);
  const id = uid('story');
  const settled = await Promise.allSettled([
    putStory(pool, TEST_WRITER, storyPost({ id })),
    putStory(pool, TEST_WRITER, storyPost({ id, role: 'branch', hubId: hub.id })),
  ]);
  assert.deepEqual(settled.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const loser = settled.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.equal((loser.reason as DashboardStoreError).reason, 'conflict');
});

/** Counts `FROM agents` queries, which is the name lookup and nothing else on a read. */
function countingAgentReads(pool: Pool): { db: Pool; reads: () => number; reset: () => void } {
  let n = 0;
  const db = new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop === 'query') {
        return (...args: unknown[]) => {
          const sql = args[0];
          if (typeof sql === 'string' && sql.includes('FROM agents')) n += 1;
          return Reflect.apply(target.query, target, args) as unknown;
        };
      }
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
  return {
    db,
    reads: () => n,
    reset: () => {
      n = 0;
    },
  };
}

test('a story read names its creator and last writer in one agent query, not one per nested row', async (t) => {
  const pool = store(t);
  const creatorName = `First ${randomUUID()}`;
  const editorName = `Second ${randomUUID()}`;
  const creator = await addAgent(pool, { name: creatorName, tokenHash: hashAgentToken(uid('token')) });
  const editor = await addAgent(pool, { name: editorName, tokenHash: hashAgentToken(uid('token')) });
  const post = storyPost({
    sources: [
      { id: uid('src'), outlet: 'Axios' },
      { id: uid('src'), outlet: 'Reuters' },
      { id: uid('src'), outlet: 'AP' },
    ],
  });
  await putStory(pool, { agentId: creator.agent.id }, post);
  assert.equal(
    (await putStory(pool, { agentId: editor.agent.id }, { ...post, status: 'stalled' })).outcome,
    'updated',
  );

  const counted = countingAgentReads(pool);
  const read = (await readIngested(counted.db, 'story', post.id, TEST_READER)) as {
    createdBy: unknown;
    writtenBy: unknown;
    sources: unknown[];
  };
  assert.equal(read.sources.length, 3);
  assert.deepEqual(read.createdBy, { agent: creator.agent.id, name: creatorName });
  assert.deepEqual(read.writtenBy, { agent: editor.agent.id, name: editorName });
  assert.equal(counted.reads(), 1);

  counted.reset();
  const person = await user(pool);
  const breaking = {
    id: uid('breaking'),
    occurredAt: '2026-11-23T21:00:00Z',
    headline: 'From a person',
    label: 'reported' as const,
  };
  await putBreakingItem(pool, { userId: person.id }, breaking);
  const byUser = (await readIngested(counted.db, 'breaking', breaking.id, TEST_READER)) as { writtenBy: unknown };
  assert.deepEqual(byUser.writtenBy, { user: person.id });
  assert.equal(counted.reads(), 0);
});

test('a removed story names its remover in the same agent query as its creator and last writer', async (t) => {
  const pool = store(t);
  const creatorName = `First ${randomUUID()}`;
  const editorName = `Second ${randomUUID()}`;
  const creator = await addAgent(pool, { name: creatorName, tokenHash: hashAgentToken(uid('token')) });
  const editor = await addAgent(pool, { name: editorName, tokenHash: hashAgentToken(uid('token')) });
  const post = storyPost();
  await putStory(pool, { agentId: creator.agent.id }, post);
  assert.equal((await putStory(pool, { agentId: editor.agent.id }, { ...post, status: 'stalled' })).outcome, 'updated');
  const at = new Date('2026-12-03T18:12:00.000Z');
  assert.deepEqual(await softRemove(pool, { agentId: creator.agent.id }, 'story', post.id, 'withdrawn', at), {
    outcome: 'removed',
  });

  const counted = countingAgentReads(pool);
  const read = (await readIngested(counted.db, 'story', post.id, { agentId: creator.agent.id })) as {
    createdBy: unknown;
    writtenBy: unknown;
    removedAt: unknown;
    removedReason: unknown;
    removedBy: unknown;
  };
  assert.deepEqual(read.createdBy, { agent: creator.agent.id, name: creatorName });
  assert.deepEqual(read.writtenBy, { agent: editor.agent.id, name: editorName });
  assert.equal(read.removedAt, '2026-12-03T18:12:00.000Z');
  assert.equal(read.removedReason, 'withdrawn');
  assert.deepEqual(read.removedBy, { agent: creator.agent.id, name: creatorName });
  assert.equal(counted.reads(), 1);
});

async function otherWriter(pool: Pool): Promise<{ agentId: string }> {
  const added = await addAgent(pool, { name: uid('agent'), tokenHash: hashAgentToken(uid('token')) });
  return { agentId: added.agent.id };
}

function dayEntry(storyId: string) {
  return {
    id: uid('entry'),
    storyId,
    occurredAt: '2026-11-26',
    precision: 'day' as const,
    headline: 'Update',
    label: 'reported' as const,
    sources: [],
  };
}

/**
 * Hold `change` uncommitted, start `write`, and once `write` is blocked run
 * `whileBlocked` (another connection) and commit. Returns the still-pending write.
 */
async function commitWhileBlocked(
  pool: Pool,
  change: (client: PoolClient) => Promise<void>,
  startWrite: () => Promise<unknown>,
  whileBlocked?: () => Promise<void>,
): Promise<{ write: Promise<unknown> }> {
  const client = await pool.connect();
  const signal = { stop: false };
  let settled = false;
  let write: Promise<unknown> | undefined;
  try {
    await client.query('BEGIN');
    await change(client);
    const pid = Number((await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid);
    write = startWrite();
    const observed = write.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    const gate = await Promise.race([
      observed.then((result) => ({ kind: 'finished' as const, result })),
      waitForBlockedBy(pool, pid, signal).then(() => ({ kind: 'blocked' as const })),
      new Promise<{ kind: 'timeout' }>((resolve) => setTimeout(() => resolve({ kind: 'timeout' }), 3000)),
    ]);
    if (gate.kind !== 'blocked') {
      const detail = gate.kind === 'finished' ? JSON.stringify(gate.result) : gate.kind;
      assert.fail(`ingest write did not wait for the held transaction (${detail})`);
    }
    if (whileBlocked) await whileBlocked();
    await client.query('COMMIT');
    settled = true;
    return { write };
  } finally {
    signal.stop = true;
    if (!settled) {
      await client.query('ROLLBACK').catch(() => undefined);
      await write?.catch(() => undefined);
    }
    client.release();
  }
}

async function waitForBlockedBy(pool: Pool, holderPid: number, signal: { stop: boolean }): Promise<void> {
  while (!signal.stop) {
    const waiting = await pool.query(
      `SELECT 1 FROM pg_stat_activity
       WHERE wait_event_type = 'Lock' AND pg_blocking_pids(pid) @> ARRAY[$1]::integer[]
       LIMIT 1`,
      [holderPid],
    );
    if ((waiting.rowCount ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("another agent's entry waits out a concurrent private write and is not attached", async (t) => {
  const pool = store(t);
  const owner = await user(pool);
  const other = await otherWriter(pool);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  const entry = dayEntry(story.id);
  const { write: pending } = await commitWhileBlocked(
    pool,
    async (client) => {
      await client.query('SELECT id FROM stories WHERE id = $1 FOR UPDATE', [story.id]);
      await client.query('UPDATE stories SET owner_user_id = $2 WHERE id = $1', [story.id, owner.id]);
    },
    () => putEntry(pool, other, entry),
  );
  try {
    await refused(pending, 'missing', /does not exist/);
  } finally {
    await pending.catch(() => undefined);
  }
  const attached = await pool.query('SELECT id FROM story_entries WHERE id = $1', [entry.id]);
  assert.equal(attached.rowCount, 0);
});

test("another agent's repeat of an entry waits out a concurrent private write and is refused", async (t) => {
  const pool = store(t);
  const owner = await user(pool);
  const other = await otherWriter(pool);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  const entry = dayEntry(story.id);
  assert.equal((await putEntry(pool, TEST_WRITER, entry)).outcome, 'created');
  const { write: pending } = await commitWhileBlocked(
    pool,
    async (client) => {
      await client.query('SELECT id FROM stories WHERE id = $1 FOR UPDATE', [story.id]);
      await client.query('UPDATE stories SET owner_user_id = $2 WHERE id = $1', [story.id, owner.id]);
    },
    () => putEntry(pool, other, entry),
  );
  try {
    await refused(pending, 'missing', /does not exist/);
  } finally {
    await pending.catch(() => undefined);
  }
  const kept = await pool.query<{ headline: string }>('SELECT headline FROM story_entries WHERE story_id = $1', [story.id]);
  assert.deepEqual(kept.rows, [{ headline: 'Update' }]);
});

/** A private story committed while an entry or Breaking insert is waiting on its own table. */
async function insertPrivateStory(pool: Pool, storyId: string, ownerId: string, creatorId: string): Promise<void> {
  await pool.query(
    `INSERT INTO stories (id, role, title, status, owner_user_id, created_by_agent_id, written_by_agent_id)
     VALUES ($1, 'hub', 'Private', 'active', $2, $3, $3)`,
    [storyId, ownerId, creatorId],
  );
}

test('a user can remove a story that user created, and cannot remove one an agent created', async (t) => {
  const pool = store(t);
  const person = await user(pool);
  const own = storyPost({ title: 'Theirs' });
  const agents = storyPost({ title: 'The agent wrote this' });
  await putStory(pool, { userId: person.id }, own);
  await putStory(pool, TEST_WRITER, agents);

  assert.deepEqual(await softRemove(pool, { userId: person.id }, 'story', own.id, 'retract', new Date('2026-12-03T15:00:00.000Z')), {
    outcome: 'removed',
  });
  const removed = await pool.query<{
    title: string;
    removed_at: Date;
    removed_by_agent_id: string | null;
    removed_by_user_id: string | null;
    removed_reason: string;
  }>(`SELECT title, removed_at, removed_by_agent_id, removed_by_user_id, removed_reason FROM stories WHERE id = $1`, [own.id]);
  assert.equal(removed.rows[0]?.title, 'Theirs');
  assert.equal(removed.rows[0]?.removed_at.toISOString(), '2026-12-03T15:00:00.000Z');
  assert.equal(removed.rows[0]?.removed_by_agent_id, null);
  assert.equal(removed.rows[0]?.removed_by_user_id, person.id);
  assert.equal(removed.rows[0]?.removed_reason, 'retract');

  await assert.rejects(
    softRemove(pool, { userId: person.id }, 'story', agents.id, 'not mine'),
    (error: unknown) => {
      assert.ok(error instanceof RemoveForbiddenError);
      assert.equal(error.reason, 'forbidden');
      assert.equal(error.message, "only the story's creator can remove it");
      return true;
    },
  );
  const untouched = await pool.query(
    `SELECT removed_at, removed_by_agent_id, removed_by_user_id, removed_reason FROM stories WHERE id = $1`,
    [agents.id],
  );
  assert.deepEqual(untouched.rows, [
    { removed_at: null, removed_by_agent_id: null, removed_by_user_id: null, removed_reason: null },
  ]);
});

test('removedOnText uses the New York calendar day', () => {
  assert.equal(removedOnText(new Date('2026-12-03T15:00:00.000Z'), 'wrong story'), 'Removed on 2026-12-03: wrong story');
  assert.equal(removedOnText(new Date('2026-12-03T03:30:00.000Z'), 'late'), 'Removed on 2026-12-02: late');
  assert.equal(removedOnText(new Date('2026-07-04T03:59:00.000Z'), 'dst'), 'Removed on 2026-07-03: dst');
  assert.equal(removedOnText(new Date('2026-07-04T04:00:00.000Z'), 'dst'), 'Removed on 2026-07-04: dst');
});

test('the first writer can remove an entry, a Breaking item, a CFP item, a CFP footer, and a Morning item', async (t) => {
  const pool = store(t);
  const other = await otherWriter(pool);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  const entry = dayEntry(story.id);
  await putEntry(pool, TEST_WRITER, entry);
  const breaking = {
    id: uid('breaking'),
    occurredAt: '2026-11-23T21:00:00Z',
    headline: 'Ping',
    label: 'reported' as const,
    storyId: story.id,
  };
  await putBreakingItem(pool, TEST_WRITER, breaking);
  const cfp = { id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Iran strikes', url: null, status: 'working' as const };
  await putCfpItem(pool, TEST_WRITER, cfp);
  const morning = {
    id: uid('morning'),
    kind: 'market' as const,
    body: 'Indices slipped.',
    link: null,
    postedAt: '2026-11-23T11:32:00Z',
    data: { quotes: [{ label: 'S&P', value: 1, changePct: -0.1 }] },
  };
  await putMorningItem(pool, TEST_WRITER, morning);
  const day = `20${String(30 + Math.floor(Math.random() * 70))}-06-${String(10 + Math.floor(Math.random() * 18))}`;
  await pool.query('DELETE FROM cfp_day_notes WHERE day = $1', [day]);
  await putCfpDayNote(pool, TEST_WRITER, { day, stillWorking: 'Iran blockade', dropped: null });

  const at = new Date('2026-12-03T15:00:00.000Z');
  const rows: Array<{
    kind: 'entry' | 'breaking' | 'cfp_item' | 'cfp_day_note' | 'morning';
    id: string;
    table: string;
    key: string;
    content: string;
    column: string;
  }> = [
    { kind: 'entry', id: entry.id, table: 'story_entries', key: 'id', content: 'Update', column: 'headline' },
    { kind: 'breaking', id: breaking.id, table: 'breaking_items', key: 'id', content: 'Ping', column: 'headline' },
    { kind: 'cfp_item', id: cfp.id, table: 'cfp_roundup_items', key: 'id', content: 'Iran strikes', column: 'title' },
    { kind: 'cfp_day_note', id: day, table: 'cfp_day_notes', key: 'day', content: 'Iran blockade', column: 'still_working' },
    { kind: 'morning', id: morning.id, table: 'morning_items', key: 'id', content: 'Indices slipped.', column: 'body' },
  ];
  for (const row of rows) {
    await assert.rejects(softRemove(pool, other, row.kind, row.id, 'no'), (error: unknown) => {
      assert.ok(error instanceof RemoveForbiddenError, String(error));
      assert.equal(error.reason, 'forbidden');
      assert.equal(error.message, "only the item's first writer can remove it");
      return true;
    });
    const before = await pool.query(
      `SELECT removed_at FROM ${row.table} WHERE ${row.key} = $1`,
      [row.id],
    );
    assert.equal(before.rows[0]?.removed_at, null, row.kind);
    assert.deepEqual(await softRemove(pool, TEST_WRITER, row.kind, row.id, 'duplicate', at), { outcome: 'removed' });
    assert.deepEqual(await softRemove(pool, TEST_WRITER, row.kind, row.id, 'later reason', at), { outcome: 'unchanged' });
    const stored = await pool.query(
      `SELECT ${row.column} AS content, removed_at, removed_reason, removed_by_agent_id FROM ${row.table} WHERE ${row.key} = $1`,
      [row.id],
    );
    assert.equal(stored.rows[0]?.content, row.content, row.kind);
    assert.equal(stored.rows[0]?.removed_reason, 'duplicate', row.kind);
    assert.equal(stored.rows[0]?.removed_by_agent_id, TEST_AGENT_ID, row.kind);
    assert.equal(new Date(stored.rows[0]?.removed_at as Date).toISOString(), at.toISOString(), row.kind);
  }
});

test('the writer of a Breaking item on a private story can remove it, and another agent cannot see it', async (t) => {
  const pool = store(t);
  const owner = await user(pool);
  const writer = await otherWriter(pool);
  const stranger = await otherWriter(pool);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  const breaking = {
    id: uid('breaking'),
    occurredAt: '2026-11-23T21:00:00Z',
    headline: 'Ping',
    label: 'reported' as const,
    storyId: story.id,
  };
  await putBreakingItem(pool, writer, breaking);
  assert.equal((await putStory(pool, TEST_WRITER, { ...story, ownerUserId: owner.id })).outcome, 'updated');

  await refused(softRemove(pool, stranger, 'breaking', breaking.id, 'no'), 'missing');
  await assert.rejects(softRemove(pool, TEST_WRITER, 'breaking', breaking.id, 'no'), (error: unknown) => {
    assert.ok(error instanceof RemoveForbiddenError);
    assert.equal(error.message, "only the item's first writer can remove it");
    return true;
  });
  assert.deepEqual(await softRemove(pool, writer, 'breaking', breaking.id, 'retract'), { outcome: 'removed' });
  const kept = await pool.query<{ headline: string; removed_reason: string; removed_by_agent_id: string }>(
    `SELECT headline, removed_reason, removed_by_agent_id FROM breaking_items WHERE id = $1`,
    [breaking.id],
  );
  assert.equal(kept.rows[0]?.headline, 'Ping');
  assert.equal(kept.rows[0]?.removed_reason, 'retract');
  assert.equal(kept.rows[0]?.removed_by_agent_id, writer.agentId);
});

test('an entry on a story its writer can no longer see cannot be removed by anyone', async (t) => {
  const pool = store(t);
  const owner = await user(pool);
  const writer = await otherWriter(pool);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  const entry = dayEntry(story.id);
  await putEntry(pool, writer, entry);
  assert.equal((await putStory(pool, TEST_WRITER, { ...story, ownerUserId: owner.id })).outcome, 'updated');

  await refused(softRemove(pool, writer, 'entry', entry.id, 'mine'), 'missing');
  await assert.rejects(softRemove(pool, TEST_WRITER, 'entry', entry.id, 'mine'), (error: unknown) => {
    assert.ok(error instanceof RemoveForbiddenError);
    assert.equal(error.message, "only the item's first writer can remove it");
    return true;
  });
  const kept = await pool.query(`SELECT headline, removed_at FROM story_entries WHERE id = $1`, [entry.id]);
  assert.deepEqual(kept.rows, [{ headline: 'Update', removed_at: null }]);
});

test('re-posting a removed story updates the title and keeps the first removal', async (t) => {
  const pool = store(t);
  const post = storyPost({ title: 'First title' });
  await putStory(pool, TEST_WRITER, post);
  const at = new Date('2026-12-03T15:00:00.000Z');
  assert.deepEqual(await softRemove(pool, TEST_WRITER, 'story', post.id, 'wrong story', at), { outcome: 'removed' });
  assert.equal((await putStory(pool, TEST_WRITER, { ...post, title: 'Second title' })).outcome, 'updated');
  const row = await pool.query<{ title: string; removed_at: Date; removed_reason: string }>(
    `SELECT title, removed_at, removed_reason FROM stories WHERE id = $1`,
    [post.id],
  );
  assert.equal(row.rows[0]?.title, 'Second title');
  assert.equal(row.rows[0]?.removed_reason, 'wrong story');
  assert.equal(row.rows[0]?.removed_at.toISOString(), at.toISOString());
});

test('an entry cannot attach to a story another agent creates as private in the gap before the insert', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  const owner = await user(pool);
  const creator = await otherWriter(pool);
  const other = await otherWriter(pool);
  const storyId = uid('story');
  const entry = dayEntry(storyId);
  const { write: pending } = await commitWhileBlocked(
    pool,
    async (client) => {
      await client.query('LOCK TABLE story_entries IN EXCLUSIVE MODE');
    },
    () => putEntry(pool, other, entry),
    () => insertPrivateStory(pool, storyId, owner.id, creator.agentId),
  );
  try {
    await refused(pending, 'missing', /does not exist/);
  } finally {
    await pending.catch(() => undefined);
  }
  const attached = await pool.query('SELECT id FROM story_entries WHERE id = $1', [entry.id]);
  assert.equal(attached.rowCount, 0);
});

test('a Breaking item cannot attach to a story another agent creates as private in the gap before the insert', async (t) => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  const owner = await user(pool);
  const creator = await otherWriter(pool);
  const other = await otherWriter(pool);
  const storyId = uid('story');
  const item = {
    id: uid('breaking'),
    occurredAt: '2026-11-23T21:00:00Z',
    headline: 'Ping',
    label: 'reported' as const,
    storyId,
  };
  const { write: pending } = await commitWhileBlocked(
    pool,
    async (client) => {
      await client.query('LOCK TABLE breaking_items IN EXCLUSIVE MODE');
    },
    () => putBreakingItem(pool, other, item),
    () => insertPrivateStory(pool, storyId, owner.id, creator.agentId),
  );
  try {
    await refused(pending, 'missing', /does not exist/);
  } finally {
    await pending.catch(() => undefined);
  }
  const attached = await pool.query('SELECT id FROM breaking_items WHERE id = $1', [item.id]);
  assert.equal(attached.rowCount, 0);
  const stored = await pool.query<{ owner_user_id: string }>('SELECT owner_user_id FROM stories WHERE id = $1', [storyId]);
  assert.equal(stored.rows[0]?.owner_user_id, owner.id);
});

// NEWS-335: new branches and story links that point at a removed story.

async function removedHub(pool: Pool, over: Partial<StoryPost> = {}): Promise<StoryPost> {
  const post = storyPost(over);
  await putStory(pool, TEST_WRITER, post);
  await softRemove(pool, TEST_WRITER, 'story', post.id, 'withdrawn');
  return post;
}

const branchOf = (hubId: string) => storyPost({ role: 'branch', hubId, title: 'Branch' });

const linkCount = async (pool: Pool, from: string) =>
  (await pool.query('SELECT 1 FROM story_links WHERE from_story_id = $1', [from])).rowCount;

async function markStoryRemoved(client: PoolClient, id: string): Promise<void> {
  await client.query('SELECT id FROM stories WHERE id = $1 FOR UPDATE', [id]);
  await client.query(
    `UPDATE stories SET removed_at = now(), removed_by_agent_id = $2, removed_reason = 'withdrawn' WHERE id = $1`,
    [id, TEST_AGENT_ID],
  );
}

test('a new branch of a removed hub is refused, by its creator and by another agent', async (t) => {
  const pool = store(t);
  const hub = await removedHub(pool);
  for (const writer of [TEST_WRITER, await otherWriter(pool)]) {
    const branch = branchOf(hub.id);
    await refused(putStory(pool, writer, branch), 'invalid', new RegExp(`^hubId ${hub.id} is removed$`));
    assert.equal(await readStory(pool, branch.id), null);
  }
});

test('a branch made before its hub was removed may still be re-posted and updated', async (t) => {
  const pool = store(t);
  const hub = storyPost();
  await putStory(pool, TEST_WRITER, hub);
  const branch = branchOf(hub.id);
  await putStory(pool, TEST_WRITER, branch);
  await softRemove(pool, TEST_WRITER, 'story', hub.id, 'withdrawn');
  assert.equal((await putStory(pool, TEST_WRITER, branch)).outcome, 'unchanged');
  assert.equal((await putStory(pool, TEST_WRITER, { ...branch, title: 'Renamed' })).outcome, 'updated');
});

test('a new link to a removed story is refused and writes nothing', async (t) => {
  const pool = store(t);
  const target = await removedHub(pool);
  const message = new RegExp(`^link to ${target.id} is removed$`);
  const fresh = storyPost({ links: [{ toStoryId: target.id, note: 'See also' }] });
  await refused(putStory(pool, TEST_WRITER, fresh), 'invalid', message);
  assert.equal(await readStory(pool, fresh.id), null);

  const existing = storyPost({ title: 'Before' });
  await putStory(pool, TEST_WRITER, existing);
  const update = { ...existing, title: 'After', links: fresh.links };
  await refused(putStory(pool, await otherWriter(pool), update), 'invalid', message);
  assert.equal((await readStory(pool, existing.id))?.title, 'Before');
  assert.equal(await linkCount(pool, existing.id), 0);
});

test('a link made before its target was removed may still be re-posted and its note changed', async (t) => {
  const pool = store(t);
  const target = storyPost();
  await putStory(pool, TEST_WRITER, target);
  const from = storyPost({ links: [{ toStoryId: target.id, note: 'See also' }] });
  await putStory(pool, TEST_WRITER, from);
  await softRemove(pool, TEST_WRITER, 'story', target.id, 'withdrawn');
  assert.equal((await putStory(pool, TEST_WRITER, from)).outcome, 'unchanged');
  const noted = { ...from, links: [{ toStoryId: target.id, note: 'New note' }] };
  assert.equal((await putStory(pool, TEST_WRITER, noted)).outcome, 'updated');
});

test('a removed private story answers a caller who cannot see it as a live private story does', async (t) => {
  const pool = store(t);
  const owner = await user(pool);
  const other = await otherWriter(pool);
  const live = storyPost({ ownerUserId: owner.id });
  await putStory(pool, TEST_WRITER, live);
  const gone = await removedHub(pool, { ownerUserId: owner.id });
  for (const target of [live, gone]) {
    const from = storyPost({ links: [{ toStoryId: target.id, note: 'Guess' }] });
    assert.equal((await putStory(pool, other, from)).outcome, 'created');
    await refused(putStory(pool, other, branchOf(target.id)), 'invalid', /^a branch cannot sit under a private hub yet$/);
  }
  const seen = storyPost({ links: [{ toStoryId: gone.id, note: 'Mine' }] });
  await refused(putStory(pool, TEST_WRITER, seen), 'invalid', /is removed$/);
});

test('a new branch waits out a concurrent removal of its hub and is refused', async (t) => {
  const pool = store(t);
  const hub = storyPost();
  await putStory(pool, TEST_WRITER, hub);
  const branch = branchOf(hub.id);
  const { write } = await commitWhileBlocked(
    pool,
    (client) => markStoryRemoved(client, hub.id),
    () => putStory(pool, TEST_WRITER, branch),
  );
  await refused(write, 'invalid', /is removed$/);
  assert.equal(await readStory(pool, branch.id), null);
});

test('a new link waits out a concurrent removal of its target and is refused', async (t) => {
  const pool = store(t);
  const target = storyPost();
  await putStory(pool, TEST_WRITER, target);
  const from = storyPost({ links: [{ toStoryId: target.id, note: 'See also' }] });
  const { write } = await commitWhileBlocked(
    pool,
    (client) => markStoryRemoved(client, target.id),
    () => putStory(pool, TEST_WRITER, from),
  );
  await refused(write, 'invalid', /is removed$/);
  assert.equal(await readStory(pool, from.id), null);
});

test("another agent's CFP item cannot name a private story, and a new one cannot name a removed story (NEWS-442)", async (t) => {
  const pool = store(t);
  const owner = await user(pool);
  const other = await otherWriter(pool);
  const personal = storyPost({ ownerUserId: owner.id });
  await putStory(pool, TEST_WRITER, personal);
  const item = { id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Strike', url: null, storyId: personal.id };
  await refused(putCfpItem(pool, other, item), 'missing', /does not exist/);
  assert.equal((await pool.query('SELECT 1 FROM cfp_roundup_items WHERE id = $1', [item.id])).rowCount, 0);

  const gone = storyPost();
  await putStory(pool, TEST_WRITER, gone);
  await softRemove(pool, TEST_WRITER, 'story', gone.id, 'withdrawn');
  await refused(putCfpItem(pool, TEST_WRITER, { ...item, storyId: gone.id }), 'invalid', /is removed$/);
});

test("a CFP item about a private story reads back, and is removed, only for agents that may see the story (NEWS-442)", async (t) => {
  const pool = store(t);
  const creator = await otherWriter(pool);
  const stranger = await otherWriter(pool);
  const owner = await user(pool);
  const personal = storyPost({ ownerUserId: owner.id });
  await putStory(pool, creator, personal);
  const item = { id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Strike', url: null, storyId: personal.id };
  await putCfpItem(pool, creator, item);
  assert.ok(await readIngested(pool, 'cfp_item', item.id, creator));
  assert.equal(await readIngested(pool, 'cfp_item', item.id, stranger), null);
  await assert.rejects(softRemove(pool, stranger, 'cfp_item', item.id, 'dup'), /no cfp_item/);
  assert.deepEqual(await softRemove(pool, creator, 'cfp_item', item.id, 'dup'), { outcome: 'removed' });

  const shared = { ...item, id: uid('cfp'), storyId: null };
  await putCfpItem(pool, creator, shared);
  assert.ok(await readIngested(pool, 'cfp_item', shared.id, stranger));
});

// NEWS-329: putStory locks story rows in one order (branches before hubs, then id by bytes).

/** Backends waiting on a holder, directly or behind another that is. */
async function waitForWaiters(pool: Pool, holderPid: number | number[], count: number): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const waiting = await pool.query(
      `SELECT a.pid FROM pg_stat_activity a
       WHERE a.wait_event_type = 'Lock' AND EXISTS (
         SELECT 1 FROM unnest(pg_blocking_pids(a.pid)) AS b(pid)
         WHERE b.pid = ANY($1::int[]) OR pg_blocking_pids(b.pid) && $1::int[])`,
      [[holderPid].flat()],
    );
    if ((waiting.rowCount ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`fewer than ${count} writes waited on the held lock`);
}

/**
 * Take a lock, start each write once the one before it is waiting, then let go.
 * Returns how each write ended.
 */
async function overlap(
  pool: Pool,
  holdSql: string,
  holdParams: unknown[],
  ...writes: Array<(holder: PoolClient) => Promise<unknown>>
): Promise<PromiseSettledResult<unknown>[]> {
  const holder = await pool.connect();
  const started: Array<Promise<PromiseSettledResult<unknown>>> = [];
  try {
    await holder.query('BEGIN');
    await holder.query(holdSql, holdParams);
    const pid = Number((await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid);
    for (const write of writes) {
      started.push(Promise.allSettled([write(holder)]).then(([result]) => result));
      await waitForWaiters(pool, pid, started.length);
    }
  } finally {
    await holder.query('COMMIT').catch(() => undefined);
    holder.release();
  }
  return Promise.all(started);
}

/** Every write succeeded; a failure shows its Postgres code (40P01 is a deadlock). */
function assertAllDone(results: PromiseSettledResult<unknown>[]): void {
  const failed = results.flatMap((result) =>
    result.status === 'rejected' ? [`${(result.reason as { code?: string }).code ?? ''} ${String(result.reason)}`] : [],
  );
  assert.deepEqual(failed, []);
}

async function scratchStore(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

test('two stories re-posted at once, each now linking to the other, both succeed', async (t) => {
  const pool = await scratchStore(t);
  const first = storyPost();
  const second = storyPost();
  await putStory(pool, TEST_WRITER, first);
  await putStory(pool, TEST_WRITER, second);
  // The held table lock stops each post at its link insert, after it has its own story row.
  const results = await overlap(
    pool,
    'LOCK TABLE story_links IN EXCLUSIVE MODE',
    [],
    () => putStory(pool, TEST_WRITER, { ...first, links: [{ toStoryId: second.id, note: 'See also' }] }),
    () => putStory(pool, TEST_WRITER, { ...second, links: [{ toStoryId: first.id, note: 'See also' }] }),
  );
  assertAllDone(results);
  assert.equal(await linkCount(pool, first.id), 1);
  assert.equal(await linkCount(pool, second.id), 1);
});

test('of two stories that link each other, both posts take the lower id first', async (t) => {
  const pool = await scratchStore(t);
  const low = storyPost({ id: uid('a') });
  const high = storyPost({ id: uid('b') });
  await putStory(pool, TEST_WRITER, low);
  await putStory(pool, TEST_WRITER, high);
  // The lower post waits on its own row. A higher post that took its own row first would then hold what the lower one needs.
  const results = await overlap(
    pool,
    'SELECT 1 FROM stories WHERE id = $1 FOR UPDATE',
    [low.id],
    () => putStory(pool, TEST_WRITER, { ...low, links: [{ toStoryId: high.id, note: 'See also' }] }),
    () => putStory(pool, TEST_WRITER, { ...high, links: [{ toStoryId: low.id, note: 'See also' }] }),
  );
  assertAllDone(results);
});

test('re-posting a branch of a branch beside a reassign of its parent does not deadlock', async (t) => {
  const pool = await scratchStore(t);
  const to = await addAgent(pool, { name: `agent-${randomUUID()}`, tokenHash: hashAgentToken(randomUUID()) });
  const hub = storyPost();
  // Both are branches, so id order decides, and the parent's id sorts first.
  const parent = storyPost({ id: uid('a'), role: 'branch', hubId: hub.id, title: 'Parent' });
  const child = storyPost({ id: uid('b'), role: 'branch', hubId: parent.id, title: 'Child' });
  for (const post of [hub, parent, child]) await putStory(pool, TEST_WRITER, post);
  const results = await overlap(
    pool,
    'SELECT 1 FROM stories WHERE id = $1 FOR UPDATE',
    [child.id],
    () => reassignStory(pool, { storyId: parent.id, toAgent: to.agent.name }),
    () => putStory(pool, TEST_WRITER, { ...child, title: 'Child, updated' }),
  );
  assertAllDone(results);
});

test('a branch re-post beside a reassign of its hub does not deadlock', async (t) => {
  const pool = await scratchStore(t);
  const to = await addAgent(pool, { name: `agent-${randomUUID()}`, tokenHash: hashAgentToken(randomUUID()) });
  // The hub's id sorts before the branch's: an order by id alone would take the hub first.
  const hub = storyPost({ id: uid('a') });
  const branch = storyPost({ id: uid('b'), role: 'branch', hubId: hub.id, title: 'Branch' });
  await putStory(pool, TEST_WRITER, hub);
  await putStory(pool, TEST_WRITER, branch);
  const results = await overlap(
    pool,
    'SELECT 1 FROM stories WHERE id = $1 FOR UPDATE',
    [branch.id],
    () => reassignStory(pool, { storyId: hub.id, toAgent: to.agent.name }),
    () => putStory(pool, TEST_WRITER, { ...branch, title: 'Branch, updated' }),
  );
  assertAllDone(results);
});

// NEWS-536: a branch added while a reassign waits for its hub must not be locked after the hub.

test('a branch added while a reassign waits for its hub moves with it, and re-posting it does not deadlock', async (t) => {
  const pool = await scratchStore(t);
  const to = await addAgent(pool, { name: `agent-${randomUUID()}`, tokenHash: hashAgentToken(randomUUID()) });
  const hub = storyPost({ id: uid('a') });
  const branch = storyPost({ id: uid('b'), role: 'branch', hubId: hub.id, title: 'New branch' });
  await putStory(pool, TEST_WRITER, hub);
  // FOR SHARE makes the reassign wait for the hub, and still lets a branch be posted under it.
  const results = await overlap(
    pool,
    'SELECT 1 FROM stories WHERE id = $1 FOR SHARE',
    [hub.id],
    () => reassignStory(pool, { storyId: hub.id, toAgent: to.agent.name }),
    async (holder) => {
      await putStory(pool, TEST_WRITER, branch);
      // Now the re-post holds the new branch and queues for the hub behind the reassign.
      await holder.query('SELECT 1 FROM stories WHERE id = $1 FOR UPDATE', [hub.id]);
      return putStory(pool, TEST_WRITER, { ...branch, title: 'New branch, updated' });
    },
  );
  assertAllDone(results);
  const reassigned = (results[0] as PromiseFulfilledResult<ReassignOutcome>).value;
  assert.ok(reassigned.result === 'reassigned');
  assert.deepEqual(reassigned.moved.map((story) => story.id), [hub.id, branch.id]);
  const stored = await pool.query<{ creator: string; title: string }>(
    'SELECT created_by_agent_id AS creator, title FROM stories WHERE id = $1',
    [branch.id],
  );
  assert.deepEqual(stored.rows, [{ creator: to.agent.id, title: 'New branch, updated' }]);
});

const HOLD_STORY = 'SELECT 1 FROM stories WHERE id = $1 FOR UPDATE';

// NEWS-540: posts of one story id take turns before either locks a story row.

/** A transaction that holds one lock until it is committed. */
async function holding(pool: Pool, sql: string, params: unknown[] = []): Promise<{ client: PoolClient; pid: number }> {
  const client = await pool.connect();
  await client.query('BEGIN');
  await client.query(sql, params);
  const pid = Number((await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid);
  return { client, pid };
}

/** Stops a post that has tags after it has written its story row. */
const HOLD_TAGS = 'LOCK TABLE story_tags IN EXCLUSIVE MODE';
const TAGS = [{ slug: 'first', name: 'First' }];

test('a branch posted twice at once while its hub is reassigned does not deadlock', async (t) => {
  const pool = await scratchStore(t);
  const to = await addAgent(pool, { name: `agent-${randomUUID()}`, tokenHash: hashAgentToken(randomUUID()) });
  const hub = storyPost({ id: uid('a') });
  // A hub that sorts after ours: a post linking it takes its own hub first, then waits for this one.
  const far = storyPost({ id: uid('z') });
  await putStory(pool, TEST_WRITER, hub);
  await putStory(pool, TEST_WRITER, far);
  const branch = storyPost({ id: uid('b'), role: 'branch', hubId: hub.id, title: 'New branch' });
  const tags = await holding(pool, HOLD_TAGS);
  const farRow = await holding(pool, HOLD_STORY, [far.id]);
  const writes: Array<Promise<PromiseSettledResult<unknown>>> = [];
  const start = (write: Promise<unknown>): void => {
    writes.push(Promise.allSettled([write]).then(([result]) => result));
  };
  try {
    start(putStory(pool, TEST_WRITER, { ...branch, tags: TAGS }));
    await waitForWaiters(pool, tags.pid, 1);
    // The second post starts while the first has not committed, then both wait: it on the first, or on the far hub.
    start(putStory(pool, TEST_WRITER, { ...branch, links: [{ toStoryId: far.id, note: 'See also' }] }));
    await waitForWaiters(pool, [tags.pid, farRow.pid], 2);
    await tags.client.query('COMMIT');
    await writes[0];
    await waitForWaiters(pool, farRow.pid, 1);
    start(reassignStory(pool, { storyId: hub.id, toAgent: to.agent.name }));
    await waitForWaiters(pool, farRow.pid, 2);
  } finally {
    await tags.client.query('COMMIT').catch(() => undefined);
    await farRow.client.query('COMMIT').catch(() => undefined);
    tags.client.release();
    farRow.client.release();
  }
  assertAllDone(await Promise.all(writes));
  const stored = await pool.query<{ creator: string; owner: string | null }>(
    'SELECT created_by_agent_id AS creator, owner_user_id AS owner FROM stories WHERE id = $1',
    [branch.id],
  );
  assert.deepEqual(stored.rows, [{ creator: to.agent.id, owner: null }]);
});

for (const kind of ['shared', 'private'] as const) {
  test(`a ${kind} first post that met another agent's first post of the same id is told to retry`, async (t) => {
    const pool = await scratchStore(t);
    const other = await otherWriter(pool);
    const ownerUserId = kind === 'private' ? (await user(pool)).id : null;
    const post = storyPost({ ownerUserId });
    const results = await overlap(
      pool,
      HOLD_TAGS,
      [],
      () => putStory(pool, TEST_WRITER, { ...post, tags: TAGS }),
      () => putStory(pool, other, { ...post, title: 'Theirs' }),
    );
    assert.equal(results[0]?.status, 'fulfilled');
    await refused(
      Promise.reject((results[1] as PromiseRejectedResult).reason),
      'conflict',
      new RegExp(`^story id ${post.id} was just created by another writer; retry$`),
    );
    assert.equal((await readStory(pool, post.id))?.title, post.title);
  });
}

test("a first post that met its own agent's story of the same id is a re-post, and the admin's owner sticks", async (t) => {
  const pool = await scratchStore(t);
  const ownerUserId = (await user(pool)).id;
  const template = storyPost();
  await putStory(pool, TEST_WRITER, template);
  const post = storyPost();
  // The other post's transaction and the admin's choice after it, as one: it holds this id's turn.
  const turn = await holding(pool, 'SELECT pg_advisory_xact_lock(540, hashtext($1))', [post.id]);
  let running: Promise<unknown> | undefined;
  try {
    running = putStory(pool, TEST_WRITER, post);
    running.catch(() => undefined);
    await waitForWaiters(pool, turn.pid, 1);
    await turn.client.query(
      `INSERT INTO stories SELECT (jsonb_populate_record(s, jsonb_build_object(
         'id', $1::text, 'owner_user_id', $2::text, 'visibility_set_at', now()))).*
       FROM stories s WHERE s.id = $3`,
      [post.id, ownerUserId, template.id],
    );
  } finally {
    await turn.client.query('COMMIT').catch(() => undefined);
    turn.client.release();
  }
  await running;
  const stored = await pool.query<{ owner: string | null; title: string }>(
    'SELECT owner_user_id AS owner, title FROM stories WHERE id = $1',
    [post.id],
  );
  assert.deepEqual(stored.rows, [{ owner: ownerUserId, title: post.title }]);
});

test('a first post does not wait for a post of another story', async (t) => {
  const pool = await scratchStore(t);
  const stalled = storyPost();
  const tags = await holding(pool, HOLD_TAGS);
  let running: Promise<unknown> | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    running = putStory(pool, TEST_WRITER, { ...stalled, tags: TAGS });
    running.catch(() => undefined);
    await waitForWaiters(pool, tags.pid, 1);
    const other = putStory(pool, TEST_WRITER, storyPost()).then((result) => result.outcome);
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve('waiting'), 2000);
    });
    assert.equal(await Promise.race([other, late]), 'created');
  } finally {
    clearTimeout(timer);
    await tags.client.query('ROLLBACK').catch(() => undefined);
    tags.client.release();
    await running?.catch(() => undefined);
  }
});

test('a link to a missing, private or removed story answers as before', async (t) => {
  const pool = store(t);
  const owner = await user(pool);
  const other = await otherWriter(pool);
  const hidden = storyPost({ ownerUserId: owner.id });
  await putStory(pool, other, hidden);
  const gone = await removedHub(pool);
  const post = storyPost();
  await putStory(pool, TEST_WRITER, post);
  const linked = (toStoryId: string, base: StoryPost = post) => ({ ...base, links: [{ toStoryId, note: 'See also' }] });

  for (const base of [post, storyPost()]) {
    const missing = uid('story');
    await refused(putStory(pool, TEST_WRITER, linked(missing, base)), 'missing', new RegExp(`${missing} does not exist$`));
    await refused(putStory(pool, TEST_WRITER, linked(gone.id, base)), 'invalid', new RegExp(`^link to ${gone.id} is removed$`));
  }
  // Another agent's private story answers as a live one does, so the answer does not give it away.
  assert.equal((await putStory(pool, TEST_WRITER, linked(hidden.id))).outcome, 'updated');
});

/** Run a write while another transaction holds `mode` on a story row; it must not wait. */
async function doesNotWaitFor(pool: Pool, storyId: string, mode: string, write: () => Promise<unknown>): Promise<void> {
  const holder = await pool.connect();
  let running: Promise<unknown> | undefined;
  try {
    await holder.query('BEGIN');
    await holder.query(`SELECT 1 FROM stories WHERE id = $1 ${mode}`, [storyId]);
    running = write();
    const first = await Promise.race([
      running.then(() => 'done'),
      new Promise((resolve) => setTimeout(() => resolve('waiting'), 2000)),
    ]);
    assert.equal(first, 'done');
  } finally {
    await holder.query('ROLLBACK').catch(() => undefined);
    holder.release();
    await running?.catch(() => undefined);
  }
}

test('two item writes on one story do not wait on each other', async (t) => {
  const pool = store(t);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  // FOR SHARE is what an item write holds on its story.
  await doesNotWaitFor(pool, story.id, 'FOR SHARE', () => putEntry(pool, TEST_WRITER, dayEntry(story.id)));
});

test('a post takes no more on a link target than its links need', async (t) => {
  const pool = store(t);
  const target = storyPost();
  const post = storyPost();
  await putStory(pool, TEST_WRITER, target);
  await putStory(pool, TEST_WRITER, post);
  const linked = { ...post, links: [{ toStoryId: target.id, note: 'See also' }] };
  // A new link takes only what its foreign key does, so it passes a write that keeps the key.
  await doesNotWaitFor(pool, target.id, 'FOR NO KEY UPDATE', () => putStory(pool, TEST_WRITER, linked));
  // A link already stored takes nothing on its target.
  await doesNotWaitFor(pool, target.id, 'FOR UPDATE', () =>
    putStory(pool, TEST_WRITER, { ...linked, title: 'Retitled' }),
  );
});

// NEWS-529: the admin's feature action and the claim of unattributed rows lock stories in the same order.

async function featuredIds(pool: Pool): Promise<string[]> {
  const found = await pool.query<{ id: string }>('SELECT id FROM stories WHERE featured_at IS NOT NULL');
  return found.rows.map((row) => row.id);
}

/** A hub and its branch. The hub's id sorts first, so an order by id alone would take it first. */
async function hubAndBranch(pool: Pool): Promise<{ hub: StoryPost; branch: StoryPost }> {
  const hub = storyPost({ id: uid('a') });
  const branch = storyPost({ id: uid('b'), role: 'branch', hubId: hub.id, title: 'Branch' });
  await putStory(pool, TEST_WRITER, hub);
  await putStory(pool, TEST_WRITER, branch);
  return { hub, branch };
}

for (const [from, to] of [
  ['branch', 'hub'],
  ['hub', 'branch'],
] as const) {
  test(`featuring a ${to} while its ${from} is featured does not deadlock with a branch re-post`, async (t) => {
    const pool = await scratchStore(t);
    const pair = await hubAndBranch(pool);
    await featureStory(pool, pair[from].id);
    const results = await overlap(
      pool,
      HOLD_STORY,
      [pair.branch.id],
      () => putStory(pool, TEST_WRITER, { ...pair.branch, title: 'Branch, updated' }),
      () => featureStory(pool, pair[to].id),
    );
    assertAllDone(results);
    assert.deepEqual(await featuredIds(pool), [pair[to].id]);
  });
}

test('featuring a story does not deadlock with a post linking the featured one to it', async (t) => {
  const pool = await scratchStore(t);
  const low = storyPost({ id: uid('a') });
  const high = storyPost({ id: uid('b') });
  await putStory(pool, TEST_WRITER, low);
  await putStory(pool, TEST_WRITER, high);
  await featureStory(pool, low.id);
  const results = await overlap(
    pool,
    HOLD_STORY,
    [low.id],
    () => putStory(pool, TEST_WRITER, { ...low, links: [{ toStoryId: high.id, note: 'See also' }] }),
    () => featureStory(pool, high.id),
  );
  assertAllDone(results);
  assert.deepEqual(await featuredIds(pool), [high.id]);
});

test('featuring does not wait on a key lock on the story featured before', async (t) => {
  const pool = await scratchStore(t);
  const { hub, branch } = await hubAndBranch(pool);
  await featureStory(pool, hub.id);
  // What a new link or entry holds on its story. Clearing the mark keeps the key.
  await doesNotWaitFor(pool, hub.id, 'FOR KEY SHARE', () => featureStory(pool, branch.id));
});

test('a feature that waited for another setter locks what that one featured, in order', async (t) => {
  const pool = await scratchStore(t);
  const { hub, branch } = await hubAndBranch(pool);
  const setter = await pool.connect();
  const poster = await pool.connect();
  let running: Promise<unknown> | undefined;
  try {
    // Another setter, part way through featuring the branch.
    await setter.query('BEGIN');
    await setter.query('SELECT pg_advisory_xact_lock(486486)');
    await setter.query('UPDATE stories SET featured_at = now() WHERE id = $1', [branch.id]);
    const setterPid = Number((await setter.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid);
    running = featureStory(pool, hub.id);
    running.catch(() => undefined);
    await waitForWaiters(pool, setterPid, 1);
    // Queued on the branch before the waiting feature can ask for it.
    await poster.query('BEGIN');
    const posterPid = Number((await poster.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid);
    const held = poster.query(HOLD_STORY, [branch.id]);
    await waitForWaiters(pool, setterPid, 2);
    await setter.query('COMMIT');
    await held;
    await waitForWaiters(pool, posterPid, 1);
    // The branch comes first in the order, so the hub is not taken yet.
    await pool.query(`${HOLD_STORY} NOWAIT`, [hub.id]);
    await poster.query('COMMIT');
    assert.deepEqual(await running, { result: 'set' });
    assert.deepEqual(await featuredIds(pool), [hub.id]);
  } finally {
    await setter.query('ROLLBACK').catch(() => undefined);
    await poster.query('ROLLBACK').catch(() => undefined);
    setter.release();
    poster.release();
    await running?.catch(() => undefined);
  }
});

/** A story as the pre-v5 server stored it: no creator and no writer. */
async function unclaimed(pool: Pool, post: StoryPost): Promise<void> {
  await pool.query('INSERT INTO stories (id, role, hub_id, title, status) VALUES ($1, $2, $3, $4, $5)', [
    post.id,
    post.role,
    post.hubId ?? null,
    post.title,
    post.status,
  ]);
}

test('a claim of unattributed stories beside a branch re-post does not deadlock', async (t) => {
  const pool = await scratchStore(t);
  const hub = storyPost({ id: uid('a') });
  const branch = storyPost({ id: uid('b'), role: 'branch', hubId: hub.id, title: 'Branch' });
  // Stored hub first, so an update in no set order takes the hub first.
  await unclaimed(pool, hub);
  await unclaimed(pool, branch);
  // The same content as stored: before or after the claim, the post writes nothing.
  const results = await overlap(
    pool,
    HOLD_STORY,
    [branch.id],
    () => putStory(pool, TEST_WRITER, branch),
    () => claimForAgent(pool, TEST_AGENT_ID),
  );
  assertAllDone(results);
  const claim = results[1] as PromiseFulfilledResult<{ stories: number }>;
  assert.equal(claim.value.stories, 2);
});

test('a claim locks unattributed stories by id in byte order', async (t) => {
  const pool = await scratchStore(t);
  // A column collation that puts "a" before "Z", as a server locale may.
  await pool.query('ALTER TABLE stories ALTER COLUMN id TYPE text COLLATE "en-US-x-icu"');
  const first = storyPost({ id: uid('Z') });
  const second = storyPost({ id: uid('a') });
  await unclaimed(pool, second);
  await unclaimed(pool, first);
  const holder = await pool.connect();
  let running: Promise<unknown> | undefined;
  try {
    await holder.query('BEGIN');
    await holder.query(HOLD_STORY, [first.id]);
    const pid = Number((await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid);
    running = claimForAgent(pool, TEST_AGENT_ID);
    running.catch(() => undefined);
    await waitForWaiters(pool, pid, 1);
    await pool.query(`${HOLD_STORY} NOWAIT`, [second.id]);
  } finally {
    await holder.query('ROLLBACK').catch(() => undefined);
    holder.release();
    await running?.catch(() => undefined);
  }
});

test('a claim does not wait on a key lock on an unattributed story', async (t) => {
  const pool = await scratchStore(t);
  const story = storyPost();
  await unclaimed(pool, story);
  await doesNotWaitFor(pool, story.id, 'FOR KEY SHARE', () => claimForAgent(pool, TEST_AGENT_ID));
});

test('an entry with no link takes links once, with nothing else changed (NEWS-547)', async (t) => {
  const pool = store(t);
  const story = storyPost({ sources: [{ id: uid('src'), outlet: 'Axios', url: 'https://example.com/a' }] });
  await putStory(pool, TEST_WRITER, story);
  const bare = {
    id: uid('entry'),
    storyId: story.id,
    occurredAt: '2026-12-29T12:00:00Z',
    precision: 'time' as const,
    headline: 'Tanker struck',
    label: 'reported' as const,
    body: 'As stored.',
    sources: [],
    tags: [{ slug: 'hormuz', name: 'Hormuz' }],
  };
  const link = { url: 'https://example.com/b', label: 'Reuters' };
  assert.equal((await putEntry(pool, TEST_WRITER, bare)).outcome, 'created');
  const arrived = async () =>
    (await pool.query('SELECT received_at, written_by_agent_id FROM story_entries WHERE id = $1', [bare.id])).rows[0];
  const before = await arrived();

  // Any other change is refused, links or not.
  await refused(putEntry(pool, TEST_WRITER, { ...bare, headline: 'Other', sources: [link] }), 'conflict');
  await refused(putEntry(pool, TEST_WRITER, { ...bare, tags: [], sources: [link] }), 'conflict');

  const filled = { ...bare, sources: [{ sourceId: story.sources?.[0]?.id ?? '' }, link] };
  const other = await addAgent(pool, { name: `desk ${randomUUID()}`, tokenHash: hashAgentToken(randomUUID()) });
  assert.deepEqual(await putEntry(pool, { agentId: other.agent.id }, filled), { id: bare.id, outcome: 'updated' });
  const read = (await readIngested(pool, 'entry', bare.id, TEST_READER)) as { body: string; sources: Array<{ url: string; label: string }> };
  assert.equal(read.body, 'As stored.');
  assert.deepEqual(read.sources.map((s) => [s.label, s.url]), [['Axios', 'https://example.com/a'], ['Reuters', link.url]]);
  assert.deepEqual(await arrived(), before, 'it keeps its first writer and arrival time');

  // It has links now, so it is fixed like any entry.
  assert.equal((await putEntry(pool, TEST_WRITER, filled)).outcome, 'unchanged');
  await refused(putEntry(pool, TEST_WRITER, { ...bare, sources: [link] }), 'conflict');
  await refused(putEntry(pool, TEST_WRITER, bare), 'conflict');
});

test('links are refused for a removed entry, from a person, and when a named outlet is dropped (NEWS-547)', async (t) => {
  const pool = store(t);
  const outlet = uid('src');
  const story = storyPost({ sources: [{ id: outlet, outlet: 'IRNA' }] });
  await putStory(pool, TEST_WRITER, story);
  const named = {
    id: uid('entry'),
    storyId: story.id,
    occurredAt: '2026-12-29T12:00:00Z',
    precision: 'time' as const,
    headline: 'Statement',
    label: 'official' as const,
    sources: [{ sourceId: outlet }] as Array<{ sourceId?: string; url?: string; label?: string }>,
  };
  await putEntry(pool, TEST_WRITER, named);
  const ap = { url: 'https://example.com/ap', label: 'AP' };
  await refused(putEntry(pool, TEST_WRITER, { ...named, sources: [ap] }), 'conflict');
  const stored = (await readIngested(pool, 'entry', named.id, TEST_READER)) as { sources: Array<{ label: string }> };
  assert.deepEqual(stored.sources.map((s) => s.label), ['IRNA'], 'a refused fill changes nothing');
  const reader = await user(pool);
  const both = { ...named, sources: [{ sourceId: outlet, url: 'https://example.com/irna' }, ap] };
  await refused(putEntry(pool, { userId: reader.id }, both), 'conflict');
  assert.equal((await putEntry(pool, TEST_WRITER, both)).outcome, 'updated');

  const gone = { ...named, id: uid('entry'), sources: [] };
  await putEntry(pool, TEST_WRITER, gone);
  await softRemove(pool, TEST_WRITER, 'entry', gone.id, 'spam');
  await refused(putEntry(pool, TEST_WRITER, { ...gone, sources: [ap] }), 'conflict');
});

test('two identical link posts at once: one adds them, the other finds nothing to do (NEWS-547)', async (t) => {
  const pool = store(t);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  for (let round = 0; round < 5; round += 1) {
    const bare = linkless(story.id);
    await putEntry(pool, TEST_WRITER, bare);
    const filled = { ...bare, sources: [{ url: 'https://example.com/b', label: 'Reuters' }] };
    const results = await Promise.all([putEntry(pool, TEST_WRITER, filled), putEntry(pool, TEST_WRITER, filled)]);
    assert.deepEqual(results.map((r) => r.outcome).sort(), ['unchanged', 'updated']);
  }
});

test('a cited story source that gained its link gives it to the entry (NEWS-547)', async (t) => {
  const pool = store(t);
  const outlet = uid('src');
  const story = storyPost({ sources: [{ id: outlet, outlet: 'IRNA' }] });
  await putStory(pool, TEST_WRITER, story);
  const cited = { ...linkless(story.id), sources: [{ sourceId: outlet }] };
  await putEntry(pool, TEST_WRITER, cited);
  assert.equal((await putEntry(pool, TEST_WRITER, cited)).outcome, 'unchanged', 'no link yet');
  await putStory(pool, TEST_WRITER, { ...story, sources: [{ id: outlet, outlet: 'IRNA', url: 'https://example.com/irna' }] });
  // The same outlet name without the story source it came from is not the same citation.
  await refused(
    putEntry(pool, TEST_WRITER, { ...cited, sources: [{ url: 'https://example.com/x', label: 'IRNA' }] }),
    'conflict',
  );
  assert.equal((await putEntry(pool, TEST_WRITER, cited)).outcome, 'updated');
  assert.equal((await putEntry(pool, TEST_WRITER, cited)).outcome, 'unchanged');
});

test('a story source renamed as it gains its link still gives it to the entry (NEWS-547)', async (t) => {
  const pool = store(t);
  const outlet = uid('src');
  const story = storyPost({ sources: [{ id: outlet, outlet: 'IRNA' }] });
  await putStory(pool, TEST_WRITER, story);
  const cited = { ...linkless(story.id), sources: [{ sourceId: outlet }] };
  await putEntry(pool, TEST_WRITER, cited);
  await putStory(pool, TEST_WRITER, { ...story, sources: [{ id: outlet, outlet: 'IRNA (state agency)', url: 'https://example.com/irna' }] });
  await refused(putEntry(pool, TEST_WRITER, { ...cited, sources: [{ sourceId: outlet, label: 'Other' }] }), 'conflict');
  assert.equal((await putEntry(pool, TEST_WRITER, cited)).outcome, 'updated');
  assert.equal((await putEntry(pool, TEST_WRITER, cited)).outcome, 'unchanged');
});

test('an entry with an artifact takes no links; once the artifact is removed it does (NEWS-547)', async (t) => {
  const pool = store(t);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  const record = { id: uid('rec'), type: 'filing', title: 'Docket entry', issuer: 'Fifth Circuit', url: `https://example.gov/${uid('r')}` } as const;
  await putArtifact(pool, TEST_WRITER, record);
  const bare = { ...linkless(story.id), artifactIds: [record.id] };
  await putEntry(pool, TEST_WRITER, bare);
  const filled = { ...bare, sources: [{ url: 'https://example.com/b', label: 'Reuters' }] };
  await refused(putEntry(pool, TEST_WRITER, filled), 'conflict');
  await softRemove(pool, TEST_WRITER, 'artifact', record.id, 'wrong file');
  await refused(putEntry(pool, TEST_WRITER, { ...filled, artifactIds: [] }), 'conflict');
  assert.equal((await putEntry(pool, TEST_WRITER, filled)).outcome, 'updated');
});

/** An entry as an agent posts it when it leaves the link out. */
function linkless(storyId: string) {
  return {
    id: uid('entry'),
    storyId,
    occurredAt: '2026-12-29T12:00:00Z',
    precision: 'time' as const,
    headline: 'Tanker struck',
    label: 'reported' as const,
    sources: [],
  };
}
