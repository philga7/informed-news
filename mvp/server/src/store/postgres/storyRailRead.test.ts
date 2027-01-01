import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import {
  createBreakingItem,
  createCfpRoundupItem,
  createStory,
  createStoryEntry,
  ensureDashboardSchema,
  type StoryInput,
  type StoryRecord,
} from './dashboardStore.js';
import { recordFeedReport } from './feedReports.js';
import { setFollowState } from './followStore.js';
import { putEntry, type EntryPost } from './ingestStore.js';
import { ALSO_IN_STORIES_PER_TAG } from './storyAssociationsRead.js';
import {
  createStoryDate,
  createStoryLink,
  createStoryPanel,
  createStorySource,
  createStoryTag,
} from './storyDetailStore.js';
import { createUser, type UserRecord } from './userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_ID, TEST_WRITER } from '../../testing/dashboardTestDb.js';
import { softRemove } from './softRemove.js';
import { readStoryRail, todayInNewYork } from './storyRailRead.js';
import type { Writer } from './writer.js';

const ANON = { userId: null, admin: false } as const;
// 2026-12-02 22:30 in New York, 2026-12-03 03:30 UTC.
const NOW = new Date('2026-12-03T03:30:00.000Z');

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

function hub(
  pool: Pool,
  title: string,
  extras: Partial<StoryInput> & { id?: string } = {},
): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title,
    status: 'developing',
    ...extras,
  });
}

async function count(pool: Pool, table: 'read_markers' | 'user_follows'): Promise<number> {
  const result = await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM ${table}`);
  return Number(result.rows[0]?.n ?? 0);
}

function rail(pool: Pool, storyId: string, viewer: { userId: string | null; admin: boolean } = ANON) {
  return readStoryRail(pool, storyId, viewer, { now: NOW });
}

test('todayInNewYork follows the New York calendar day, whatever the process timezone', () => {
  assert.equal(todayInNewYork(new Date('2026-12-03T03:30:00.000Z')), '2026-12-02');
  assert.equal(todayInNewYork(new Date('2026-12-03T05:00:00.000Z')), '2026-12-03');
  assert.equal(todayInNewYork(new Date('2026-07-04T03:59:00.000Z')), '2026-07-03');
  assert.equal(todayInNewYork(new Date('2026-07-04T04:00:00.000Z')), '2026-07-04');
});

test('an empty story returns empty rail parts and a null sources note', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Empty');
  assert.deepEqual(await rail(pool, story.id), {
    branches: [],
    breaking: [],
    cfp: [],
    alsoIn: [],
    seats: [],
    modules: [],
    check: { lastCheckedAt: null, nextCheckAt: null, recorded: null, line: null, labels: [] },
    dates: [],
    artifacts: [],
    sources: { groups: [], note: null },
    related: [],
  });
});

test('dates: upcoming from the New York day, ranges kept until they end', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Dates');
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2026-12-01', label: 'Yesterday' });
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2026-12-02', label: 'Today' });
  await createStoryDate(pool, TEST_WRITER, {
    storyId: story.id,
    startsOn: '2026-11-01',
    endsOn: '2026-12-02',
    label: 'Open range',
  });
  await createStoryDate(pool, TEST_WRITER, {
    storyId: story.id,
    startsOn: '2026-11-20',
    endsOn: '2026-12-01',
    label: 'Ended range',
  });

  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.dates, [
    { startsOn: '2026-11-01', endsOn: '2026-12-02', label: 'Open range' },
    { startsOn: '2026-12-02', endsOn: null, label: 'Today' },
  ]);
});

test('dates: the five soonest, ordered by starts_on then id', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Many dates');
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2026-12-20', label: 'Sixth' });
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2026-12-15', label: 'Fifth' });
  await createStoryDate(pool, TEST_WRITER, { id: 'date-b', storyId: story.id, startsOn: '2026-12-05', label: 'Tie high' });
  await createStoryDate(pool, TEST_WRITER, { id: 'date-a', storyId: story.id, startsOn: '2026-12-05', label: 'Tie low' });
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2026-12-04', label: 'First' });
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2026-12-10', label: 'Fourth' });

  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(
    result.dates.map((row) => row.label),
    ['First', 'Tie low', 'Tie high', 'Fourth', 'Fifth'],
  );
});

test('dates: another story is not mixed in', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Mine');
  const other = await hub(pool, 'Theirs');
  await createStoryDate(pool, TEST_WRITER, { storyId: other.id, startsOn: '2026-12-10', label: 'Theirs' });
  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.dates, []);
});

test('seats: two panels in sort then id order; other kinds and malformed seats are skipped', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Seats');
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'panel-b',
    storyId: story.id,
    kind: 'seats',
    title: 'Second tie',
    sort: 2,
    payload: { segments: [{ name: 'Yes', value: 5 }] },
  });
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'panel-a',
    storyId: story.id,
    kind: 'seats',
    title: 'First tie',
    sort: 2,
    payload: {
      segments: [
        { name: 'Left', value: 40 },
        { name: 'Right', value: 35.5 },
      ],
      threshold: 61,
      total: 120,
      note: 'Needs 61',
    },
  });
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'panel-z',
    storyId: story.id,
    kind: 'seats',
    title: 'Earliest sort',
    sort: 1,
    payload: { segments: [{ name: 'All', value: 120 }] },
  });
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'panel-note',
    storyId: story.id,
    kind: 'note',
    title: 'A note',
    sort: 0,
    payload: { text: 'not seats' },
  });
  const malformed: [string, unknown][] = [
    ['bad-no-segments', { threshold: 3 }],
    ['bad-segments-type', { segments: 'many' }],
    ['bad-segment-name', { segments: [{ name: 7, value: 1 }] }],
    ['bad-segment-value', { segments: [{ name: 'A', value: 'lots' }] }],
    ['bad-threshold', { segments: [{ name: 'A', value: 1 }], threshold: 'x' }],
    ['bad-total', { segments: [{ name: 'A', value: 1 }], total: 'x' }],
  ];
  for (const [id, payload] of malformed) {
    await pool.query(
      `INSERT INTO story_panels (id, story_id, kind, title, payload, sort, written_by_agent_id)
       VALUES ($1, $2, 'seats', $3, $4::jsonb, 0, $5)`,
      [id, story.id, id, JSON.stringify(payload), TEST_AGENT_ID],
    );
  }

  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.seats, [
    { title: 'Earliest sort', segments: [{ name: 'All', value: 120 }], threshold: null, total: null, note: null },
    {
      title: 'First tie',
      segments: [
        { name: 'Left', value: 40 },
        { name: 'Right', value: 35.5 },
      ],
      threshold: 61,
      total: 120,
      note: 'Needs 61',
    },
    { title: 'Second tie', segments: [{ name: 'Yes', value: 5 }], threshold: null, total: null, note: null },
  ]);
});

test('seats: parties ride inside their segment; a malformed party list is dropped, not the panel (NEWS-443)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Parties');
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'panel-parties',
    storyId: story.id,
    kind: 'seats',
    title: 'With parties',
    sort: 1,
    payload: {
      segments: [
        {
          name: 'Coalition',
          value: 58,
          parties: [
            { name: 'Party A', value: 40 },
            { name: 'Party B', value: 18 },
          ],
        },
        { name: 'Opposition', value: 52 },
      ],
      total: 120,
    },
  });
  await pool.query(
    `INSERT INTO story_panels (id, story_id, kind, title, payload, sort, written_by_agent_id)
     VALUES ('panel-bad-parties', $1, 'seats', 'Bad parties', $2::jsonb, 2, $3)`,
    [
      story.id,
      JSON.stringify({ segments: [{ name: 'Coalition', value: 58, parties: [{ name: 'A', value: 'many' }] }] }),
      TEST_AGENT_ID,
    ],
  );

  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.seats, [
    {
      title: 'With parties',
      segments: [
        {
          name: 'Coalition',
          value: 58,
          parties: [
            { name: 'Party A', value: 40 },
            { name: 'Party B', value: 18 },
          ],
        },
        { name: 'Opposition', value: 52 },
      ],
      threshold: null,
      total: 120,
      note: null,
    },
    {
      title: 'Bad parties',
      segments: [{ name: 'Coalition', value: 58 }],
      threshold: null,
      total: null,
      note: null,
    },
  ]);
});

test('sources: cited outlets grouped and counted; uncited sources are absent', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Sources', { sourcesNote: 'Counts are citations, not articles.' });
  const other = await hub(pool, 'Elsewhere');

  const source = (id: string, outlet: string, groupLabel: string | null, storyId = story.id) =>
    createStorySource(pool, TEST_WRITER, { id, storyId, outlet, groupLabel, note: 'per-source note' });
  await source('src-01', 'Ynet', 'Israeli outlets');
  await source('src-02', 'Al Arabiya', 'Gulf');
  await source('src-03', 'Haaretz', 'Israeli outlets');
  await source('src-04', 'Uncited Outlet', 'Gulf');
  await source('src-05', 'Reuters', null);
  await source('src-06', 'Blank Wire', 'x');
  await pool.query("UPDATE story_sources SET group_label = '   ' WHERE id = 'src-06'");
  await source('other-src', 'Stray Source', 'Elsewhere group', other.id);

  const entry = (
    occurredAt: string,
    headline: string,
    sources: { sourceId?: string; url?: string; label?: string }[],
  ) =>
    createStoryEntry(pool, TEST_WRITER, {
      storyId: story.id,
      occurredAt,
      precision: 'time',
      headline,
      label: 'reported',
      sources,
    });
  await entry('2026-11-03T12:00:00.000Z', 'Newest', [
    { sourceId: 'src-03' },
    { sourceId: 'src-01', url: 'https://ynet.example/new' },
    { url: 'https://wire.example/new', label: 'Wire' },
  ]);
  await entry('2026-11-02T12:00:00.000Z', 'Middle', [
    { sourceId: 'src-01' },
    { sourceId: 'src-02', url: 'https://arabiya.example/x' },
    { sourceId: 'src-05' },
    { url: 'https://wire.example/old', label: 'Wire' },
  ]);
  const oldest = await entry('2026-11-01T12:00:00.000Z', 'Oldest', [
    { sourceId: 'src-01', url: 'https://ynet.example/old' },
    { sourceId: 'src-03', url: 'https://haaretz.example/old' },
    { sourceId: 'src-06' },
  ]);
  await pool.query(
    `INSERT INTO story_entry_sources (id, entry_id, url, label, source_id, position)
     VALUES ($1, $2, 'https://stray.example', 'Stray', 'other-src', 9)`,
    [randomUUID(), oldest.id],
  );

  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.sources, {
    note: 'Counts are citations, not articles.',
    groups: [
      {
        label: 'Israeli outlets',
        outlets: [
          { name: 'Ynet', count: 3, url: 'https://ynet.example/new' },
          { name: 'Haaretz', count: 2, url: 'https://haaretz.example/old' },
        ],
      },
      { label: 'Gulf', outlets: [{ name: 'Al Arabiya', count: 1, url: 'https://arabiya.example/x' }] },
      {
        label: null,
        outlets: [
          { name: 'Reuters', count: 1, url: null },
          { name: 'Blank Wire', count: 1, url: null },
          { name: 'Wire', count: 2, url: 'https://wire.example/new' },
          { name: 'Stray', count: 1, url: 'https://stray.example' },
        ],
      },
    ],
  });
  const json = JSON.stringify(result);
  assert.equal(json.includes('Uncited Outlet'), false);
  assert.equal(json.includes('per-source note'), false);
  assert.equal(json.includes('Elsewhere group'), false);
});

test('sources: a non-http citation url is not linked', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Schemes');
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-03T12:00:00.000Z',
    precision: 'time',
    headline: 'Schemes',
    label: 'reported',
    sources: [
      { url: 'javascript:alert(1)', label: 'Mixed' },
      { url: 'https://good.example/a', label: 'Mixed' },
      { url: 'javascript:alert(2)', label: 'Only bad' },
    ],
  });
  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.sources.groups, [
    {
      label: null,
      outlets: [
        { name: 'Mixed', count: 2, url: 'https://good.example/a' },
        { name: 'Only bad', count: 1, url: null },
      ],
    },
  ]);
});

test('sources: a story with no citations has no groups', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Uncited only');
  await createStorySource(pool, TEST_WRITER, { storyId: story.id, outlet: 'Nobody', groupLabel: 'Quiet' });
  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.sources, { groups: [], note: null });
});

test('related: outgoing links only, ordered by target id', async (t) => {
  const pool = await scratch(t);
  const from = await hub(pool, 'From');
  const high = await hub(pool, 'High', { id: 'story-b' });
  const low = await hub(pool, 'Low', { id: 'story-a' });
  const incoming = await hub(pool, 'Points at me');
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: from.id, toStoryId: high.id, note: 'because high' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: from.id, toStoryId: low.id, note: 'because low' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: incoming.id, toStoryId: from.id, note: 'incoming' });

  const result = await rail(pool, from.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.related, [
    { id: 'story-a', title: 'Low', note: 'because low' },
    { id: 'story-b', title: 'High', note: 'because high' },
  ]);
});

test('related: a private target is hidden from others and anonymous sessions, shown to owner and admin', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const admin = await user(pool, 'admin');
  const from = await hub(pool, 'From');
  const shared = await hub(pool, 'Shared target');
  const personal = await hub(pool, 'Private target', { ownerUserId: owner.id });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: from.id, toStoryId: shared.id, note: 'shared' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: from.id, toStoryId: personal.id, note: 'private' });

  const ids = async (viewer: { userId: string | null; admin: boolean }) => {
    const result = await rail(pool, from.id, viewer);
    assert.ok(result && result.removed !== true);
    return result.related.map((row) => row.id).sort();
  };
  assert.deepEqual(await ids({ userId: other.id, admin: false }), [shared.id]);
  assert.deepEqual(await ids({ userId: null, admin: false }), [shared.id]);
  assert.deepEqual(await ids({ userId: owner.id, admin: false }), [personal.id, shared.id].sort());
  assert.deepEqual(await ids({ userId: admin.id, admin: true }), [personal.id, shared.id].sort());

  const anonymous = JSON.stringify(await rail(pool, from.id, ANON));
  assert.equal(anonymous.includes(personal.id), false);
  assert.equal(anonymous.includes('Private target'), false);
});

test("related: this viewer's hide drops the story, even for an admin; others' hides and follows do not", async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const rival = await user(pool, 'rival');
  const admin = await user(pool, 'admin');
  const from = await hub(pool, 'From');
  const hidden = await hub(pool, 'Secret hidden title');
  const followed = await hub(pool, 'Followed target');
  const rivalHidden = await hub(pool, 'Rival hidden target');
  for (const target of [hidden, followed, rivalHidden]) {
    await createStoryLink(pool, TEST_WRITER, { fromStoryId: from.id, toStoryId: target.id, note: `to ${target.title}` });
  }
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hidden.id }, 'hide');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: followed.id }, 'follow');
  await setFollowState(pool, rival.id, { kind: 'story', storyId: rivalHidden.id }, 'hide');
  await setFollowState(pool, admin.id, { kind: 'story', storyId: hidden.id }, 'hide');

  const forReader = await rail(pool, from.id, { userId: reader.id, admin: false });
  assert.ok(forReader && forReader.removed !== true);
  assert.deepEqual(forReader.related.map((row) => row.id).sort(), [followed.id, rivalHidden.id].sort());
  const json = JSON.stringify(forReader);
  assert.equal(json.includes(hidden.id), false);
  assert.equal(json.includes('Secret hidden title'), false);

  const forAdmin = await rail(pool, from.id, { userId: admin.id, admin: true });
  assert.ok(forAdmin && forAdmin.removed !== true);
  assert.deepEqual(forAdmin.related.map((row) => row.id).sort(), [followed.id, rivalHidden.id].sort());

  const forAnon = await rail(pool, from.id, ANON);
  assert.ok(forAnon && forAnon.removed !== true);
  assert.equal(forAnon.related.length, 3);
});

const REMOVED_AT = new Date('2026-12-03T15:00:00.000Z');

test('a reader does not see a related link whose target story is removed', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const from = await hub(pool, 'From');
  const gone = await hub(pool, 'Removed target', { id: 'story-gone' });
  const live = await hub(pool, 'Live target', { id: 'story-live' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: from.id, toStoryId: gone.id, note: 'because gone' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: from.id, toStoryId: live.id, note: 'because live' });
  await softRemove(pool, TEST_WRITER, 'story', gone.id, 'withdrawn', REMOVED_AT);

  for (const who of [ANON, { userId: reader.id, admin: false }]) {
    const result = await rail(pool, from.id, who);
    assert.ok(result && result.removed !== true);
    assert.deepEqual(result.related, [{ id: 'story-live', title: 'Live target', note: 'because live' }]);
    const text = JSON.stringify(result);
    assert.equal(text.includes('story-gone'), false);
    assert.equal(text.includes('Removed target'), false);
    assert.equal(text.includes('because gone'), false);
  }
});

test('an admin sees a related link to a removed story with its title and removed text', async (t) => {
  const pool = await scratch(t);
  const from = await hub(pool, 'From');
  const gone = await hub(pool, 'Removed target', { id: 'story-gone' });
  const live = await hub(pool, 'Live target', { id: 'story-live' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: from.id, toStoryId: gone.id, note: 'because gone' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: from.id, toStoryId: live.id, note: 'because live' });
  await softRemove(pool, TEST_WRITER, 'story', gone.id, 'withdrawn', REMOVED_AT);

  const result = await rail(pool, from.id, { userId: null, admin: true });
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.related, [
    {
      id: 'story-gone',
      title: 'Removed target',
      note: 'because gone',
      removed: { text: 'Removed on 2026-12-03: withdrawn' },
    },
    { id: 'story-live', title: 'Live target', note: 'because live' },
  ]);
  assert.equal(Object.hasOwn(result.related[1] ?? {}, 'removed'), false);
});

test('readStoryRail returns null for a missing id and a private story the viewer may not see', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const admin = await user(pool, 'admin');
  const personal = await hub(pool, 'Private', { ownerUserId: owner.id });

  assert.equal(await rail(pool, randomUUID()), null);
  assert.equal(await rail(pool, personal.id, ANON), null);
  assert.equal(await rail(pool, personal.id, { userId: other.id, admin: false }), null);
  assert.ok(await rail(pool, personal.id, { userId: owner.id, admin: false }));
  assert.ok(await rail(pool, personal.id, { userId: admin.id, admin: true }));
});

test('readStoryRail writes no read marker or follow rows', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Read only');
  const target = await hub(pool, 'Target');
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: story.id, toStoryId: target.id, note: 'n' });
  const markers = await count(pool, 'read_markers');
  const follows = await count(pool, 'user_follows');

  assert.ok(await readStoryRail(pool, story.id, { userId: reader.id, admin: false }));

  assert.equal(await count(pool, 'read_markers'), markers);
  assert.equal(await count(pool, 'user_follows'), follows);
});

test('a reader rail of a removed story is the removal stub', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Secret title');
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2999-01-01', label: 'Far away' });
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Secret headline',
    label: 'reported',
    sources: [{ url: 'https://example.com/secret', label: 'Secret outlet' }],
  });
  await softRemove(pool, TEST_WRITER, 'story', story.id, 'wrong story', new Date('2026-12-03T03:30:00.000Z'));

  for (const viewer of [ANON, { userId: reader.id, admin: false }]) {
    const result = await rail(pool, story.id, viewer);
    assert.deepEqual(result, { removed: true, text: 'Removed on 2026-12-02: wrong story' });
    const text = JSON.stringify(result);
    assert.equal(text.includes('Secret title'), false);
    assert.equal(text.includes('Secret headline'), false);
    assert.equal(text.includes('Secret outlet'), false);
    assert.equal(text.includes('Far away'), false);
    assert.equal(text.includes('seats'), false);
  }
});

test('an admin rail of a removed story keeps the rail and adds removed', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Secret title');
  const live = await hub(pool, 'Live target', { id: 'story-live' });
  const gone = await hub(pool, 'Removed target', { id: 'story-gone' });
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2999-01-01', label: 'Far away' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: story.id, toStoryId: gone.id, note: 'because gone' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: story.id, toStoryId: live.id, note: 'because live' });
  const at = new Date('2026-12-03T03:30:00.000Z');
  await softRemove(pool, TEST_WRITER, 'story', story.id, 'wrong story', at);
  await softRemove(pool, TEST_WRITER, 'story', gone.id, 'withdrawn', at);

  const result = await rail(pool, story.id, { userId: null, admin: true });
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.dates, [{ startsOn: '2999-01-01', endsOn: null, label: 'Far away' }]);
  assert.deepEqual(result.removed, {
    at: '2026-12-03T03:30:00.000Z',
    reason: 'wrong story',
    text: 'Removed on 2026-12-02: wrong story',
  });
  assert.deepEqual(result.related, [
    {
      id: 'story-gone',
      title: 'Removed target',
      note: 'because gone',
      removed: { text: 'Removed on 2026-12-02: withdrawn' },
    },
    { id: 'story-live', title: 'Live target', note: 'because live' },
  ]);
  assert.equal(Object.hasOwn(result.related[1] ?? {}, 'removed'), false);
});

test('a reader rail has no outlet or url that only a removed entry cited', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Cited');
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-02T12:00:00.000Z',
    precision: 'time',
    headline: 'Kept',
    label: 'reported',
    sources: [{ url: 'https://live.example/a', label: 'Live wire' }],
  });
  const gone = await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-03T12:00:00.000Z',
    precision: 'time',
    headline: 'Withdrawn',
    label: 'reported',
    sources: [
      { url: 'https://removed-only.example/secret', label: 'Gone outlet' },
      { url: 'https://removed-also.example/leak', label: 'Live wire' },
    ],
  });
  await softRemove(pool, TEST_WRITER, 'entry', gone.id, 'superseded', REMOVED_AT);

  for (const viewer of [ANON, { userId: reader.id, admin: false }]) {
    const result = await rail(pool, story.id, viewer);
    assert.ok(result && result.removed !== true);
    const text = JSON.stringify(result);
    assert.equal(text.includes('Gone outlet'), false);
    assert.equal(text.includes('removed-only.example'), false);
    assert.equal(text.includes('removed-also.example'), false);
    assert.deepEqual(result.sources.groups, [
      { label: null, outlets: [{ name: 'Live wire', count: 1, url: 'https://live.example/a' }] },
    ]);
  }

  const adminView = await rail(pool, story.id, { userId: null, admin: true });
  assert.ok(adminView && adminView.removed !== true);
  assert.deepEqual(adminView.sources.groups, [
    {
      label: null,
      outlets: [
        { name: 'Gone outlet', count: 1, url: 'https://removed-only.example/secret' },
        { name: 'Live wire', count: 2, url: 'https://removed-also.example/leak' },
      ],
    },
  ]);
});

test('readStoryRail defaults now to the current time', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Clock');
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2000-01-01', label: 'Long past' });
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2999-01-01', label: 'Far future' });
  const result = await readStoryRail(pool, story.id, ANON);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(
    result.dates.map((row) => row.label),
    ['Far future'],
  );
});

test('sources: citations on an entry dated after now are not counted until its time (NEWS-344)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Ahead');
  await createStorySource(pool, TEST_WRITER, { id: 'src-a', storyId: story.id, outlet: 'Ynet', groupLabel: null, note: null });
  const entry = (occurredAt: string) =>
    createStoryEntry(pool, TEST_WRITER, {
      storyId: story.id,
      occurredAt,
      precision: 'time',
      headline: occurredAt,
      label: 'reported',
      sources: [{ sourceId: 'src-a' }],
    });
  await entry(new Date(NOW.getTime() - 60_000).toISOString());
  await entry(new Date(NOW.getTime() + 60_000).toISOString());
  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.sources.groups, [{ label: null, outlets: [{ name: 'Ynet', count: 1, url: null }] }]);
});

test('modules: the five module kinds in sort then id order, with the lead flag (NEWS-456)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Modules');
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'm-watch',
    storyId: story.id,
    kind: 'watch',
    title: 'What to watch',
    sort: 3,
    payload: { items: ['Speaker vote', 'Court petition'] },
  });
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'm-fronts',
    storyId: story.id,
    kind: 'fronts',
    title: 'Where things stand',
    sort: 1,
    lead: true,
    payload: { rows: [{ front: 'Mandate', summary: 'Eisenkot holds it' }] },
  });
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'm-figures',
    storyId: story.id,
    kind: 'figures',
    title: 'Costs',
    sort: 2,
    payload: { rows: [{ row: 'US cost', value: '$47B+', source: 'Pentagon', asOf: '2026-10-27' }] },
  });
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'm-note',
    storyId: story.id,
    kind: 'note',
    title: 'Not a module',
    sort: 0,
    payload: { text: 'free form' },
  });
  // Stored before the contract checked it: left out, not drawn.
  await pool.query(
    `INSERT INTO story_panels (id, story_id, kind, title, payload, sort, written_by_agent_id)
     VALUES ('m-bad', $1, 'claims', 'Bad claims', $2::jsonb, 0, $3)`,
    [story.id, JSON.stringify({ rows: [{ claim: 'x' }] }), TEST_AGENT_ID],
  );

  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.deepEqual(result.modules, [
    {
      id: 'm-fronts',
      kind: 'fronts',
      title: 'Where things stand',
      payload: { rows: [{ front: 'Mandate', summary: 'Eisenkot holds it' }] },
      lead: true,
    },
    {
      id: 'm-figures',
      kind: 'figures',
      title: 'Costs',
      payload: { rows: [{ row: 'US cost', value: '$47B+', source: 'Pentagon', asOf: '2026-10-27' }] },
    },
    { id: 'm-watch', kind: 'watch', title: 'What to watch', payload: { items: ['Speaker vote', 'Court petition'] } },
  ]);
});

test('quakes: the card says when its feed last checked, and a USGS quake it lists is not in Breaking too (NEWS-556)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Iran');
  const quake = { magnitude: 5.9, place: 'Iran', at: '2026-12-02T10:00:00.000Z', url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us1', reviewed: true };
  const payload = { minMagnitude: 4.5, days: 30, total: 1, rows: [{ ...quake, ids: ['us1', 'ir22'] }] };
  const breaking = (id: string) =>
    createBreakingItem(pool, TEST_WRITER, {
      id, occurredAt: '2026-12-03T01:00:00.000Z', headline: id, label: 'official', sourceName: 'USGS', via: null, url: null, storyId: story.id, entryId: null,
    });
  for (const id of ['world:usgs:ir22', 'world:usgs:us2', 'desk:us1']) await breaking(id);
  const read = async () => {
    const result = await rail(pool, story.id);
    assert.ok(result && result.removed !== true);
    return result;
  };
  assert.equal((await read()).breaking.length, 3);

  await createStoryPanel(pool, TEST_WRITER, { id: 'q', storyId: story.id, kind: 'quakes', title: 'Earthquakes', sort: 4, payload });
  const card = { id: 'q', kind: 'quakes', title: 'Earthquakes', payload };
  assert.deepEqual((await read()).modules, [{ ...card, checkedAt: null }]);
  assert.deepEqual((await read()).breaking.map((item) => item.id).sort(), ['desk:us1', 'world:usgs:us2']);

  const good = new Date('2026-12-03T03:00:00.000Z');
  await recordFeedReport(pool, 'places', { outcome: 'worked', reading: { rows: 490, atLeast: 200, coversTo: '2026-12-02' } }, good);
  await recordFeedReport(pool, 'places', { outcome: 'failed', reason: 'x', reading: null }, new Date('2026-12-03T03:29:00.000Z'));
  await recordFeedReport(pool, 'world', { outcome: 'worked', reading: { rows: 18, atLeast: 12, coversTo: '2026-12-02' } }, NOW);
  assert.equal((await read()).modules[0]?.checkedAt, good.toISOString());

  // With a list of stories (NEWS-562) the card shows this story's own time, not the feed's.
  const reading = { rows: 490, atLeast: 200, coversTo: '2026-12-02' };
  const checked = (stories: string[] | undefined, time: string) =>
    recordFeedReport(pool, 'places', { outcome: 'worked', reading: stories ? { ...reading, stories } : reading }, new Date(time));
  await checked(['test:story:other'], '2026-12-03T04:00:00.000Z');
  assert.equal((await read()).modules[0]?.checkedAt, null);
  await checked([story.id, 'test:story:other'], '2026-12-03T05:00:00.000Z');
  await checked(['test:story:other'], '2026-12-03T06:00:00.000Z');
  assert.equal((await read()).modules[0]?.checkedAt, '2026-12-03T05:00:00.000Z');
  await checked([story.id], '2026-12-03T07:00:00.000Z');
  assert.equal((await read()).modules[0]?.checkedAt, '2026-12-03T07:00:00.000Z');
  // The older feeder sends no list: the feed's last good time again.
  await checked(undefined, '2026-12-03T08:00:00.000Z');
  assert.equal((await read()).modules[0]?.checkedAt, '2026-12-03T08:00:00.000Z');

  // A closed story is over: no card.
  await pool.query(`UPDATE stories SET status = 'closed', now_summary = 'It ended.', next_check_at = NULL WHERE id = $1`, [story.id]);
  assert.deepEqual((await read()).modules, []);
  assert.equal((await read()).breaking.length, 3);
});

test('seats: the lead seats panel carries lead (NEWS-456)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Election');
  await createStoryPanel(pool, TEST_WRITER, {
    id: 'seats-lead',
    storyId: story.id,
    kind: 'seats',
    title: '26th Knesset',
    lead: true,
    payload: { segments: [{ name: 'Coalition', value: 58 }], total: 120, threshold: 61 },
  });
  const result = await rail(pool, story.id);
  assert.ok(result && result.removed !== true);
  assert.equal(result.seats[0]?.lead, true);
  assert.deepEqual(result.modules, []);
});

// NEWS-442: the story's CFP items, beside Breaking.

function cfpItem(pool: Pool, id: string, storyId: string | null, roundupAt: string, title = id) {
  return createCfpRoundupItem(pool, TEST_WRITER, { id, roundupAt, title, url: null, storyId });
}

async function cfpIds(pool: Pool, storyId: string, viewer: { userId: string | null; admin: boolean } = ANON) {
  const result = await rail(pool, storyId, viewer);
  assert.ok(result && result.removed !== true);
  return result.cfp;
}

test('cfp: this story\'s items come back newest first by roundupAt, and other items are not mixed in (NEWS-442)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Story');
  const other = await hub(pool, 'Other');
  await cfpItem(pool, 'c-old', story.id, '2026-12-01T10:00:00Z');
  await cfpItem(pool, 'c-new', story.id, '2026-12-02T10:00:00Z', 'Newer');
  await cfpItem(pool, 'c-mid', story.id, '2026-12-01T20:00:00Z');
  await cfpItem(pool, 'c-other', other.id, '2026-12-02T11:00:00Z');
  await cfpItem(pool, 'c-none', null, '2026-12-02T12:00:00Z');
  const items = await cfpIds(pool, story.id);
  assert.deepEqual(items.map((item) => item.id), ['c-new', 'c-mid', 'c-old']);
  assert.deepEqual(items[0], {
    id: 'c-new',
    roundupAt: '2026-12-02T10:00:00.000Z',
    title: 'Newer',
    url: null,
    topic: null,
    sourceName: null,
    status: null,
    storyId: story.id,
  });
});

test('cfp: another user\'s private story shows none to a non-owner, and all to the owner and the admin (NEWS-442)', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const admin = await user(pool, 'admin');
  const story = await hub(pool, 'Private', { ownerUserId: owner.id });
  await cfpItem(pool, 'c1', story.id, '2026-12-01T10:00:00Z');
  assert.deepEqual((await cfpIds(pool, story.id, { userId: owner.id, admin: false })).map((i) => i.id), ['c1']);
  assert.deepEqual((await cfpIds(pool, story.id, { userId: admin.id, admin: true })).map((i) => i.id), ['c1']);
  assert.equal(await rail(pool, story.id, { userId: other.id, admin: false }), null);
  assert.equal(await rail(pool, story.id, ANON), null);
});

test('cfp: a story the reader hid shows none, and another reader still sees them (NEWS-442)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const other = await user(pool, 'other');
  const story = await hub(pool, 'Story');
  await cfpItem(pool, 'c1', story.id, '2026-12-01T10:00:00Z');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: story.id }, 'hide');
  assert.deepEqual(await cfpIds(pool, story.id, { userId: reader.id, admin: false }), []);
  assert.deepEqual(await cfpIds(pool, story.id, { userId: reader.id, admin: true }), []);
  assert.deepEqual((await cfpIds(pool, story.id, { userId: other.id, admin: false })).map((i) => i.id), ['c1']);
});

test('cfp: a removed item is a removal stub in its place for everyone (NEWS-442)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Story');
  await cfpItem(pool, 'c1', story.id, '2026-12-01T10:00:00Z');
  await cfpItem(pool, 'c2', story.id, '2026-12-02T10:00:00Z');
  await cfpItem(pool, 'c3', story.id, '2026-12-03T10:00:00Z');
  await softRemove(pool, TEST_WRITER, 'cfp_item', 'c2', 'duplicate');
  for (const viewer of [ANON, { userId: null, admin: true }]) {
    const items = await cfpIds(pool, story.id, viewer);
    assert.deepEqual(items.map((i) => i.id), ['c3', 'c2', 'c1']);
    const stub = items[1];
    assert.ok(stub && 'removed' in stub);
    assert.equal(typeof stub.removed.text, 'string');
    assert.deepEqual(Object.keys(stub).sort(), ['id', 'removed']);
  }
});

test('cfp: items of a removed story are only for the admin (NEWS-442)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Story');
  await cfpItem(pool, 'c1', story.id, '2026-12-01T10:00:00Z');
  await softRemove(pool, TEST_WRITER, 'story', story.id, 'withdrawn');
  const asAdmin = await rail(pool, story.id, { userId: null, admin: true });
  assert.ok(asAdmin && asAdmin.removed !== true);
  assert.deepEqual(asAdmin.cfp.map((i) => i.id), ['c1']);
  const stub = asAdmin.cfp[0];
  assert.ok(stub && 'removed' in stub);
  assert.deepEqual(Object.keys(stub).sort(), ['id', 'removed']);
  assert.match(stub.removed.text, /withdrawn/);
});

test('cfp: a hub returns only items that name the hub itself, not its branches\' (NEWS-442)', async (t) => {
  const pool = await scratch(t);
  const parent = await hub(pool, 'Hub');
  const branch = await createStory(pool, TEST_WRITER, {
    role: 'branch',
    hubId: parent.id,
    title: 'Branch',
    status: 'developing',
    ownerUserId: null,
  });
  await cfpItem(pool, 'c-hub', parent.id, '2026-12-01T10:00:00Z');
  await cfpItem(pool, 'c-branch', branch.id, '2026-12-02T10:00:00Z');
  assert.deepEqual((await cfpIds(pool, parent.id)).map((i) => i.id), ['c-hub']);
  assert.deepEqual((await cfpIds(pool, branch.id)).map((i) => i.id), ['c-branch']);
});

const TALKS = { slug: 'talks', name: 'Talks' };
// Day-only entries: only those may be posted well ahead of the server's time.
const PAST_DAY = '2026-12-02';
const AHEAD_DAY = '2026-12-04';
/** When the entry of AHEAD_DAY is shown: 00:00 UTC of its date. */
const AHEAD_TIME = new Date('2026-12-04T00:00:00.000Z');

/** An entry tagged #talks, stored the way a post stores it: its tags go on the story at once. */
async function taggedEntry(pool: Pool, story: StoryRecord, day: string, writer: Writer = TEST_WRITER): Promise<string> {
  const post: EntryPost = {
    id: randomUUID(),
    storyId: story.id,
    occurredAt: day,
    precision: 'day',
    headline: 'H',
    label: 'reported',
    changes: [],
    sources: [],
    tags: [TALKS],
  };
  await putEntry(pool, writer, post, NOW);
  return post.id;
}

/** The story ids "Also in" lists under each tag, as `{ slug: [ids] }`. */
async function alsoInIds(
  pool: Pool,
  storyId: string,
  viewer: { userId: string | null; admin: boolean } = ANON,
  now: Date = NOW,
): Promise<Record<string, string[]>> {
  const result = await readStoryRail(pool, storyId, viewer, { now });
  assert.ok(result && 'alsoIn' in result);
  return Object.fromEntries(result.alsoIn.map((group) => [group.tag.slug, group.stories.map((s) => s.id)]));
}

test("also-in: a tag used only by an entry dated ahead is left out on both sides until the entry's time (NEWS-504)", async (t) => {
  const pool = await scratch(t);
  const a = await hub(pool, 'A');
  const b = await hub(pool, 'B');
  await createStoryTag(pool, TEST_WRITER, { storyId: b.id, ...TALKS });
  await taggedEntry(pool, a, AHEAD_DAY);

  // The admin gets the same answer as any reader.
  const admin = await user(pool, 'admin');
  for (const viewer of [ANON, { userId: null, admin: true }, { userId: admin.id, admin: true }]) {
    assert.deepEqual(await alsoInIds(pool, a.id, viewer), {});
    assert.deepEqual(await alsoInIds(pool, b.id, viewer), {});
  }
  // The rule turns at the entry's own instant, as the timeline does.
  const justBefore = new Date(AHEAD_TIME.getTime() - 1);
  assert.deepEqual(await alsoInIds(pool, a.id, ANON, justBefore), {});
  assert.deepEqual(await alsoInIds(pool, b.id, ANON, justBefore), {});
  assert.deepEqual(await alsoInIds(pool, a.id, ANON, AHEAD_TIME), { talks: [b.id] });
  assert.deepEqual(await alsoInIds(pool, b.id, ANON, AHEAD_TIME), { talks: [a.id] });
});

test("also-in: a private story's writer does not see its tag before the entry's time either (NEWS-504)", async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const mine = await createStory(pool, { userId: owner.id }, {
    role: 'hub', hubId: null, title: 'Mine', status: 'developing', ownerUserId: owner.id,
  });
  const b = await hub(pool, 'B');
  await createStoryTag(pool, TEST_WRITER, { storyId: b.id, ...TALKS });
  await taggedEntry(pool, mine, AHEAD_DAY, { userId: owner.id });

  const viewer = { userId: owner.id, admin: false };
  assert.deepEqual(await alsoInIds(pool, mine.id, viewer), {});
  assert.deepEqual(await alsoInIds(pool, b.id, viewer), {});
  assert.deepEqual(await alsoInIds(pool, mine.id, viewer, AHEAD_TIME), { talks: [b.id] });
});

test('also-in: a tag saved on the story waits too while every entry that uses it is dated ahead (NEWS-504)', async (t) => {
  const pool = await scratch(t);
  const a = await hub(pool, 'A');
  const b = await hub(pool, 'B');
  for (const story of [a, b]) await createStoryTag(pool, TEST_WRITER, { storyId: story.id, ...TALKS });
  // No entries use it: it shows.
  assert.deepEqual(await alsoInIds(pool, a.id), { talks: [b.id] });
  assert.deepEqual(await alsoInIds(pool, b.id), { talks: [a.id] });

  await taggedEntry(pool, a, AHEAD_DAY);
  assert.deepEqual(await alsoInIds(pool, a.id), {});
  assert.deepEqual(await alsoInIds(pool, b.id), {});

  // One shown entry is enough.
  await taggedEntry(pool, a, PAST_DAY);
  assert.deepEqual(await alsoInIds(pool, a.id), { talks: [b.id] });
  assert.deepEqual(await alsoInIds(pool, b.id), { talks: [a.id] });
});

test('also-in: a tag used only by removed entries is left out; one shown entry keeps it (NEWS-504)', async (t) => {
  const pool = await scratch(t);
  const a = await hub(pool, 'A');
  const b = await hub(pool, 'B');
  await createStoryTag(pool, TEST_WRITER, { storyId: b.id, ...TALKS });
  const first = await taggedEntry(pool, a, PAST_DAY);
  const second = await taggedEntry(pool, a, PAST_DAY);

  await softRemove(pool, TEST_WRITER, 'entry', first, 'wrong');
  assert.deepEqual(await alsoInIds(pool, a.id), { talks: [b.id] });
  assert.deepEqual(await alsoInIds(pool, b.id), { talks: [a.id] });

  await softRemove(pool, TEST_WRITER, 'entry', second, 'wrong');
  for (const viewer of [ANON, { userId: null, admin: true }]) {
    assert.deepEqual(await alsoInIds(pool, a.id, viewer), {});
    assert.deepEqual(await alsoInIds(pool, b.id, viewer), {});
  }
});

test('also-in: a tag used by a removed entry and one dated ahead waits for the second (NEWS-504)', async (t) => {
  const pool = await scratch(t);
  const a = await hub(pool, 'A');
  const b = await hub(pool, 'B');
  await createStoryTag(pool, TEST_WRITER, { storyId: b.id, ...TALKS });
  await softRemove(pool, TEST_WRITER, 'entry', await taggedEntry(pool, a, PAST_DAY), 'wrong');
  await taggedEntry(pool, a, AHEAD_DAY);

  assert.deepEqual(await alsoInIds(pool, a.id), {});
  assert.deepEqual(await alsoInIds(pool, b.id), {});
  assert.deepEqual(await alsoInIds(pool, a.id, ANON, AHEAD_TIME), { talks: [b.id] });
  assert.deepEqual(await alsoInIds(pool, b.id, ANON, AHEAD_TIME), { talks: [a.id] });
});

test('also-in: a story whose tag is not shown yet takes no slot under the cap (NEWS-504)', async (t) => {
  const pool = await scratch(t);
  const here = await hub(pool, 'Here');
  await createStoryTag(pool, TEST_WRITER, { storyId: here.id, ...TALKS });
  // '0-…' sorts first, so the waiting story would take a slot if the cap ran before the rule.
  await taggedEntry(pool, await hub(pool, 'Waiting', { id: '0-waiting' }), AHEAD_DAY);
  const shown: string[] = [];
  for (let n = 1; n <= ALSO_IN_STORIES_PER_TAG; n += 1) {
    const story = await hub(pool, `Shown ${n}`, { id: `${n}-shown` });
    await createStoryTag(pool, TEST_WRITER, { storyId: story.id, ...TALKS });
    shown.push(story.id);
  }
  assert.deepEqual(await alsoInIds(pool, here.id), { talks: shown });
});

// NEWS-482: the AI-written brief in the NOW box.

async function briefStory(pool: Pool) {
  const story = await hub(pool, 'Briefed');
  const add = (id: string, occurredAt: string, label: EntryPost['label'], over: Partial<EntryPost> = {}) =>
    putEntry(pool, TEST_WRITER, { id, storyId: story.id, occurredAt, precision: 'time', headline: id, label, sources: [], ...over });
  await add('b-old', '2026-11-01T10:00:00.000Z', 'reported');
  await add('b1', '2026-11-20T10:00:00.000Z', 'official');
  await add('b2', '2026-11-21T10:00:00.000Z', 'single_outlet');
  await add('b3', '2026-11-22T10:00:00.000Z', 'claim_no_evidence_shown');
  const write = (id: string, writtenAt: string, text = 'P') =>
    createStoryPanel(pool, TEST_WRITER, {
      id,
      storyId: story.id,
      kind: 'brief',
      title: 'Brief',
      payload: {
        writtenAt,
        readEntryIds: ['b1', 'b2', 'b3'],
        points: [
          { text: `${text}1`, entryIds: ['b1'] },
          { text: `${text}2`, entryIds: ['b2', 'b1'] },
          { text: `${text}3`, entryIds: ['b1', 'b2', 'b3'] },
        ],
      },
    });
  const brief = async () => {
    const result = await rail(pool, story.id);
    assert.ok(result && result.removed !== true);
    return result.brief;
  };
  return { add, write, brief };
}

test('brief: each point takes the weakest label of the entries it cites, with their dates (NEWS-482)', async (t) => {
  const { write, brief } = await briefStory(await scratch(t));
  assert.equal(await brief(), undefined);
  await write('p', '2026-12-01T05:12:00-05:00');
  const got = await brief();
  assert.equal(got?.writtenAt, '2026-12-01T10:12:00.000Z');
  assert.deepEqual(got?.points.map((p) => [p.text, p.label, p.entries.map((e) => e.id)]), [
    ['P1', 'official', ['b1']],
    ['P2', 'single_outlet', ['b2', 'b1']],
    ['P3', 'claim_no_evidence_shown', ['b1', 'b2', 'b3']],
  ]);
  assert.deepEqual(got?.points[0]?.entries, [{ id: 'b1', occurredAt: '2026-11-20T10:00:00.000Z', precision: 'time' }]);
  assert.equal(got?.entryCount, 3);
  // b-old is older than everything the writer read, so it is not a newer entry.
  assert.equal(got?.newerCount, 0);
});

test('brief: newer entries are counted, and one dated ahead only from its time (NEWS-482)', async (t) => {
  const { add, write, brief } = await briefStory(await scratch(t));
  await write('p', '2026-12-01T10:00:00Z');
  await add('n1', '2026-12-02T10:00:00.000Z', 'reported');
  await add('n2', '2026-12-04T10:00:00.000Z', 'reported');
  // Posted late with an earlier time: the writer had not read it, so it counts.
  await add('n3', '2026-11-21T12:00:00.000Z', 'reported');
  assert.equal((await brief())?.newerCount, 2);
  // At the very time of the oldest entry read (b1, as day-only entries share one), but after it in the list.
  await add('a-tie', '2026-11-20T10:00:00.000Z', 'reported');
  assert.equal((await brief())?.newerCount, 2);
});

test('brief: hidden once a cited entry is removed or corrected, back with a new brief (NEWS-482)', async (t) => {
  const pool = await scratch(t);
  const { add, write, brief } = await briefStory(pool);
  await write('p', '2026-12-01T10:00:00Z');
  await add('fix', '2026-12-02T10:00:00.000Z', 'reported', { corrects: 'b2' });
  assert.equal(await brief(), undefined);
  // The newest brief decides: an older one is never shown in its place.
  await write('q', '2026-11-30T10:00:00Z', 'Q');
  assert.equal(await brief(), undefined);
  await softRemove(pool, TEST_WRITER, 'entry', 'fix', 'wrong');
  assert.equal((await brief())?.points[0]?.text, 'P1');
  await softRemove(pool, TEST_WRITER, 'entry', 'b3', 'wrong');
  assert.equal(await brief(), undefined);
});

// NEWS-523: the record of the last check, at the top of the NOW box.

const CHECKED_AT = '2026-12-02T21:20:00-05:00';

async function checkedStory(pool: Pool) {
  const story = await hub(pool, 'Checked', { lastCheckedAt: CHECKED_AT, nextCheckAt: '2026-12-03T09:00:00-05:00' });
  const add = (id: string, occurredAt: string, label: EntryPost['label'], over: Partial<EntryPost> = {}) =>
    putEntry(pool, TEST_WRITER, { id, storyId: story.id, occurredAt, precision: 'time', headline: `Headline ${id}`, label, sources: [], ...over });
  const source = (label: string, n: number) => ({ label, url: `https://example.com/${n}` });
  await add('c1', '2026-11-20T10:00:00.000Z', 'official');
  await add('c2', '2026-11-21T10:00:00.000Z', 'single_outlet', { sources: [source('Reuters', 1), source('Axios', 2), source('Reuters', 3)] });
  const record = (over: Record<string, unknown> = {}) =>
    createStoryPanel(pool, TEST_WRITER, {
      id: `${story.id}:p-check`,
      storyId: story.id,
      kind: 'check',
      title: 'Last check',
      payload: {
        checkedAt: CHECKED_AT,
        searches: 6,
        sites: ['reuters.com', 'axios.com'],
        entriesAdded: 1,
        line: { text: 'Talks are set.', entryIds: ['c2', 'c1'] },
        ...over,
      } as never,
    });
  const check = async () => {
    const result = await rail(pool, story.id);
    assert.ok(result && result.removed !== true);
    return result.check;
  };
  return { story, add, record, check };
}

test('check: the line, what it rests on, and what the check looked at (NEWS-523)', async (t) => {
  const { record, check } = await checkedStory(await scratch(t));
  await record();
  assert.deepEqual(await check(), {
    lastCheckedAt: '2026-12-03T02:20:00.000Z',
    nextCheckAt: '2026-12-03T14:00:00.000Z',
    recorded: { searches: 6, sites: ['reuters.com', 'axios.com'], entriesAdded: 1 },
    line: {
      text: 'Talks are set.',
      label: 'single_outlet',
      entries: [
        { id: 'c2', occurredAt: '2026-11-21T10:00:00.000Z', precision: 'time', headline: 'Headline c2', label: 'single_outlet', outlets: ['Reuters', 'Axios'] },
        { id: 'c1', occurredAt: '2026-11-20T10:00:00.000Z', precision: 'time', headline: 'Headline c1', label: 'official', outlets: [] },
      ],
    },
    labels: [{ label: 'official', count: 1 }, { label: 'single_outlet', count: 1 }],
  });
});

test('check: a record of another check is not shown for this one (NEWS-523)', async (t) => {
  const { record, check } = await checkedStory(await scratch(t));
  assert.equal((await check())?.recorded, null);
  await record({ checkedAt: '2026-12-01T21:20:00-05:00' });
  const got = await check();
  assert.deepEqual([got?.lastCheckedAt, got?.recorded, got?.line], ['2026-12-03T02:20:00.000Z', null, null]);
  assert.equal(got?.labels.length, 2);
});

test('check: the line goes once an entry it cites is corrected or removed, and the rest stays (NEWS-523)', async (t) => {
  const pool = await scratch(t);
  const { add, record, check } = await checkedStory(pool);
  await record();
  await add('fix', '2026-12-02T10:00:00.000Z', 'reported', { corrects: 'c2' });
  assert.deepEqual([(await check())?.line, (await check())?.recorded?.searches], [null, 6]);
  await softRemove(pool, TEST_WRITER, 'entry', 'fix', 'wrong');
  assert.equal((await check())?.line?.text, 'Talks are set.');
  await softRemove(pool, TEST_WRITER, 'entry', 'c1', 'wrong');
  assert.equal((await check())?.line, null);
});

test('check: labels count the 10 newest entries; never checked is said, and a closed story has none (NEWS-523)', async (t) => {
  const pool = await scratch(t);
  const { add, check } = await checkedStory(pool);
  for (let n = 1; n <= 9; n += 1) await add(`n${n}`, `2026-12-01T0${n}:00:00.000Z`, 'reported');
  await add('ahead', '2026-12-09T10:00:00.000Z', 'working');
  assert.deepEqual((await check())?.labels, [{ label: 'reported', count: 9 }, { label: 'single_outlet', count: 1 }]);
  const plain = await rail(pool, (await hub(pool, 'Never')).id);
  assert.deepEqual(plain && 'check' in plain && plain.check, { lastCheckedAt: null, nextCheckAt: null, recorded: null, line: null, labels: [] });
  const closed = await rail(pool, (await hub(pool, 'Over', { status: 'closed', nowSummary: 'Over.', lastCheckedAt: CHECKED_AT })).id);
  assert.equal(closed && 'check' in closed, false);
});
