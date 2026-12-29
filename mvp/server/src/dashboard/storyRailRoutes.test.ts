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
  type StoryRecord,
} from '../store/postgres/dashboardStore.js';
import { createCfpRoundupItem } from '../store/postgres/dashboardStore.js';
import { setFollowState } from '../store/postgres/followStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import { createStoryDate, createStoryLink, createStoryTag } from '../store/postgres/storyDetailStore.js';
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

function ingest(pool: Pool | null, ready: () => Promise<void> = async () => undefined): IngestConfig {
  return { pool, ready };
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

async function get(
  base: string,
  path: string,
  cookie = '',
): Promise<{ status: number; body: unknown; text: string }> {
  const resp = await fetch(`${base}${path}`, { headers: cookie ? { cookie } : {} });
  const text = await resp.text();
  let parsed: unknown = text;
  if (text !== '') {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = text;
    }
  }
  return { status: resp.status, body: parsed, text };
}

const getRail = (base: string, storyId: string, cookie = '') =>
  get(base, `/api/stories/${encodeURIComponent(storyId)}/rail`, cookie);
const getTimeline = (base: string, storyId: string, cookie = '') =>
  get(base, `/api/stories/${encodeURIComponent(storyId)}/timeline`, cookie);

async function markerRowCount(pool: Pool): Promise<number> {
  const result = await pool.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM read_markers');
  return Number(result.rows[0]?.n ?? 0);
}

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, {
    email: `${name}-${randomUUID()}@example.com`,
    displayName: name,
    passwordHash,
  });
}

function hub(
  pool: Pool,
  title: string,
  extras: { ownerUserId?: string | null; id?: string } = {},
): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    ...(extras.id === undefined ? {} : { id: extras.id }),
    role: 'hub',
    hubId: null,
    title,
    status: 'developing',
    ownerUserId: extras.ownerUserId ?? null,
  });
}

test('signed out: rail read is 401', async (t) => {
  const base = await serve(t, {});
  const { status } = await getRail(base, 'any-id');
  assert.equal(status, 401);
});

test('no pool, or ready() rejects: rail is 503 and does not query', async (t) => {
  const missing = await serve(t, {});
  const missingCookie = await login(missing, { password: 'pw' });
  const missingGet = await getRail(missing, 'any-id', missingCookie);
  assert.equal(missingGet.status, 503);
  assert.deepEqual(missingGet.body, { ok: false, error: 'data unavailable' });

  const closed = await serve(t, { ingest: ingest(null) });
  const closedCookie = await login(closed, { password: 'pw' });
  const nullPool = await getRail(closed, 'any-id', closedCookie);
  assert.equal(nullPool.status, 503);
  assert.deepEqual(nullPool.body, { ok: false, error: 'data unavailable' });

  let queried = false;
  const blocking = {
    query() {
      queried = true;
      return Promise.reject(new Error('SELECT should not run'));
    },
  } as unknown as Pool;
  const notReady = await serve(t, {
    ingest: ingest(blocking, () => Promise.reject(new Error('schema-broke-secret'))),
  });
  const cookie = await login(notReady, { password: 'pw' });
  const refused = await getRail(notReady, 'any-id', cookie);
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.body, { ok: false, error: 'data unavailable' });
  assert.equal(refused.text.includes('schema-broke-secret'), false);
  assert.equal(queried, false, 'ready() runs before the query');
});

test('a failed query is 503 with no detail', async (t) => {
  const failing = {
    query() {
      return Promise.reject(new Error('relation "stories" secret-detail'));
    },
  } as unknown as Pool;
  const base = await serve(t, { ingest: ingest(failing) });
  const cookie = await login(base, { password: 'pw' });
  const refused = await getRail(base, 'any-id', cookie);
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.body, { ok: false, error: 'data unavailable' });
  assert.equal(refused.text.includes('secret-detail'), false);
});

test("unknown id and another user's private story are 404", async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const reader = await user(pool, 'reader');
  const personal = await hub(pool, 'Private', { ownerUserId: owner.id });
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });

  const missing = await getRail(base, randomUUID(), cookie);
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { ok: false, error: 'Story not found' });

  const denied = await getRail(base, personal.id, cookie);
  assert.equal(denied.status, 404);
  assert.deepEqual(denied.body, { ok: false, error: 'Story not found' });
});

test('owner and admin get the rail; it has no timeline fields', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const personal = await hub(pool, 'Owned', { ownerUserId: owner.id });
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email.toUpperCase(),
  });

  for (const who of [owner, admin]) {
    const cookie = await login(base, { email: who.email, password: 'secret' });
    const { status, body } = await getRail(base, personal.id, cookie);
    assert.equal(status, 200);
    const parsed = body as Record<string, unknown>;
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.seats, []);
    assert.deepEqual(parsed.dates, []);
    assert.deepEqual(parsed.sources, { groups: [], note: null });
    assert.deepEqual(parsed.related, []);
    assert.equal('entries' in parsed, false);
    assert.equal('readUpTo' in parsed, false);
  }
});

test('rail carries dates and related; timeline on the same story still has entries and no seats', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Both');
  const target = await hub(pool, 'Target');
  await createStoryDate(pool, TEST_WRITER, { storyId: story.id, startsOn: '2999-01-01', label: 'Far away' });
  await createStoryLink(pool, TEST_WRITER, { fromStoryId: story.id, toStoryId: target.id, note: 'why' });
  await createStoryEntry(pool, TEST_WRITER, {
    storyId: story.id,
    occurredAt: '2026-11-20T12:00:00.000Z',
    precision: 'time',
    headline: 'Latest',
    label: 'reported',
    sources: [],
  });
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });

  const railGet = await getRail(base, story.id, cookie);
  assert.equal(railGet.status, 200);
  const railBody = railGet.body as Record<string, unknown>;
  assert.deepEqual(railBody.dates, [{ startsOn: '2999-01-01', endsOn: null, label: 'Far away' }]);
  assert.deepEqual(railBody.related, [{ id: target.id, title: 'Target', note: 'why' }]);

  const timelineGet = await getTimeline(base, story.id, cookie);
  assert.equal(timelineGet.status, 200);
  const timelineBody = timelineGet.body as Record<string, unknown>;
  assert.equal(Array.isArray(timelineBody.entries), true);
  assert.equal('seats' in timelineBody, false);
});

test('GET rail does not insert read marker rows', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'Read only');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const before = await markerRowCount(pool);

  const { status } = await getRail(base, story.id, cookie);
  assert.equal(status, 200);
  assert.equal(await markerRowCount(pool), before);
});

function branchOf(pool: Pool, hubId: string, title: string, nowSummary: string | null = null): Promise<StoryRecord> {
  return createStory(pool, TEST_WRITER, {
    role: 'branch',
    hubId,
    title,
    status: 'developing',
    ownerUserId: null,
    nowSummary,
    nowUpdatedAt: nowSummary === null ? null : '2026-12-01T10:00:00.000Z',
  });
}

type Associations = {
  branches: { id: string; title: string; status: string; nowSummary: string | null; nowUpdatedAt: string | null; removed?: { text: string } }[];
  breaking: { id: string; storyId: string | null; removed?: { text: string } }[];
  cfp: { id: string; storyId?: string; removed?: { text: string } }[];
  alsoIn: { tag: { slug: string; name: string }; stories: { id: string; title: string; removed?: { text: string } }[] }[];
};

async function readAssociations(base: string, storyId: string, cookie: string): Promise<Associations> {
  const { status, body } = await getRail(base, storyId, cookie);
  assert.equal(status, 200);
  return body as Associations;
}

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

test('a hub rail lists each branch with its title, status and NOW line; a branch rail lists none (NEWS-455)', async (t) => {
  const pool = await scratch(t);
  const parent = await hub(pool, 'Middle East');
  const first = await branchOf(pool, parent.id, 'Talks', 'Qatar mediation stalled');
  const second = await branchOf(pool, parent.id, 'US posture');
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });

  const hubRail = await readAssociations(base, parent.id, cookie);
  assert.deepEqual(
    hubRail.branches.map((b) => b.id).sort(),
    [first.id, second.id].sort(),
  );
  const talks = hubRail.branches.find((b) => b.id === first.id);
  assert.deepEqual(talks, {
    id: first.id,
    title: 'Talks',
    status: 'developing',
    nowSummary: 'Qatar mediation stalled',
    nowUpdatedAt: '2026-12-01T10:00:00.000Z',
  });
  const posture = hubRail.branches.find((b) => b.id === second.id);
  assert.equal(posture?.nowSummary, null);
  assert.equal(posture?.nowUpdatedAt, null);

  const branchRail = await readAssociations(base, first.id, cookie);
  assert.deepEqual(branchRail.branches, []);
});

test('a private branch is hidden from other readers and shown to its owner and the admin (NEWS-455)', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const reader = await user(pool, 'reader');
  const admin = await user(pool, 'admin');
  const parent = await hub(pool, 'Shared hub');
  const open = await branchOf(pool, parent.id, 'Open branch');
  const secret = await branchOf(pool, parent.id, 'Secret branch', 'private line');
  // The schema refuses a private branch today (stories_branch_not_private). Lift it in this scratch schema
  // so the read is shown to hold the rule on its own, for when branches may be private.
  await pool.query('ALTER TABLE stories DROP CONSTRAINT stories_branch_not_private');
  await pool.query('UPDATE stories SET owner_user_id = $1 WHERE id = $2', [owner.id, secret.id]);
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });

  const readerCookie = await login(base, { email: reader.email, password: 'secret' });
  const asReader = await getRail(base, parent.id, readerCookie);
  assert.deepEqual((asReader.body as Associations).branches.map((b) => b.id), [open.id]);
  assert.equal(asReader.text.includes('private line'), false);

  for (const who of [owner, admin]) {
    const cookie = await login(base, { email: who.email, password: 'secret' });
    const seen = await readAssociations(base, parent.id, cookie);
    assert.deepEqual(seen.branches.map((b) => b.id).sort(), [open.id, secret.id].sort());
  }
});

test('removed and hidden branches are left out for a reader; the admin sees a removed one with its note (NEWS-455)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const admin = await user(pool, 'admin');
  const parent = await hub(pool, 'Hub');
  const live = await branchOf(pool, parent.id, 'Live');
  const gone = await branchOf(pool, parent.id, 'Gone');
  const muted = await branchOf(pool, parent.id, 'Muted');
  await softRemove(pool, TEST_WRITER, 'story', gone.id, 'wrong story');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: muted.id }, 'hide');
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });

  const readerCookie = await login(base, { email: reader.email, password: 'secret' });
  assert.deepEqual((await readAssociations(base, parent.id, readerCookie)).branches.map((b) => b.id), [live.id]);

  const adminCookie = await login(base, { email: admin.email, password: 'secret' });
  const adminRail = await readAssociations(base, parent.id, adminCookie);
  assert.deepEqual(adminRail.branches.map((b) => b.id).sort(), [gone.id, live.id, muted.id].sort());
  const removed = adminRail.branches.find((b) => b.id === gone.id);
  assert.equal(typeof removed?.removed?.text, 'string');
  assert.equal(adminRail.branches.find((b) => b.id === live.id)?.removed, undefined);
});

test('the rail carries only the Breaking items about this story, under the dashboard rules (NEWS-455)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const admin = await user(pool, 'admin');
  const story = await hub(pool, 'This story');
  const other = await hub(pool, 'Other story');
  const mine = (id: string, extra = {}) =>
    createBreakingItem(pool, TEST_WRITER, {
      id,
      occurredAt: minutesAgo(30),
      headline: `H ${id}`,
      label: 'reported',
      storyId: story.id,
      ...extra,
    });
  await mine('b-live');
  await mine('b-old', { occurredAt: minutesAgo(25 * 60) });
  await mine('b-removed');
  await createBreakingItem(pool, TEST_WRITER, {
    id: 'b-other',
    occurredAt: minutesAgo(30),
    headline: 'Elsewhere',
    label: 'reported',
    storyId: other.id,
  });
  await createBreakingItem(pool, TEST_WRITER, {
    id: 'b-unlinked',
    occurredAt: minutesAgo(30),
    headline: 'Unlinked',
    label: 'reported',
  });
  await softRemove(pool, TEST_WRITER, 'breaking', 'b-removed', 'duplicate');
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });

  const readerCookie = await login(base, { email: reader.email, password: 'secret' });
  const asReader = await readAssociations(base, story.id, readerCookie);
  assert.deepEqual(asReader.breaking.map((item) => item.id), ['b-live']);
  assert.equal(asReader.breaking[0]?.storyId, story.id);

  const adminCookie = await login(base, { email: admin.email, password: 'secret' });
  const asAdmin = await readAssociations(base, story.id, adminCookie);
  assert.deepEqual(asAdmin.breaking.map((item) => item.id).sort(), ['b-live', 'b-removed']);
  assert.equal(asAdmin.breaking.find((item) => item.id === 'b-removed')?.removed?.text !== undefined, true);

  // The reader's own hide of this story takes its Breaking items out, as on the dashboard.
  await setFollowState(pool, reader.id, { kind: 'story', storyId: story.id }, 'hide');
  assert.deepEqual((await readAssociations(base, story.id, readerCookie)).breaking, []);
});

test('the rail carries the CFP items about this story, newest first, with removal stubs and the reader\'s hide (NEWS-442)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const story = await hub(pool, 'This story');
  const other = await hub(pool, 'Other story');
  const put = (id: string, roundupAt: string, storyId: string) =>
    createCfpRoundupItem(pool, TEST_WRITER, { id, roundupAt, title: `T ${id}`, url: null, storyId });
  await put('c-old', '2026-12-01T10:00:00Z', story.id);
  await put('c-new', '2026-12-02T10:00:00Z', story.id);
  await put('c-gone', '2026-12-01T20:00:00Z', story.id);
  await put('c-other', '2026-12-03T10:00:00Z', other.id);
  await softRemove(pool, TEST_WRITER, 'cfp_item', 'c-gone', 'duplicate');
  const base = await serve(t, { ingest: ingest(pool), accounts: createAccounts(pool, {}) });
  const cookie = await login(base, { email: reader.email, password: 'secret' });
  const rail = await readAssociations(base, story.id, cookie);
  assert.deepEqual(rail.cfp.map((item) => item.id), ['c-new', 'c-gone', 'c-old']);
  assert.equal(rail.cfp[0]?.storyId, story.id);
  assert.equal(typeof rail.cfp[1]?.removed?.text, 'string');

  await setFollowState(pool, reader.id, { kind: 'story', storyId: story.id }, 'hide');
  assert.deepEqual((await readAssociations(base, story.id, cookie)).cfp, []);
});

test('also-in lists other visible stories that share a tag, and drops hidden, private and removed ones (NEWS-455)', async (t) => {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const reader = await user(pool, 'reader');
  const admin = await user(pool, 'admin');
  const here = await hub(pool, 'Iran war');
  const shared = await hub(pool, "Israel's election");
  const alone = await hub(pool, 'Different tag');
  const muted = await hub(pool, 'Muted story');
  const personal = await hub(pool, 'Private story', { ownerUserId: owner.id });
  const removed = await hub(pool, 'Removed story');
  for (const story of [here, shared, muted, personal, removed]) {
    await createStoryTag(pool, TEST_WRITER, { storyId: story.id, slug: 'israel', name: 'Israel' });
  }
  await createStoryTag(pool, TEST_WRITER, { storyId: here.id, slug: 'nuclear', name: 'Nuclear' });
  await createStoryTag(pool, TEST_WRITER, { storyId: alone.id, slug: 'houthis', name: 'Houthis' });
  await softRemove(pool, TEST_WRITER, 'story', removed.id, 'wrong');
  await setFollowState(pool, reader.id, { kind: 'story', storyId: muted.id }, 'hide');
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });

  const readerCookie = await login(base, { email: reader.email, password: 'secret' });
  const asReader = await readAssociations(base, here.id, readerCookie);
  assert.deepEqual(asReader.alsoIn, [
    { tag: { slug: 'israel', name: 'Israel' }, stories: [{ id: shared.id, title: "Israel's election" }] },
  ]);

  const ownerCookie = await login(base, { email: owner.email, password: 'secret' });
  const asOwner = await readAssociations(base, here.id, ownerCookie);
  assert.deepEqual(asOwner.alsoIn[0]?.stories.map((s) => s.id).sort(), [personal.id, shared.id, muted.id].sort());

  const adminCookie = await login(base, { email: admin.email, password: 'secret' });
  const asAdmin = await readAssociations(base, here.id, adminCookie);
  const adminIds = asAdmin.alsoIn[0]?.stories.map((s) => s.id).sort();
  assert.deepEqual(adminIds, [muted.id, personal.id, removed.id, shared.id].sort());
  assert.equal(typeof asAdmin.alsoIn[0]?.stories.find((s) => s.id === removed.id)?.removed?.text, 'string');
});

test('also-in caps each tag at 5 stories in id order, and hidden, removed or private ones take no slot (NEWS-484)', async (t) => {
  const pool = await scratch(t);
  const reader = await user(pool, 'reader');
  const owner = await user(pool, 'owner');
  const admin = await user(pool, 'admin');
  const here = await hub(pool, 'This story');
  const others: StoryRecord[] = [];
  for (let n = 0; n < 9; n += 1) others.push(await hub(pool, `Other ${n}`));
  // '0-…' sorts before every random UUID, so the private story always holds the lowest id
  // and would take the reader's first slot if the cap ran before the visibility filter.
  const personal = await hub(pool, 'Someone else private', { ownerUserId: owner.id, id: '0-private' });
  others.push(personal);
  for (const story of [here, ...others]) {
    await createStoryTag(pool, TEST_WRITER, { storyId: story.id, slug: 'israel', name: 'Israel' });
  }
  // Code-point order, which the read's COLLATE "C" matches.
  const byId = [...others].sort((a, b) => (a.id < b.id ? -1 : 1));
  const shared = byId.filter((s) => s.id !== personal.id);
  // The two lowest shared ids are hidden / removed, and another reader's private story
  // sits somewhere in the list: none of them may use up the reader's slots.
  const hidden = shared[0]!;
  const gone = shared[1]!;
  await setFollowState(pool, reader.id, { kind: 'story', storyId: hidden.id }, 'hide');
  await softRemove(pool, TEST_WRITER, 'story', gone.id, 'wrong');
  const skipped = new Set([hidden.id, gone.id, personal.id]);
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, {}),
    operatorEmail: admin.email,
  });

  const readerCookie = await login(base, { email: reader.email, password: 'secret' });
  const asReader = await readAssociations(base, here.id, readerCookie);
  assert.deepEqual(
    asReader.alsoIn[0]?.stories.map((s) => s.id),
    byId.filter((s) => !skipped.has(s.id)).slice(0, 5).map((s) => s.id),
  );

  const adminCookie = await login(base, { email: admin.email, password: 'secret' });
  const asAdmin = await readAssociations(base, here.id, adminCookie);
  assert.deepEqual(
    asAdmin.alsoIn[0]?.stories.map((s) => s.id),
    byId.slice(0, 5).map((s) => s.id),
  );
});

test('a story with no tags, branches or Breaking items has empty associations (NEWS-455)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Quiet');
  const base = await serve(t, { ingest: ingest(pool) });
  const cookie = await login(base, { password: 'pw' });
  const rail = await readAssociations(base, story.id, cookie);
  assert.deepEqual([rail.branches, rail.breaking, rail.cfp, rail.alsoIn], [[], [], [], []]);
});

test('an item the site matched shows on the rail only when its kind is switched on (NEWS-534)', async (t) => {
  const pool = await scratch(t);
  const story = await hub(pool, 'Matched');
  const entryId = randomUUID();
  await pool.query(
    `INSERT INTO story_entries (id, story_id, occurred_at, occurred_precision, headline, label, written_by_agent_id)
     SELECT $1, id, now(), 'time', 'Update', 'reported', created_by_agent_id FROM stories WHERE id = $2`,
    [entryId, story.id],
  );
  await pool.query(
    `INSERT INTO cfp_roundup_items (id, roundup_at, title, written_by_agent_id)
     SELECT 'c1', now(), 'CFP', created_by_agent_id FROM stories WHERE id = $1`,
    [story.id],
  );
  await pool.query('CREATE TABLE item_story_links (kind text, item_id text, entry_id text, removed_at timestamptz)');
  await pool.query("INSERT INTO item_story_links VALUES ('cfp_item', 'c1', $1, NULL)", [entryId]);
  const shown = async (matchKinds?: string[]) => {
    const base = await serve(t, { ingest: ingest(pool), matchKinds });
    return (await readAssociations(base, story.id, await login(base, { password: 'pw' }))).cfp.map((item) => item.id);
  };
  assert.deepEqual(await shown(['cfp_item']), ['c1']);
  assert.deepEqual(await shown(), []);
});
