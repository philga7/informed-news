import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import {
  createStory,
  createStoryEntry,
  ensureDashboardSchema,
  type StoryRecord,
} from './dashboardStore.js';
import { setFollowState } from './followStore.js';
import { markOpened, markRead } from './readMarkerStore.js';
import {
  addEntryTag,
  addStoryCategory,
  createCategory,
  createStorySource,
  createStoryTag,
} from './storyDetailStore.js';
import { createUser, type UserRecord } from './userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER } from '../../testing/dashboardTestDb.js';
import { readNewestEntryTime, readStoryTimeline } from './storyTimelineRead.js';

before(async () => {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  try {
    await ensureDashboardSchema(pool);
    await ensureTestAgent(pool);
  } finally {
    await drop();
  }
});

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, {
    email: `${name}-${randomUUID()}@example.com`,
    displayName: name,
    passwordHash: 'hash',
  });
}

function hub(pool: Pool, title: string, extras: { ownerUserId?: string | null } = {}): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title,
    status: 'developing',
    ownerUserId: extras.ownerUserId ?? null,
  });
}

function branch(pool: Pool, hubStory: StoryRecord, title: string): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: 'branch',
    hubId: hubStory.id,
    title,
    status: 'developing',
  });
}

async function followCount(pool: Pool): Promise<number> {
  const result = await pool.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM user_follows');
  return Number(result.rows[0]?.n ?? 0);
}

async function markerCount(pool: Pool): Promise<number> {
  const result = await pool.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM read_markers');
  return Number(result.rows[0]?.n ?? 0);
}

test('entries are newest first; same occurred_at uses greater id first', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Order');
  const when = '2026-11-20T12:00:00.000Z';
  const low = randomUUID();
  const high = randomUUID();
  const ordered = [low, high].sort();
  const [smaller, greater] = ordered;
  await createStoryEntry(pool, TEST_WRITER, {
    id: smaller,
    storyId: story.id,
    occurredAt: when,
    precision: 'time',
    headline: 'Older id',
    label: 'reported',
    sources: [],
  });
  await createStoryEntry(pool, TEST_WRITER, {
    id: greater,
    storyId: story.id,
    occurredAt: when,
    precision: 'time',
    headline: 'Greater id',
    label: 'reported',
    sources: [],
  });
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-21T12:00:00.000Z',
    precision: 'time',
    headline: 'Newest',
    label: 'reported',
    sources: [],
  });

  const timeline = await readStoryTimeline(pool, story.id, { userId: null, admin: false });
  assert.ok(timeline);
  assert.deepEqual(
    timeline.entries.map((entry) => entry.headline),
    ['Newest', 'Greater id', 'Older id'],
  );
  assert.equal(timeline.entries[1]?.id, greater);
  assert.equal(timeline.entries[2]?.id, smaller);
});

test('day-precision entry keeps precision, midnight occurredAt, and occurredUntil', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Days');
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-10',
    occurredUntil: '2026-11-12',
    precision: 'day',
    headline: 'Range',
    label: 'reported',
    sources: [],
  });

  const timeline = await readStoryTimeline(pool, story.id, { userId: null, admin: false });
  assert.ok(timeline);
  assert.equal(timeline.entries.length, 1);
  const entry = timeline.entries[0];
  assert.equal(entry?.precision, 'day');
  assert.equal(entry?.occurredAt, '2026-11-10T00:00:00.000Z');
  assert.equal(entry?.occurredUntil, '2026-11-12T00:00:00.000Z');
});

test('citations and tags follow stored order', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Cites');
  const noUrl = await createStorySource(pool, TEST_WRITER, { storyId: story.id, outlet: 'Pool report' });
  const withUrl = await createStorySource(pool, TEST_WRITER, {
    storyId: story.id,
    outlet: 'Axios',
    url: 'https://example.com/axios',
  });
  const tagged = await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00Z',
    precision: 'time',
    headline: 'Tagged',
    label: 'reported',
    sources: [
      { sourceId: withUrl.id },
      { sourceId: noUrl.id },
      { url: 'https://example.com/wire', label: 'Wire' },
    ],
  });
  const count = await createStoryTag(pool, TEST_WRITER, { storyId: story.id, slug: 'count', name: 'Count' });
  const court = await createStoryTag(pool, TEST_WRITER, { storyId: story.id, slug: 'court', name: 'Court' });
  await addEntryTag(pool, { entryId: tagged.id, tagId: court.id });
  await addEntryTag(pool, { entryId: tagged.id, tagId: count.id });

  const timeline = await readStoryTimeline(pool, story.id, { userId: null, admin: false });
  assert.ok(timeline);
  const entry = timeline.entries[0];
  assert.deepEqual(entry?.citations, [
    { outlet: 'Axios', url: 'https://example.com/axios' },
    { outlet: 'Pool report', url: null },
    { outlet: 'Wire', url: 'https://example.com/wire' },
  ]);
  assert.deepEqual(entry?.tags, [
    { slug: 'count', name: 'Count' },
    { slug: 'court', name: 'Court' },
  ]);
});

test('story fields and categories come from the story', async (t) => {
  const pool = await scratch(t);
  const story = await createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title: 'Full',
    status: 'stalled',
    nowSummary: 'Holding steady',
    nowUpdatedAt: '2026-11-20T18:00:00.000Z',
    cadence: 'twice daily',
  });
  const courts = await createCategory(pool, { name: `Courts ${randomUUID()}`, sort: 1 });
  const politics = await createCategory(pool, { name: `Politics ${randomUUID()}`, sort: 2 });
  await addStoryCategory(pool, TEST_WRITER, { storyId: story.id, categoryId: courts.id });
  await addStoryCategory(pool, TEST_WRITER, { storyId: story.id, categoryId: politics.id });

  const timeline = await readStoryTimeline(pool, story.id, { userId: null, admin: false });
  assert.ok(timeline);
  assert.equal(timeline.role, 'hub');
  assert.equal(timeline.status, 'stalled');
  assert.equal(timeline.title, 'Full');
  assert.equal(timeline.nowSummary, 'Holding steady');
  assert.equal(timeline.nowUpdatedAt, '2026-11-20T18:00:00.000Z');
  assert.equal(timeline.cadence, 'twice daily');
  assert.deepEqual(timeline.categories, [
    { id: courts.id, name: courts.name },
    { id: politics.id, name: politics.name },
  ]);
});

test('unchangedNote and earlierSummary come from the story, or are null when unset', async (t) => {
  const pool = await scratch(t);
  const noted = await createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title: 'Noted',
    status: 'developing',
    unchangedNote: 'No new filings.',
    earlierSummary: 'count, certification fight',
  });
  const bare = await hub(pool, 'Unnoted');

  const withNotes = await readStoryTimeline(pool, noted.id, { userId: null, admin: false });
  assert.ok(withNotes);
  assert.equal(withNotes.unchangedNote, 'No new filings.');
  assert.equal(withNotes.earlierSummary, 'count, certification fight');

  const without = await readStoryTimeline(pool, bare.id, { userId: null, admin: false });
  assert.ok(without);
  assert.equal(without.unchangedNote, null);
  assert.equal(without.earlierSummary, null);
});

test('a branch has hub id and title; a hub has neither', async (t) => {
  const pool = await scratch(t);
  const parent = await hub(pool, 'Parent hub');
  const child = await branch(pool, parent, 'Child branch');

  const hubTimeline = await readStoryTimeline(pool, parent.id, { userId: null, admin: false });
  assert.ok(hubTimeline);
  assert.equal(hubTimeline.hubId, null);
  assert.equal(hubTimeline.hubTitle, null);

  const branchTimeline = await readStoryTimeline(pool, child.id, { userId: null, admin: false });
  assert.ok(branchTimeline);
  assert.equal(branchTimeline.hubId, parent.id);
  assert.equal(branchTimeline.hubTitle, 'Parent hub');
});

test('visibility: owner and admin see private; others and no-account do not', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const shared = await hub(pool, 'Shared');
  const personal = await hub(pool, 'Private', { ownerUserId: owner.id });

  assert.ok(await readStoryTimeline(pool, shared.id, { userId: null, admin: false }));
  assert.ok(await readStoryTimeline(pool, shared.id, { userId: other.id, admin: false }));

  assert.equal(await readStoryTimeline(pool, personal.id, { userId: null, admin: false }), null);
  assert.equal(await readStoryTimeline(pool, personal.id, { userId: other.id, admin: false }), null);
  assert.ok(await readStoryTimeline(pool, personal.id, { userId: owner.id, admin: false }));
  assert.ok(await readStoryTimeline(pool, personal.id, { userId: other.id, admin: true }));
});

test('no-account shared read: hasAccount false and no marker or follow fields queried', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Anonymous');
  await setFollowState(pool, (await user(pool, 'ghost')).id, { kind: 'story', storyId: story.id }, 'follow');

  const timeline = await readStoryTimeline(pool, story.id, { userId: null, admin: false });
  assert.ok(timeline);
  assert.equal(timeline.hasAccount, false);
  assert.equal(timeline.followState, null);
  assert.equal(timeline.readUpTo, null);
  assert.equal(timeline.lastOpenedAt, null);
});

test('account with follow, hide, or marker returns that state; hidden story still returned', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const shared = await hub(pool, 'Followed');
  const hidden = await hub(pool, 'Hidden story');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: shared.id }, 'follow');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hidden.id }, 'hide');
  const when = '2026-11-20T15:00:00.000Z';
  await markRead(pool, reader.id, { kind: 'story', storyId: shared.id }, when);
  await markOpened(pool, reader.id, { kind: 'story', storyId: shared.id }, '2026-11-20T16:00:00.000Z');

  const followed = await readStoryTimeline(pool, shared.id, { userId: reader.id, admin: false });
  assert.ok(followed);
  assert.equal(followed.hasAccount, true);
  assert.equal(followed.followState, 'follow');
  assert.equal(followed.readUpTo, when);
  assert.equal(followed.lastOpenedAt, '2026-11-20T16:00:00.000Z');

  const hideView = await readStoryTimeline(pool, hidden.id, { userId: reader.id, admin: false });
  assert.ok(hideView);
  assert.equal(hideView.followState, 'hide');
});

test('timeline read does not insert marker or follow rows', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Read only');
  const followsBefore = await followCount(pool);
  const markersBefore = await markerCount(pool);

  await readStoryTimeline(pool, story.id, { userId: reader.id, admin: false });

  assert.equal(await followCount(pool), followsBefore);
  assert.equal(await markerCount(pool), markersBefore);
});

test('missing id returns null', async (t) => {
  const pool = await scratch(t);
  assert.equal(await readStoryTimeline(pool, randomUUID(), { userId: null, admin: false }), null);
});
function countingPool(pool: Pool): { db: Pool; queries: () => number } {
  let n = 0;
  const db = new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop === 'query') {
        return (...args: unknown[]) => {
          n += 1;
          return (target.query as (...a: unknown[]) => unknown)(...args);
        };
      }
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
  return { db, queries: () => n };
}

test('timeline entries load in a fixed number of queries, whatever the entry count', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Batch');
  const tag = await createStoryTag(pool, TEST_WRITER, { storyId: story.id, slug: 'batch', name: 'Batch' });
  for (let i = 0; i < 6; i += 1) {
    const made = await createStoryEntry(pool, TEST_WRITER, {
      storyId: story.id,
      occurredAt: `2026-11-1${i}T12:00:00.000Z`,
      precision: 'time',
      headline: `Entry ${i}`,
      label: 'reported',
      sources: [{ url: `https://example.com/${i}`, label: `Outlet ${i}` }],
    });
    await addEntryTag(pool, { entryId: made.id, tagId: tag.id });
  }

  const counted = countingPool(pool);
  const timeline = await readStoryTimeline(counted.db, story.id, { userId: null, admin: false });
  assert.ok(timeline);
  assert.equal(timeline.entries.length, 6);
  assert.deepEqual(timeline.entries[0]?.citations, [{ outlet: 'Outlet 5', url: 'https://example.com/5' }]);
  assert.deepEqual(timeline.entries[5]?.tags, [{ slug: 'batch', name: 'Batch' }]);
  // story, categories, entries, sources, tags: no query per entry.
  assert.ok(counted.queries() <= 6, `expected a fixed query count, got ${counted.queries()}`);
});

test('readNewestEntryTime returns the newest occurred_at in one query, or null', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Newest');
  const bare = await hub(pool, 'Bare');
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-19T10:00:00.000Z',
    precision: 'time',
    headline: 'Older',
    label: 'reported',
    sources: [],
  });
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Latest',
    label: 'reported',
    sources: [],
  });

  const counted = countingPool(pool);
  assert.equal(await readNewestEntryTime(counted.db, story.id), '2026-11-20T12:00:00.000Z');
  assert.equal(counted.queries(), 1);
  assert.equal(await readNewestEntryTime(pool, bare.id), null);
});
