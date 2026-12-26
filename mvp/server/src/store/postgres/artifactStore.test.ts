import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { hashAgentToken, generateAgentToken } from '../../ingest/agentToken.js';
import { ensureTestAgent, TEST_AGENT_ID, TEST_WRITER, testPool } from '../../testing/dashboardTestDb.js';
import { addAgent } from './agentStore.js';
import { ArtifactLinkTakenError, artifactUrlKey, putArtifact, type ArtifactInput } from './artifactStore.js';
import { ensureDashboardSchema } from './dashboardStore.js';
import { readFeaturedStory } from './featuredRead.js';
import { putEntry, putStory, readIngested, type EntryPost, type StoryPost } from './ingestStore.js';
import { RemoveForbiddenError, softRemove } from './softRemove.js';
import { DashboardStoreError, type StoreErrorReason } from './storeSupport.js';
import { readStoryRail, type StoryRail } from './storyRailRead.js';
import { readStoryTimeline, type StoryTimeline, type StoryTimelineEntry } from './storyTimelineRead.js';
import { createUser } from './userStore.js';
import type { Writer } from './writer.js';

const ANON = { userId: null, admin: false };
const ADMIN = { userId: null, admin: true };
const NOW = new Date('2026-12-26T12:00:00Z');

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
const link = () => `https://example.gov/records/${randomUUID()}`;

function artifact(over: Partial<ArtifactInput> = {}): ArtifactInput {
  return { id: uid('artifact'), type: 'report', title: 'Quarterly report', issuer: 'IAEA', url: link(), ...over };
}

function storyPost(over: Partial<StoryPost> = {}): StoryPost {
  return { id: uid('story'), role: 'hub', title: 'Hub', status: 'active', ...over };
}

function entryPost(storyId: string, over: Partial<EntryPost> = {}): EntryPost {
  return {
    id: uid('entry'), storyId, occurredAt: '2026-12-20T10:00:00Z', precision: 'time', headline: 'Report is out',
    label: 'official', sources: [], ...over,
  };
}

async function refused(run: Promise<unknown>, reason: StoreErrorReason, message: RegExp): Promise<void> {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof DashboardStoreError, String(error));
    assert.equal(error.reason, reason, error.message);
    assert.match(error.message, message);
    return true;
  });
}

async function otherAgent(pool: Pool): Promise<Writer & { agentId: string }> {
  const { agent } = await addAgent(pool, { name: uid('agent'), tokenHash: hashAgentToken(generateAgentToken()) });
  return { agentId: agent.id };
}

async function rail(pool: Pool, storyId: string, viewer: { userId: string | null; admin: boolean } = ANON) {
  return ((await readStoryRail(pool, storyId, viewer, { now: NOW })) as StoryRail).artifacts;
}

const railIds = async (...args: Parameters<typeof rail>) => (await rail(...args)).map((item) => item.id);

test('links are compared without scheme, host case, trailing slash, tracking or a plain fragment', () => {
  const key = artifactUrlKey('https://www.example.gov/eo/14000');
  for (const same of [
    'http://WWW.Example.gov/eo/14000/',
    'https://www.example.gov/eo/14000?utm_source=x&gclid=1',
    'https://www.example.gov/eo/14000#page=4',
  ]) assert.equal(artifactUrlKey(same), key, same);
  for (const other of [
    'https://www.example.gov/eo/14000?id=2',
    'https://www.example.gov/EO/14000',
    'https://www.example.gov/eo/14000#/annex',
    'https://example.org/eo/14000',
  ]) assert.notEqual(artifactUrlKey(other), key, other);
  assert.equal(artifactUrlKey('https://a.gov/?b=1&utm_medium=y&c=%20d'), 'a.gov?b=1&c=%20d');
  assert.equal(artifactUrlKey('ftp://a.gov/x'), null);
  assert.equal(artifactUrlKey('https://'), null);
});

test('an artifact is stored once, and the same post again changes nothing, from any agent', async (t) => {
  const pool = store(t);
  const post = artifact({ type: 'executive_order', date: '2018-08-06', reference: ' EO 13846 ' });
  assert.deepEqual(await putArtifact(pool, TEST_WRITER, post), { id: post.id, outcome: 'created' });
  assert.deepEqual(await putArtifact(pool, TEST_WRITER, post), { id: post.id, outcome: 'unchanged' });
  const other = await otherAgent(pool);
  assert.deepEqual(await putArtifact(pool, other, post), { id: post.id, outcome: 'unchanged' });
  assert.deepEqual(await readIngested(pool, 'artifact', post.id, other), {
    ...post, reference: 'EO 13846',
    writtenBy: { agent: TEST_AGENT_ID, name: 'Test agent' }, removedAt: null, removedReason: null, removedBy: null,
  });
  assert.equal(await readIngested(pool, 'artifact', uid('none'), other), null);
});

test('a second id for a stored link is refused and names the stored artifact', async (t) => {
  const pool = store(t);
  const post = artifact();
  await putArtifact(pool, TEST_WRITER, post);
  const other = await otherAgent(pool);
  for (const writer of [TEST_WRITER, other]) {
    await assert.rejects(putArtifact(pool, writer, artifact({ url: `${post.url}/?utm_source=feed` })), (error: unknown) => {
      assert.ok(error instanceof ArtifactLinkTakenError);
      assert.equal(error.artifactId, post.id);
      assert.equal(error.reason, 'conflict');
      return true;
    });
  }
  // A correction cannot take another artifact's link either.
  const second = artifact();
  await putArtifact(pool, TEST_WRITER, second);
  await assert.rejects(putArtifact(pool, TEST_WRITER, { ...second, url: post.url }), ArtifactLinkTakenError);
});

test('posts racing on one link or one id leave one artifact', async (t) => {
  const pool = store(t);
  const url = link();
  const byLink = await Promise.allSettled(Array.from({ length: 6 }, () => putArtifact(pool, TEST_WRITER, artifact({ url }))));
  assert.equal(byLink.filter((r) => r.status === 'fulfilled').length, 1);
  for (const r of byLink) if (r.status === 'rejected') assert.ok(r.reason instanceof ArtifactLinkTakenError, String(r.reason));
  const post = artifact();
  const byId = await Promise.all(Array.from({ length: 6 }, () => putArtifact(pool, TEST_WRITER, post)));
  assert.deepEqual(byId.map((r) => r.outcome).sort(), ['created', ...Array(5).fill('unchanged')]);
});

test('only the first writer corrects or removes an artifact, and the change shows on every story that uses it', async (t) => {
  const pool = store(t);
  const other = await otherAgent(pool);
  const post = artifact({ title: 'Reprot' });
  await putArtifact(pool, TEST_WRITER, post);
  const first = storyPost({ artifactIds: [post.id] });
  const second = storyPost();
  await putStory(pool, TEST_WRITER, first);
  await putStory(pool, other, second);
  await putEntry(pool, other, entryPost(second.id, { artifactIds: [post.id] }));

  await refused(putArtifact(pool, other, { ...post, title: 'Mine' }), 'conflict', /first posted it/);
  assert.deepEqual(await putArtifact(pool, TEST_WRITER, { ...post, title: 'Report', url: link() }), { id: post.id, outcome: 'updated' });
  for (const story of [first, second]) {
    const [shown] = await rail(pool, story.id);
    assert.ok(shown && !('removed' in shown));
    assert.equal(shown.title, 'Report');
  }

  await assert.rejects(softRemove(pool, other, 'artifact', post.id, 'Not mine'), RemoveForbiddenError);
  assert.deepEqual(await softRemove(pool, TEST_WRITER, 'artifact', post.id, 'Withdrawn', NOW), { outcome: 'removed' });
  for (const story of [first, second]) {
    assert.deepEqual(await rail(pool, story.id), [{ id: post.id, removed: { text: 'Removed on 2026-12-26: Withdrawn' } }]);
  }
  await refused(putArtifact(pool, TEST_WRITER, { ...post, title: 'Back' }), 'invalid', /is removed/);
});

test('a removed artifact takes no new attachment, keeps old ones, and frees its link', async (t) => {
  const pool = store(t);
  const post = artifact();
  await putArtifact(pool, TEST_WRITER, post);
  const attached = storyPost({ artifactIds: [post.id] });
  await putStory(pool, TEST_WRITER, attached);
  const entry = entryPost(attached.id, { artifactIds: [post.id] });
  await putEntry(pool, TEST_WRITER, entry);
  await softRemove(pool, TEST_WRITER, 'artifact', post.id, 'Wrong record');

  assert.equal((await putStory(pool, TEST_WRITER, attached)).outcome, 'unchanged');
  assert.equal((await putEntry(pool, TEST_WRITER, entry)).outcome, 'unchanged');
  const fresh = storyPost({ artifactIds: [post.id] });
  await refused(putStory(pool, TEST_WRITER, fresh), 'invalid', /artifactId .* is removed/);
  assert.equal(await readIngested(pool, 'story', fresh.id, { agentId: TEST_AGENT_ID }), null);
  await refused(putEntry(pool, TEST_WRITER, entryPost(attached.id, { artifactIds: [post.id] })), 'invalid', /is removed/);
  assert.equal((await putArtifact(pool, TEST_WRITER, artifact({ url: post.url }))).outcome, 'created');
});

test('one artifact backs entries in two stories with one stored row; entries are fixed with their artifacts', async (t) => {
  const pool = store(t);
  const [a, b] = [artifact(), artifact()];
  await putArtifact(pool, TEST_WRITER, a);
  await putArtifact(pool, TEST_WRITER, b);
  const [one, two] = [storyPost(), storyPost()];
  await putStory(pool, TEST_WRITER, one);
  await putStory(pool, TEST_WRITER, two);
  const entry = entryPost(one.id, { artifactIds: [b.id, a.id], sources: [{ url: link(), label: 'Reuters' }] });
  assert.equal((await putEntry(pool, TEST_WRITER, entry)).outcome, 'created');
  assert.equal((await putEntry(pool, TEST_WRITER, entryPost(two.id, { artifactIds: [a.id] }))).outcome, 'created');
  assert.equal((await pool.query('SELECT 1 FROM artifacts WHERE url = $1', [a.url])).rowCount, 1);
  assert.deepEqual(await railIds(pool, two.id), [a.id]);

  assert.equal((await putEntry(pool, TEST_WRITER, entry)).outcome, 'unchanged');
  await refused(putEntry(pool, TEST_WRITER, { ...entry, artifactIds: [a.id] }), 'conflict', /different content/);
  await refused(putEntry(pool, TEST_WRITER, { ...entry, artifactIds: undefined }), 'conflict', /different content/);
  const read = (await readIngested(pool, 'entry', entry.id, { agentId: TEST_AGENT_ID })) as { artifactIds: string[] };
  assert.deepEqual(read.artifactIds, [b.id, a.id]);

  const timeline = (await readStoryTimeline(pool, one.id, ANON, { now: NOW })) as StoryTimeline;
  const shown = timeline.entries[0] as StoryTimelineEntry;
  assert.deepEqual(shown.artifacts, [
    { ...b, date: null, reference: null },
    { ...a, date: null, reference: null },
  ]);
  assert.deepEqual(shown.citations.map((cite) => cite.outlet), ['Reuters']);
});

test('an unknown or repeated artifact, or a source with an artifact\'s link, is refused and stores no entry', async (t) => {
  const pool = store(t);
  const post = artifact();
  await putArtifact(pool, TEST_WRITER, post);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  const none = uid('none');
  await refused(putEntry(pool, TEST_WRITER, entryPost(story.id, { artifactIds: [none] })), 'missing', new RegExp(`artifactId ${none} does not exist`));
  await refused(putStory(pool, TEST_WRITER, { ...story, artifactIds: [none] }), 'missing', /artifactId .* does not exist/);
  await refused(putEntry(pool, TEST_WRITER, entryPost(story.id, { artifactIds: [post.id, post.id] })), 'invalid', /listed twice/);
  await refused(putStory(pool, TEST_WRITER, { ...story, artifactIds: [post.id, post.id] }), 'invalid', /listed twice/);
  await refused(
    putEntry(pool, TEST_WRITER, entryPost(story.id, { artifactIds: [post.id], sources: [{ url: `${post.url}#p2`, label: 'IAEA' }] })),
    'invalid',
    /sources repeats the link/,
  );
  assert.equal((await pool.query('SELECT 1 FROM story_entries WHERE story_id = $1', [story.id])).rowCount, 0);
});

test('a story keeps an artifact left out of a re-post; the rail lists each once, newest record first, undated last', async (t) => {
  const pool = store(t);
  const old = artifact({ date: '1973-11-07' });
  const recent = artifact({ date: '2025-05-31' });
  const undated = artifact();
  for (const item of [old, recent, undated]) await putArtifact(pool, TEST_WRITER, item);
  const story = storyPost({ artifactIds: [old.id, undated.id] });
  await putStory(pool, TEST_WRITER, story);
  await putEntry(pool, TEST_WRITER, entryPost(story.id, { artifactIds: [recent.id, old.id] }));
  assert.equal((await putStory(pool, TEST_WRITER, { ...story, artifactIds: undefined })).outcome, 'unchanged');
  assert.deepEqual(await railIds(pool, story.id), [recent.id, old.id, undated.id]);
  const read = (await readIngested(pool, 'story', story.id, { agentId: TEST_AGENT_ID })) as { artifactIds: string[] };
  assert.deepEqual(read.artifactIds, [old.id, undated.id].sort());
});

test('the rail shows no artifact of a branch, of a removed entry or of an entry dated ahead', async (t) => {
  const pool = store(t);
  const [onBranch, onRemoved, onAhead] = [artifact(), artifact(), artifact()];
  for (const item of [onBranch, onRemoved, onAhead]) await putArtifact(pool, TEST_WRITER, item);
  const hub = storyPost();
  await putStory(pool, TEST_WRITER, hub);
  await putStory(pool, TEST_WRITER, storyPost({ role: 'branch', hubId: hub.id, artifactIds: [onBranch.id] }));
  const gone = entryPost(hub.id, { artifactIds: [onRemoved.id] });
  await putEntry(pool, TEST_WRITER, gone);
  await softRemove(pool, TEST_WRITER, 'entry', gone.id, 'Wrong');
  const ahead = entryPost(hub.id, { artifactIds: [onAhead.id], occurredAt: '2026-12-27T10:00:00Z' });
  await putEntry(pool, TEST_WRITER, ahead, new Date('2026-12-27T10:00:00Z'));

  assert.deepEqual(await rail(pool, hub.id), []);
  assert.deepEqual(await railIds(pool, hub.id, ADMIN), [onRemoved.id]);
  const timeline = (await readStoryTimeline(pool, hub.id, ANON, { now: NOW })) as StoryTimeline;
  assert.deepEqual(Object.keys(timeline.entries[0] ?? {}), ['id', 'removed', 'text']);
});

test('an artifact shared with a private story says nothing about it', async (t) => {
  const pool = store(t);
  const owner = await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'hash', displayName: 'Reader' });
  const post = artifact();
  await putArtifact(pool, TEST_WRITER, post);
  const secret = storyPost({ title: 'Secret', ownerUserId: owner.id, artifactIds: [post.id] });
  const open = storyPost({ artifactIds: [post.id] });
  await putStory(pool, TEST_WRITER, secret);
  await putStory(pool, TEST_WRITER, open);
  assert.equal(await readStoryRail(pool, secret.id, ANON, { now: NOW }), null);
  const other = await otherAgent(pool);
  const seen = JSON.stringify([await rail(pool, open.id), await readIngested(pool, 'artifact', post.id, other)]);
  assert.ok(!seen.includes(secret.id) && !seen.includes('Secret'), seen);
});

test('the landing card names an entry\'s artifact by its issuing body, before its outlets', async (t) => {
  const pool = store(t);
  const [live, removed] = [artifact(), artifact({ issuer: 'Gone' })];
  await putArtifact(pool, TEST_WRITER, live);
  await putArtifact(pool, TEST_WRITER, removed);
  const story = storyPost();
  await putStory(pool, TEST_WRITER, story);
  await putEntry(pool, TEST_WRITER, entryPost(story.id, { artifactIds: [removed.id, live.id], sources: [{ url: link(), label: 'AP' }] }));
  await softRemove(pool, TEST_WRITER, 'artifact', removed.id, 'Wrong');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE stories SET featured_at = NULL WHERE featured_at IS NOT NULL');
    await client.query('UPDATE stories SET featured_at = now() WHERE id = $1', [story.id]);
    const featured = await readFeaturedStory(client as unknown as Pool, NOW);
    assert.deepEqual(featured?.entries[0]?.sources.map((s) => s.outlet), ['IAEA', 'AP']);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
