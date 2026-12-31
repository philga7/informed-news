import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import {
  createBreakingItem,
  createStory,
  createStoryEntry,
  ensureDashboardSchema,
  type BreakingItemInput,
  type StoryRecord,
} from '../store/postgres/dashboardStore.js';
import { readBreaking, readBreakingForDay } from '../store/postgres/breakingRead.js';
import { setFollowState } from '../store/postgres/followStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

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
  const text = await resp.text();
  assert.equal(resp.status, 200, text);
  return resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; ');
}

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, { email: `${name}-${randomUUID()}@example.com`, displayName: name, passwordHash });
}

function hub(pool: Pool, title: string, ownerUserId: string | null = null): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title,
    status: 'developing',
    ownerUserId,
    nowSummary: null,
  });
}

function branch(pool: Pool, hubId: string, title: string): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: 'branch',
    hubId,
    title,
    status: 'developing',
    ownerUserId: null,
    nowSummary: null,
  });
}

function brk(pool: Pool, id: string, occurredAt: string, extra: Partial<BreakingItemInput> = {}) {
  return createBreakingItem(pool, TEST_WRITER, { id, occurredAt, headline: `H ${id}`, label: 'reported', ...extra });
}

async function getBreaking(base: string, cookie: string): Promise<{ id: string; private: boolean }[]> {
  const resp = await fetch(`${base}/api/dashboard`, { headers: { cookie } });
  const body = (await resp.json()) as { breaking: { id: string; private: boolean }[] };
  assert.equal(resp.status, 200);
  return body.breaking.map((item) => ({ id: item.id, private: item.private }));
}

const NOW = new Date('2026-12-02T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;
const viewer = { userId: null, admin: false };

test('empty: breaking is []', async (t) => {
  const pool = await scratch(t);
  assert.deepEqual(await readBreaking(pool, viewer, NOW), []);
});

test('window: inside, exactly 24 hours old, just older, after now', async (t) => {
  const pool = await scratch(t);
  await brk(pool, 'inside', ago(HOUR));
  await brk(pool, 'edge', ago(24 * HOUR));
  await brk(pool, 'older', ago(24 * HOUR + 1));
  await brk(pool, 'future', new Date(NOW.getTime() + 1).toISOString());
  await brk(pool, 'now', NOW.toISOString());
  const ids = (await readBreaking(pool, viewer, NOW)).map((i) => i.id);
  assert.deepEqual(ids, ['now', 'inside', 'edge']);
});

test('order: newest first, ties by id ascending', async (t) => {
  const pool = await scratch(t);
  await brk(pool, 'b', ago(2 * HOUR));
  await brk(pool, 'a', ago(2 * HOUR));
  await brk(pool, 'c', ago(HOUR));
  await brk(pool, 'd', ago(3 * HOUR));
  assert.deepEqual((await readBreaking(pool, viewer, NOW)).map((i) => i.id), ['c', 'a', 'b', 'd']);
});

test('limit of 100, and unseen private rows do not use up places', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const secret = await hub(pool, 'Secret', owner.id);
  for (let i = 0; i < 10; i += 1) {
    await brk(pool, `p${i}`, ago(i * 1000), { storyId: secret.id });
  }
  for (let i = 0; i < 105; i += 1) {
    await brk(pool, `s${String(i).padStart(3, '0')}`, ago(HOUR + i * 1000));
  }
  const seen = await readBreaking(pool, viewer, NOW);
  assert.equal(seen.length, 100);
  assert.equal(seen[0]?.id, 's000');
  assert.equal(seen[99]?.id, 's099');
  const owned = await readBreaking(pool, { userId: owner.id, admin: false }, NOW);
  assert.equal(owned.length, 100);
  assert.equal(owned[0]?.id, 'p0');
});

test('fields: all present, then each optional one null', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'S');
  const entry = await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: ago(HOUR),
    precision: 'time',
    headline: 'E',
    label: 'reported',
    sources: [],
  });
  await brk(pool, 'full', ago(HOUR), {
    label: 'official',
    sourceName: 'Wire',
    via: 'Agent',
    url: 'https://example.com/x',
    storyId: story.id,
    entryId: entry.id,
  });
  await brk(pool, 'bare', ago(2 * HOUR));
  const [full, bare] = await readBreaking(pool, viewer, NOW);
  assert.deepEqual(full, {
    id: 'full',
    occurredAt: ago(HOUR),
    headline: 'H full',
    label: 'official',
    sourceName: 'Wire',
    via: 'Agent',
    url: 'https://example.com/x',
    storyId: story.id,
    entryId: entry.id,
    private: false,
  });
  assert.deepEqual(bare, {
    id: 'bare',
    occurredAt: ago(2 * HOUR),
    headline: 'H bare',
    label: 'reported',
    sourceName: null,
    via: null,
    url: null,
    storyId: null,
    entryId: null,
    private: false,
  });
});

test('visibility through GET /api/dashboard', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const admin = await user(pool, 'admin');
  const priv = await hub(pool, 'Private', owner.id);
  const shared = await hub(pool, 'Shared');
  const at = Date.now() - HOUR;
  await brk(pool, 'a-private', new Date(at).toISOString(), { storyId: priv.id });
  await brk(pool, 'b-shared', new Date(at - 1000).toISOString(), { storyId: shared.id });
  await brk(pool, 'c-none', new Date(at - 2000).toISOString());
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email.toUpperCase(),
  });
  const all = [
    { id: 'a-private', private: true },
    { id: 'b-shared', private: false },
    { id: 'c-none', private: false },
  ];
  const rest = all.slice(1);
  const as = async (u: UserRecord) => getBreaking(base, await login(base, { email: u.email, password: 'secret' }));
  assert.deepEqual(await as(owner), all);
  assert.deepEqual(await as(admin), all);
  assert.deepEqual(await as(other), rest);
  assert.deepEqual(await getBreaking(base, await login(base, { password: 'pw' })), rest);
});

test('hidden: own hide, admin hide, other hide, follow, hub with branch', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const someone = await user(pool, 'someone');
  const admin = await user(pool, 'admin');
  const sharedHidden = await hub(pool, 'Shared hidden');
  const privHidden = await hub(pool, 'Private hidden', admin.id);
  const followed = await hub(pool, 'Followed');
  const theirHide = await hub(pool, 'Hidden by someone');
  const parent = await hub(pool, 'Parent hub');
  const child = await branch(pool, parent.id, 'Child');
  const at = Date.now() - HOUR;
  const stamp = (n: number) => new Date(at - n * 1000).toISOString();
  await brk(pool, 'shared-hidden', stamp(0), { storyId: sharedHidden.id });
  await brk(pool, 'priv-hidden', stamp(1), { storyId: privHidden.id });
  await brk(pool, 'followed', stamp(2), { storyId: followed.id });
  await brk(pool, 'their-hide', stamp(3), { storyId: theirHide.id });
  await brk(pool, 'branch', stamp(4), { storyId: child.id });
  await setFollowState(pool, reader.id, { kind: 'story', storyId: sharedHidden.id }, 'hide');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: followed.id }, 'follow');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: parent.id }, 'hide');
  await setFollowState(pool, someone.id, { kind: 'story', storyId: theirHide.id }, 'hide');
  await setFollowState(pool, admin.id, { kind: 'story', storyId: sharedHidden.id }, 'hide');
  await setFollowState(pool, admin.id, { kind: 'story', storyId: privHidden.id }, 'hide');
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });
  const ids = async (u: UserRecord) =>
    (await getBreaking(base, await login(base, { email: u.email, password: 'secret' }))).map((i) => i.id);
  assert.deepEqual(await ids(reader), ['followed', 'their-hide', 'branch']);
  assert.deepEqual(await ids(admin), ['followed', 'their-hide', 'branch']);
  assert.deepEqual(await ids(someone), ['shared-hidden', 'followed', 'branch']);
  const anon = await getBreaking(base, await login(base, { password: 'pw' }));
  assert.deepEqual(anon.map((i) => i.id), ['shared-hidden', 'followed', 'their-hide', 'branch']);
});

const REMOVED_AT = new Date('2026-12-03T15:00:00.000Z');

test('a reader does not see a Breaking item that is removed or whose story is removed', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const gone = await hub(pool, 'Gone story');
  const kept = await hub(pool, 'Kept story');
  await brk(pool, 'story-gone', ago(HOUR), { storyId: gone.id, headline: 'Story gone headline' });
  await brk(pool, 'item-gone', ago(2 * HOUR), { storyId: kept.id, headline: 'Item gone headline' });
  await brk(pool, 'both-gone', ago(30 * 60 * 1000), { storyId: gone.id, headline: 'Both gone headline' });
  await brk(pool, 'live', ago(3 * HOUR), { storyId: kept.id, headline: 'Live headline' });
  await softRemove(pool, TEST_WRITER, 'breaking', 'item-gone', 'duplicate', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'breaking', 'both-gone', 'item withdrawn', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'story', gone.id, 'story withdrawn', REMOVED_AT);

  for (const who of [viewer, { userId: reader.id, admin: false }]) {
    const rows = await readBreaking(pool, who, NOW);
    assert.deepEqual(
      rows.map((row) => row.id),
      ['live'],
    );
    const text = JSON.stringify(rows);
    for (const id of ['story-gone', 'item-gone', 'both-gone']) {
      assert.equal(text.includes(id), false, id);
    }
    assert.equal(text.includes('Story gone headline'), false);
    assert.equal(text.includes('Item gone headline'), false);
    assert.equal(text.includes('Both gone headline'), false);
    assert.equal(Object.hasOwn(rows[0] ?? {}, 'removed'), false);
  }
});

test('an admin sees a removed Breaking item and an item on a removed story', async (t) => {
  const pool = await scratch(t);
  const gone = await hub(pool, 'Gone story');
  const kept = await hub(pool, 'Kept story');
  await brk(pool, 'story-gone', ago(HOUR), { storyId: gone.id, headline: 'Story gone headline' });
  await brk(pool, 'item-gone', ago(2 * HOUR), { storyId: kept.id, headline: 'Item gone headline' });
  await brk(pool, 'both-gone', ago(30 * 60 * 1000), { storyId: gone.id, headline: 'Both gone headline' });
  await brk(pool, 'live', ago(3 * HOUR), { storyId: kept.id, headline: 'Live headline' });
  await softRemove(pool, TEST_WRITER, 'breaking', 'item-gone', 'duplicate', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'breaking', 'both-gone', 'item withdrawn', REMOVED_AT);
  await softRemove(pool, TEST_WRITER, 'story', gone.id, 'story withdrawn', REMOVED_AT);

  const rows = await readBreaking(pool, { userId: null, admin: true }, NOW);
  const item = (
    id: string,
    occurredAt: string,
    headline: string,
    storyId: string,
    removed?: { text: string },
  ) => ({
    id,
    occurredAt,
    headline,
    label: 'reported' as const,
    sourceName: null,
    via: null,
    url: null,
    storyId,
    entryId: null,
    private: false,
    ...(removed === undefined ? {} : { removed }),
  });
  assert.deepEqual(rows, [
    item('both-gone', ago(30 * 60 * 1000), 'Both gone headline', gone.id, {
      text: 'Removed on 2026-12-03: item withdrawn',
    }),
    item('story-gone', ago(HOUR), 'Story gone headline', gone.id, {
      text: 'Removed on 2026-12-03: story withdrawn',
    }),
    item('item-gone', ago(2 * HOUR), 'Item gone headline', kept.id, {
      text: 'Removed on 2026-12-03: duplicate',
    }),
    item('live', ago(3 * HOUR), 'Live headline', kept.id),
  ]);
});

test('an item dated just after the read shows once its time comes, with the window, private and hide rules unchanged (NEWS-324)', async (t) => {
  const pool = await scratch(t);
  const ahead = new Date(NOW.getTime() + 90_000).toISOString();
  await brk(pool, 'ahead', ahead);
  await brk(pool, 'past', ago(HOUR));
  assert.deepEqual((await readBreaking(pool, viewer, NOW)).map((i) => i.id), ['past']);
  const later = new Date(NOW.getTime() + 90_000);
  assert.deepEqual((await readBreaking(pool, viewer, later)).map((i) => i.id), ['ahead', 'past']);
});

test('an admin-only item is for the admin alone, on every read; its credit link comes with it (NEWS-552)', async (t) => {
  const pool = await scratch(t);
  await brk(pool, 'mine', ago(HOUR), { via: 'Finder', viaUrl: 'https://finder.example/1', adminOnly: true });
  await brk(pool, 'all', ago(2 * HOUR));
  const day = '2026-12-02';
  for (const read of [
    (who: { userId: string | null; admin: boolean }) => readBreaking(pool, who, NOW),
    (who: { userId: string | null; admin: boolean }) => readBreakingForDay(pool, who, day, NOW),
  ]) {
    assert.deepEqual((await read(viewer)).map((i) => i.id), ['all']);
    assert.deepEqual((await read({ userId: 'someone', admin: false })).map((i) => i.id), ['all']);
    const [mine, all] = await read({ userId: null, admin: true });
    assert.deepEqual([mine?.id, mine?.viaUrl, mine?.adminOnly], ['mine', 'https://finder.example/1', true]);
    assert.equal(all !== undefined && ('viaUrl' in all || 'adminOnly' in all), false);
  }
});
