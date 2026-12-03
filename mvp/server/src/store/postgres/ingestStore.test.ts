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
import { addAgent } from './agentStore.js';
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

  const cfp = { id: uid('cfp'), roundupAt: '2026-11-23T21:00:00Z', title: 'Iran strikes', url: null, status: 'working' as const };
  assert.equal((await putCfpItem(pool, TEST_WRITER, cfp)).outcome, 'created');
  assert.equal((await putCfpItem(pool, TEST_WRITER, cfp)).outcome, 'unchanged');
  await refused(putCfpItem(pool, TEST_WRITER, { ...cfp, status: 'unconfirmed' }), 'conflict');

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
