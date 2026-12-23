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
import { softRemove } from './softRemove.js';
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
  assert.ok(timeline && timeline.removed !== true);
  assert.deepEqual(
    timeline.entries.map((entry) => {
      assert.ok(entry.removed !== true);
      return entry.headline;
    }),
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
  assert.ok(timeline && timeline.removed !== true);
  assert.equal(timeline.entries.length, 1);
  const entry = timeline.entries[0];
  assert.ok(entry && entry.removed !== true);
  assert.equal(entry.precision, 'day');
  assert.equal(entry.occurredAt, '2026-11-10T00:00:00.000Z');
  assert.equal(entry.occurredUntil, '2026-11-12T00:00:00.000Z');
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
  assert.ok(timeline && timeline.removed !== true);
  const entry = timeline.entries[0];
  assert.ok(entry && entry.removed !== true);
  assert.deepEqual(entry.citations, [
    { outlet: 'Axios', url: 'https://example.com/axios' },
    { outlet: 'Pool report', url: null },
    { outlet: 'Wire', url: 'https://example.com/wire' },
  ]);
  assert.deepEqual(entry.tags, [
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
  assert.ok(timeline && timeline.removed !== true);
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
  assert.ok(withNotes && withNotes.removed !== true);
  assert.equal(withNotes.unchangedNote, 'No new filings.');
  assert.equal(withNotes.earlierSummary, 'count, certification fight');

  const without = await readStoryTimeline(pool, bare.id, { userId: null, admin: false });
  assert.ok(without && without.removed !== true);
  assert.equal(without.unchangedNote, null);
  assert.equal(without.earlierSummary, null);
});

test('a branch has hub id and title; a hub has neither', async (t) => {
  const pool = await scratch(t);
  const parent = await hub(pool, 'Parent hub');
  const child = await branch(pool, parent, 'Child branch');

  const hubTimeline = await readStoryTimeline(pool, parent.id, { userId: null, admin: false });
  assert.ok(hubTimeline && hubTimeline.removed !== true);
  assert.equal(hubTimeline.hubId, null);
  assert.equal(hubTimeline.hubTitle, null);

  const branchTimeline = await readStoryTimeline(pool, child.id, { userId: null, admin: false });
  assert.ok(branchTimeline && branchTimeline.removed !== true);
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
  assert.ok(timeline && timeline.removed !== true);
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
  assert.ok(followed && followed.removed !== true);
  assert.equal(followed.hasAccount, true);
  assert.equal(followed.followState, 'follow');
  assert.equal(followed.readUpTo, when);
  assert.equal(followed.lastOpenedAt, '2026-11-20T16:00:00.000Z');

  const hideView = await readStoryTimeline(pool, hidden.id, { userId: reader.id, admin: false });
  assert.ok(hideView && hideView.removed !== true);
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
  assert.ok(timeline && timeline.removed !== true);
  assert.equal(timeline.entries.length, 6);
  const newest = timeline.entries[0];
  const oldest = timeline.entries[5];
  assert.ok(newest && newest.removed !== true);
  assert.ok(oldest && oldest.removed !== true);
  assert.deepEqual(newest.citations, [{ outlet: 'Outlet 5', url: 'https://example.com/5' }]);
  assert.deepEqual(oldest.tags, [{ slug: 'batch', name: 'Batch' }]);
  // story, its removal, categories, entries, sources, tags: no query per entry.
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

  // Only entries at or before now count, as on the timeline (NEWS-498).
  assert.equal(
    await readNewestEntryTime(pool, story.id, new Date('2026-11-20T12:00:00.000Z')),
    '2026-11-20T12:00:00.000Z',
  );
  assert.equal(
    await readNewestEntryTime(pool, story.id, new Date('2026-11-20T11:59:59.999Z')),
    '2026-11-19T10:00:00.000Z',
  );
  assert.equal(await readNewestEntryTime(pool, story.id, new Date('2026-11-19T09:59:59.999Z')), null);
});

// 2026-12-02 22:30 in New York. UTC is already the next calendar day.
const REMOVED_AT = new Date('2026-12-03T03:30:00.000Z');

test('a reader timeline of a removed story is the removal stub', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Secret title');
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Secret headline',
    label: 'reported',
    sources: [],
  });
  await softRemove(pool, TEST_WRITER, 'story', story.id, 'wrong story', REMOVED_AT);

  for (const viewer of [
    { userId: null, admin: false },
    { userId: reader.id, admin: false },
  ]) {
    const timeline = await readStoryTimeline(pool, story.id, viewer);
    assert.deepEqual(timeline, { removed: true, text: 'Removed on 2026-12-02: wrong story' });
    const text = JSON.stringify(timeline);
    assert.equal(text.includes('Secret title'), false);
    assert.equal(text.includes('Secret headline'), false);
    assert.equal(text.includes('entries'), false);
  }
});

test('an admin timeline of a removed story keeps the title and entries and adds removed', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Secret title');
  const made = await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Secret headline',
    label: 'reported',
    sources: [],
  });
  await softRemove(pool, TEST_WRITER, 'story', story.id, 'wrong story', REMOVED_AT);

  const timeline = await readStoryTimeline(pool, story.id, { userId: null, admin: true });
  assert.ok(timeline && timeline.removed !== true);
  assert.equal(timeline.title, 'Secret title');
  assert.equal(timeline.entries.length, 1);
  const entry = timeline.entries[0];
  assert.ok(entry && entry.removed !== true);
  assert.equal(entry.headline, 'Secret headline');
  assert.equal(entry.id, made.id);
  assert.deepEqual(timeline.removed, {
    at: '2026-12-03T03:30:00.000Z',
    reason: 'wrong story',
    text: 'Removed on 2026-12-02: wrong story',
  });
});

test('a reader timeline of a live story replaces a removed entry with a stub', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Still here');
  const kept = await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-21T12:00:00.000Z',
    precision: 'time',
    headline: 'Kept headline',
    label: 'reported',
    sources: [],
  });
  const gone = await createStoryEntry(pool, TEST_WRITER, {
    id: 'entry-gone',
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Gone headline',
    body: 'Gone body',
    changes: ['a change'],
    label: 'reported',
    sources: [{ url: 'https://example.com/gone', label: 'Gone outlet' }],
  });
  await softRemove(pool, TEST_WRITER, 'entry', gone.id, 'wrong update', REMOVED_AT);

  const timeline = await readStoryTimeline(pool, story.id, { userId: null, admin: false });
  assert.ok(timeline && timeline.removed !== true);
  assert.equal(timeline.title, 'Still here');
  assert.equal(Object.hasOwn(timeline, 'removed'), false);
  assert.equal(timeline.entries.length, 2);
  const keptSlot = timeline.entries[0];
  assert.ok(keptSlot && keptSlot.removed !== true);
  assert.equal(keptSlot.id, kept.id);
  assert.equal(keptSlot.headline, 'Kept headline');
  assert.deepEqual(timeline.entries[1], {
    id: 'entry-gone',
    removed: true,
    text: 'Removed on 2026-12-02: wrong update',
  });
  const text = JSON.stringify(timeline);
  assert.equal(text.includes('Gone headline'), false);
  assert.equal(text.includes('Gone body'), false);
  assert.equal(text.includes('Gone outlet'), false);
});

test('an admin timeline keeps a removed entry and adds removed', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Still here');
  const kept = await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-21T12:00:00.000Z',
    precision: 'time',
    headline: 'Kept headline',
    label: 'reported',
    sources: [],
  });
  await createStoryEntry(pool, TEST_WRITER, {
    id: 'entry-gone',
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Gone headline',
    body: 'Gone body',
    label: 'reported',
    sources: [{ url: 'https://example.com/gone', label: 'Gone outlet' }],
  });
  await softRemove(pool, TEST_WRITER, 'entry', 'entry-gone', 'wrong update', REMOVED_AT);

  const timeline = await readStoryTimeline(pool, story.id, { userId: null, admin: true });
  assert.ok(timeline && timeline.removed !== true);
  assert.equal(timeline.title, 'Still here');
  const keptSlot = timeline.entries[0];
  assert.ok(keptSlot && keptSlot.removed !== true);
  assert.equal(keptSlot.id, kept.id);
  assert.equal(keptSlot.headline, 'Kept headline');
  assert.equal(Object.hasOwn(keptSlot, 'removed'), false);
  const goneSlot = timeline.entries[1];
  assert.ok(goneSlot && goneSlot.removed !== true);
  assert.equal(goneSlot.headline, 'Gone headline');
  assert.equal(goneSlot.body, 'Gone body');
  assert.deepEqual(goneSlot.citations, [{ outlet: 'Gone outlet', url: 'https://example.com/gone' }]);
  assert.deepEqual(goneSlot.removed, {
    at: '2026-12-03T03:30:00.000Z',
    reason: 'wrong update',
    text: 'Removed on 2026-12-02: wrong update',
  });
});

test('correctedBy on the original entry is the id of the unremoved correction', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Corrected');
  const original = await createStoryEntry(pool, TEST_WRITER, {
    id: 'entry-original',
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Original headline',
    label: 'reported',
    sources: [],
  });
  const correction = await createStoryEntry(pool, TEST_WRITER, {
    id: 'entry-correction',
    storyId: story.id,
    occurredAt: '2026-11-21T12:00:00.000Z',
    precision: 'time',
    headline: 'Corrected headline',
    label: 'reported',
    corrects: original.id,
    sources: [],
  });

  const timeline = await readStoryTimeline(pool, story.id, { userId: null, admin: false });
  assert.ok(timeline && timeline.removed !== true);
  const correctionSlot = timeline.entries[0];
  const originalSlot = timeline.entries[1];
  assert.ok(correctionSlot && correctionSlot.removed !== true);
  assert.ok(originalSlot && originalSlot.removed !== true);
  assert.equal(originalSlot.correctedBy, correction.id);
  assert.equal(originalSlot.corrects, null);
  assert.equal(correctionSlot.corrects, original.id);
  assert.equal(correctionSlot.correctedBy, null);

  await softRemove(pool, TEST_WRITER, 'entry', correction.id, 'bad correction', REMOVED_AT);
  const after = await readStoryTimeline(pool, story.id, { userId: null, admin: false });
  assert.ok(after && after.removed !== true);
  assert.deepEqual(after.entries[0], {
    id: correction.id,
    removed: true,
    text: 'Removed on 2026-12-02: bad correction',
  });
  const still = after.entries[1];
  assert.ok(still && still.removed !== true);
  assert.equal(still.correctedBy, null);
  assert.equal(still.corrects, null);
});

test('a branch timeline gives a reader a removed hub\'s title with no link or removal text (NEWS-337)', async (t) => {
  const pool = await scratch(t);
  const parent = await hub(pool, 'Parent hub');
  const child = await branch(pool, parent, 'Child branch');
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: child.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Branch update',
    label: 'reported',
    sources: [],
  });
  await softRemove(pool, TEST_WRITER, 'story', parent.id, 'wrong story', REMOVED_AT);

  const readerView = await readStoryTimeline(pool, child.id, { userId: null, admin: false });
  assert.ok(readerView && readerView.removed !== true);
  assert.equal(readerView.hubId, parent.id);
  assert.equal(readerView.hubTitle, 'Parent hub');
  assert.equal(readerView.hubLink, false);
  assert.equal(Object.hasOwn(readerView, 'hubRemoved'), false);
  assert.equal(JSON.stringify(readerView).includes('wrong story'), false);
  assert.equal(JSON.stringify(readerView).includes('2026-12-02'), false);
  const readerEntry = readerView.entries[0];
  assert.ok(readerEntry && readerEntry.removed !== true);
  assert.equal(readerEntry.headline, 'Branch update');

  const adminView = await readStoryTimeline(pool, child.id, { userId: null, admin: true });
  assert.ok(adminView && adminView.removed !== true);
  assert.equal(adminView.hubId, parent.id);
  assert.equal(adminView.hubTitle, 'Parent hub');
  assert.deepEqual(adminView.hubRemoved, { text: 'Removed on 2026-12-02: wrong story' });
  assert.equal(Object.hasOwn(adminView, 'hubLink'), false);
  const adminEntry = adminView.entries[0];
  assert.ok(adminEntry && adminEntry.removed !== true);
  assert.equal(adminEntry.headline, 'Branch update');

  const liveParent = await hub(pool, 'Live hub');
  const liveChild = await branch(pool, liveParent, 'Live child');
  const live = await readStoryTimeline(pool, liveChild.id, { userId: null, admin: false });
  assert.ok(live && live.removed !== true);
  assert.equal(live.hubId, liveParent.id);
  assert.equal(live.hubTitle, 'Live hub');
  assert.equal(Object.hasOwn(live, 'hubRemoved'), false);
  assert.equal(Object.hasOwn(live, 'hubLink'), false);
});

test('an entry dated after now stays out of the timeline until its time comes (NEWS-344)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Ahead');
  const owner = await user(pool, 'owner');
  const entry = (occurredAt: string, headline: string) =>
    createStoryEntry(pool, TEST_WRITER, {
      storyId: story.id,
      occurredAt,
      precision: 'time',
      headline,
      label: 'reported',
      sources: [],
    });
  await entry('2026-12-08T12:00:00.000Z', 'Past');
  await entry('2026-12-08T12:01:30.000Z', 'Ahead');
  const headlines = async (viewer: { userId: string | null; admin: boolean }, now: string) => {
    const timeline = await readStoryTimeline(pool, story.id, viewer, { now: new Date(now) });
    assert.ok(timeline && timeline.removed !== true);
    return timeline.entries.map((item) => (item.removed === true ? 'removed' : item.headline));
  };
  for (const viewer of [{ userId: null, admin: false }, { userId: owner.id, admin: false }, { userId: null, admin: true }]) {
    assert.deepEqual(await headlines(viewer, '2026-12-08T12:01:00.000Z'), ['Past']);
    // At its time it is in.
    assert.deepEqual(await headlines(viewer, '2026-12-08T12:01:30.000Z'), ['Ahead', 'Past']);
  }
});

/** Every query the read sends, with its text and values (NEWS-409). */
function recordingPool(pool: Pool): { db: Pool; calls: { text: string; values: unknown[] }[] } {
  const calls: { text: string; values: unknown[] }[] = [];
  const db = new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop === 'query') {
        return (...args: unknown[]) => {
          const [text, values] = args as [string | { text: string }, unknown[] | undefined];
          calls.push({ text: typeof text === 'string' ? text : text.text, values: values ?? [] });
          return (target.query as (...a: unknown[]) => unknown)(...args);
        };
      }
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
  return { db, calls };
}

/** The recorded queries that read this story's own row (one value, the story id). */
function storyReads(calls: { text: string; values: unknown[] }[], id: string): { text: string; values: unknown[] }[] {
  return calls.filter((call) => /\bFROM stories\b/.test(call.text) && call.values.length === 1 && call.values[0] === id);
}

test('the timeline reads a closed story and its close date in one story query (NEWS-409)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Closing');
  await pool.query(
    `UPDATE stories SET status = 'closed', now_summary = 'Over.', next_check_at = NULL WHERE id = $1`,
    [story.id],
  );
  const stored = await pool.query<{ closed_at: Date }>('SELECT closed_at FROM stories WHERE id = $1', [story.id]);

  const recorded = recordingPool(pool);
  const timeline = await readStoryTimeline(recorded.db, story.id, { userId: null, admin: false });
  assert.ok(timeline && timeline.removed !== true);
  assert.equal(timeline.status, 'closed');
  assert.equal(timeline.closedAt, stored.rows[0]?.closed_at.toISOString());
  const reads = storyReads(recorded.calls, story.id);
  assert.equal(reads.length, 1, reads.map((call) => call.text).join('\n---\n'));
});

test('an open story still has no closedAt, read in the same single story query (NEWS-409)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Open');
  const recorded = recordingPool(pool);
  const timeline = await readStoryTimeline(recorded.db, story.id, { userId: null, admin: false });
  assert.ok(timeline && timeline.removed !== true);
  assert.equal('closedAt' in timeline, false);
  assert.equal(storyReads(recorded.calls, story.id).length, 1);
});

test('a closed, removed story: the admin gets both its removal and close date, a reader the stub, each from one story query (NEWS-409)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Closed then removed');
  await pool.query(
    `UPDATE stories SET status = 'closed', now_summary = 'Over.', next_check_at = NULL WHERE id = $1`,
    [story.id],
  );
  await softRemove(pool, TEST_WRITER, 'story', story.id, 'wrong story', REMOVED_AT);

  const admin = recordingPool(pool);
  const full = await readStoryTimeline(admin.db, story.id, { userId: null, admin: true });
  assert.ok(full && full.removed !== true);
  assert.equal(full.removed?.reason, 'wrong story');
  assert.match(full.closedAt ?? '', /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(storyReads(admin.calls, story.id).length, 1);

  const reader = recordingPool(pool);
  const stub = await readStoryTimeline(reader.db, story.id, { userId: null, admin: false });
  assert.deepEqual(stub, { removed: true, text: 'Removed on 2026-12-02: wrong story' });
  assert.equal(storyReads(reader.calls, story.id).length, 1);
});
