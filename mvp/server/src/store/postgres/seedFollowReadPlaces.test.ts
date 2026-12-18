import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createStory, createStoryEntry, ensureDashboardSchema } from './dashboardStore.js';
import { setFollowState } from './followStore.js';
import { markOpened, markRead, readMarker, seedFollowReadPlaces } from './readMarkerStore.js';
import { createUser } from './userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_WRITER } from '../../testing/dashboardTestDb.js';

/**
 * NEWS-468: a one-off backfill. Follows made before NEWS-449 have no read place,
 * so every entry counts as new. This gives each such follow the same latest-3
 * start a new follow gets, and never moves a read place that exists.
 */

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  return pool;
}

async function reader(pool: Pool, name: string): Promise<string> {
  const user = await createUser(pool, {
    email: `${name}-${randomUUID()}@example.com`,
    displayName: name,
    passwordHash: 'unused',
  });
  return user.id;
}

/** A story with one entry a day, 2026-11-01 onward. */
async function storyWith(pool: Pool, title: string, entries: number): Promise<string> {
  const story = await createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title,
    status: 'developing',
    ownerUserId: null,
    nowSummary: null,
  });
  for (let day = 1; day <= entries; day += 1) {
    await createStoryEntry(pool, TEST_WRITER, {
      storyId: story.id,
      occurredAt: `2026-11-${String(day).padStart(2, '0')}T10:00:00Z`,
      precision: 'time',
      headline: `Entry ${day}`,
      label: 'reported',
      sources: [],
    });
  }
  return story.id;
}

const NOW = new Date('2026-12-18T12:00:00Z');

async function placeOf(pool: Pool, userId: string, storyId: string): Promise<string | null> {
  return (await readMarker(pool, userId, { kind: 'story', storyId }))?.readUpTo ?? null;
}

test('a follow with no read place gets the latest-3 start; places, hides and unfollowed stories are left alone', async (t) => {
  const pool = await scratch(t);
  const a = await reader(pool, 'a');
  const busy = await storyWith(pool, 'Busy', 5);
  const two = await storyWith(pool, 'Two', 2);
  const empty = await storyWith(pool, 'Empty', 0);
  const marked = await storyWith(pool, 'Marked', 5);
  const opened = await storyWith(pool, 'Opened', 5);
  const hidden = await storyWith(pool, 'Hidden', 5);
  const unfollowed = await storyWith(pool, 'Unfollowed', 5);
  for (const id of [busy, two, empty, marked, opened]) {
    await setFollowState(pool, a, { kind: 'story', storyId: id }, 'follow');
  }
  await setFollowState(pool, a, { kind: 'story', storyId: hidden }, 'hide');
  await setFollowState(pool, a, { kind: 'topic', topicId: 'some-topic' }, 'follow');
  await markRead(pool, a, { kind: 'story', storyId: marked }, '2026-11-04T10:00:00Z');
  await markOpened(pool, a, { kind: 'story', storyId: opened }, '2026-11-09T10:00:00Z');

  const result = await seedFollowReadPlaces(pool, { now: NOW });

  assert.deepEqual(result, { checked: 4, seeded: 3 });
  assert.equal(await placeOf(pool, a, busy), '2026-11-02T10:00:00.000Z');
  assert.equal(await placeOf(pool, a, two), '2026-11-01T09:59:59.999Z');
  assert.equal(await placeOf(pool, a, empty), null);
  assert.equal(await placeOf(pool, a, marked), '2026-11-04T10:00:00.000Z');
  assert.equal(await placeOf(pool, a, opened), '2026-11-02T10:00:00.000Z');
  assert.equal(await placeOf(pool, a, hidden), null);
  assert.equal(await placeOf(pool, a, unfollowed), null);
});

test('running it twice changes nothing the second time', async (t) => {
  const pool = await scratch(t);
  const a = await reader(pool, 'a');
  const busy = await storyWith(pool, 'Busy', 5);
  await setFollowState(pool, a, { kind: 'story', storyId: busy }, 'follow');

  assert.deepEqual(await seedFollowReadPlaces(pool, { now: NOW }), { checked: 1, seeded: 1 });
  assert.deepEqual(await seedFollowReadPlaces(pool, { now: NOW }), { checked: 0, seeded: 0 });
  assert.equal(await placeOf(pool, a, busy), '2026-11-02T10:00:00.000Z');
});

test('userId limits it to that one account', async (t) => {
  const pool = await scratch(t);
  const a = await reader(pool, 'a');
  const b = await reader(pool, 'b');
  const busy = await storyWith(pool, 'Busy', 5);
  await setFollowState(pool, a, { kind: 'story', storyId: busy }, 'follow');
  await setFollowState(pool, b, { kind: 'story', storyId: busy }, 'follow');

  assert.deepEqual(await seedFollowReadPlaces(pool, { userId: a, now: NOW }), { checked: 1, seeded: 1 });
  assert.equal(await placeOf(pool, a, busy), '2026-11-02T10:00:00.000Z');
  assert.equal(await placeOf(pool, b, busy), null);
});
