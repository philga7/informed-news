import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { createApp, type CreateAppDeps } from '../app.js';
import type { IngestConfig } from '../ingest/openIngest.js';
import {
  createStory,
  createStoryEntry,
  ensureDashboardSchema,
} from '../store/postgres/dashboardStore.js';
import { putEntry, putStory, readIngested } from '../store/postgres/ingestStore.js';
import { putArtifact } from '../store/postgres/artifactStore.js';
import { softRemove } from '../store/postgres/softRemove.js';
import { createUser, type UserRecord } from '../store/postgres/userStore.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_ID, TEST_WRITER, testPool } from '../testing/dashboardTestDb.js';

/** Writing a private story in the site (NEWS-343). */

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
  // Require the database, as the other store tests do. Do not skip the file.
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
  assert.equal(resp.status, 200, await resp.text());
  return resp.headers.getSetCookie().map((part) => part.split(';')[0] ?? '').join('; ');
}

function user(pool: Pool, name: string): Promise<UserRecord> {
  return createUser(pool, { email: `${name}-${randomUUID()}@example.com`, displayName: name, passwordHash });
}


async function send(
  base: string,
  method: string,
  path: string,
  cookie: string,
  json?: unknown,
): Promise<{ status: number; body: any }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  return { status: res.status, body: await res.json() };
}

type World = {
  pool: Pool;
  base: string;
  owner: UserRecord;
  other: UserRecord;
  admin: UserRecord;
  ownerCookie: string;
  otherCookie: string;
  adminCookie: string;
  passwordCookie: string;
};

async function world(t: TestContext): Promise<World> {
  const pool = await scratch(t);
  const owner = await user(pool, 'owner');
  const other = await user(pool, 'other');
  const admin = await user(pool, 'admin');
  await pool.query(`INSERT INTO categories (id, name, sort) VALUES ('courts', 'Courts', 1), ('economy', 'Economy', 2)`);
  const base = await serve(t, {
    ingest: ingest(pool),
    accounts: createAccounts(pool, { OPERATOR_EMAIL: admin.email }),
    operatorEmail: admin.email,
  });
  return {
    pool,
    base,
    owner,
    other,
    admin,
    ownerCookie: await login(base, { email: owner.email, password: 'secret' }),
    otherCookie: await login(base, { email: other.email, password: 'secret' }),
    adminCookie: await login(base, { email: admin.email, password: 'secret' }),
    // The MVP password alone: it resolves to the admin's account, and still cannot write.
    passwordCookie: await login(base, { password: 'pw' }),
  };
}

const NEW_STORY = { title: 'My filing watch', status: 'developing', nowSummary: 'Waiting on a ruling', categoryIds: ['courts'] };

function anEntry(over: Record<string, unknown> = {}) {
  return {
    occurredAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    precision: 'time',
    headline: 'A filing was submitted',
    label: 'reported',
    body: 'Details',
    changes: ['Filed', ''],
    tags: ['Court ruling', 'court ruling', ' '],
    sources: [{ url: 'https://www.example.com/a', label: '' }],
    ...over,
  };
}

test('POST /api/my-stories: the owner creates a private hub with a site-made id; they are its owner, creator and writer', async (t) => {
  const w = await world(t);
  const made = await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id as string;
  assert.match(id, /^[0-9a-f-]{36}$/);
  const row = (
    await w.pool.query(
      `SELECT role, hub_id, owner_user_id, created_by_user_id, written_by_user_id, created_by_agent_id,
              title, status, now_summary, now_updated_at
         FROM stories WHERE id = $1`,
      [id],
    )
  ).rows[0];
  assert.equal(row.role, 'hub');
  assert.equal(row.hub_id, null);
  assert.equal(row.owner_user_id, w.owner.id);
  assert.equal(row.created_by_user_id, w.owner.id);
  assert.equal(row.written_by_user_id, w.owner.id);
  assert.equal(row.created_by_agent_id, null);
  assert.equal(row.now_summary, 'Waiting on a ruling');
  assert.ok(row.now_updated_at instanceof Date);
  const read = await send(w.base, 'GET', `/api/my-stories/${id}`, w.ownerCookie);
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.story.categoryIds, ['courts']);
  // It shows as Mine for the owner on Stories, and private.
  const stories = await send(w.base, 'GET', '/api/stories', w.ownerCookie);
  const listed = stories.body.stories.find((s: { id: string }) => s.id === id);
  assert.equal(listed.private, true);
  assert.equal(listed.mine, true);
});

test('POST /api/my-stories: bad input is 422 with a reason; no branch can be made', async (t) => {
  const w = await world(t);
  const cases: Array<[unknown, RegExp]> = [
    [{ ...NEW_STORY, title: '  ' }, /title/],
    [{ ...NEW_STORY, status: 'ended' }, /status/],
    [{ ...NEW_STORY, categoryIds: ['nope'] }, /category nope does not exist/],
    [{ ...NEW_STORY, hubId: 'x' }, /unknown field hubId/],
    [{ ...NEW_STORY, title: 'x'.repeat(301) }, /title is longer than 300/],
    [{ ...NEW_STORY, nowSummary: 'x'.repeat(2001) }, /nowSummary is longer than 2000/],
    [{ ...NEW_STORY, ownerUserId: null }, /unknown field ownerUserId/],
    [[1], /must be an object/],
  ];
  for (const [json, message] of cases) {
    const res = await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, json);
    assert.equal(res.status, 422, JSON.stringify(json));
    assert.match(res.body.error, message);
  }
});

test('who may write: no account and the password-only sign-in are 403; signed out is 401', async (t) => {
  const w = await world(t);
  assert.equal((await send(w.base, 'POST', '/api/my-stories', '', NEW_STORY)).status, 401);
  const pw = await send(w.base, 'POST', '/api/my-stories', w.passwordCookie, NEW_STORY);
  assert.equal(pw.status, 403);
  assert.match(pw.body.error, /email sign-in/);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id;
  for (const [method, path, json] of [
    ['GET', `/api/my-stories/${id}`, undefined],
    ['PUT', `/api/my-stories/${id}`, NEW_STORY],
    ['POST', `/api/my-stories/${id}/entries`, anEntry()],
    ['POST', `/api/my-stories/${id}/remove`, { reason: 'x' }],
  ] as const) {
    assert.equal((await send(w.base, method, path, w.passwordCookie, json)).status, 403, `${method} ${path}`);
  }
  // An email sign-in by the admin is still refused here for another user's story.
  const asAdmin = await send(w.base, 'PUT', `/api/my-stories/${id}`, w.adminCookie, NEW_STORY);
  assert.equal(asAdmin.status, 403);
  assert.match(asAdmin.body.error, /only the owner/);
  // Another user does not learn it exists.
  for (const [method, path, json] of [
    ['GET', `/api/my-stories/${id}`, undefined],
    ['PUT', `/api/my-stories/${id}`, NEW_STORY],
    ['POST', `/api/my-stories/${id}/entries`, anEntry()],
    ['POST', `/api/my-stories/${id}/remove`, { reason: 'x' }],
  ] as const) {
    const res = await send(w.base, method, path, w.otherCookie, json);
    assert.equal(res.status, 404, `${method} ${path}`);
    assert.deepEqual(res.body, { ok: false, error: 'Story not found' });
  }
  assert.equal((await send(w.base, 'GET', '/api/my-stories/no-such', w.otherCookie)).status, 404);
});

test('a shared story, and a private story an agent created for this user, cannot be changed here', async (t) => {
  const w = await world(t);
  const shared = await createStory(w.pool, TEST_WRITER, { role: 'hub', hubId: null, title: 'Shared', status: 'active' });
  assert.equal((await send(w.base, 'PUT', `/api/my-stories/${shared.id}`, w.adminCookie, NEW_STORY)).status, 404);
  const byAgent = await createStory(w.pool, TEST_WRITER, {
    role: 'hub',
    hubId: null,
    title: 'Bot wrote it',
    status: 'active',
    ownerUserId: w.owner.id,
  });
  const res = await send(w.base, 'POST', `/api/my-stories/${byAgent.id}/entries`, w.ownerCookie, anEntry());
  assert.equal(res.status, 403);
  assert.match(res.body.error, /agent wrote this story/);
});

test('entries: add, correct, remove with a reason; entries are never edited', async (t) => {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const added = await send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, anEntry());
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const entryId = added.body.id as string;
  const stored = (
    await w.pool.query('SELECT written_by_user_id, body, changes FROM story_entries WHERE id = $1', [entryId])
  ).rows[0];
  assert.equal(stored.written_by_user_id, w.owner.id);
  const sources = (await w.pool.query('SELECT url, label FROM story_entry_sources WHERE entry_id = $1', [entryId])).rows;
  assert.deepEqual(sources, [{ url: 'https://www.example.com/a', label: 'example.com' }]);
  const tags = (
    await w.pool.query(
      'SELECT t.slug, t.name FROM entry_tags et JOIN story_tags t ON t.id = et.tag_id WHERE et.entry_id = $1',
      [entryId],
    )
  ).rows;
  assert.deepEqual(tags, [{ slug: 'court-ruling', name: 'Court ruling' }]);

  // A correction is a new entry pointing at the old one.
  const fix = await send(
    w.base,
    'POST',
    `/api/my-stories/${id}/entries`,
    w.ownerCookie,
    anEntry({ headline: 'A filing was submitted on Monday', corrects: entryId }),
  );
  assert.equal(fix.status, 201, JSON.stringify(fix.body));
  const again = await send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, anEntry({ corrects: entryId }));
  assert.equal(again.status, 422);
  assert.match(again.body.error, /already corrected/);
  const timeline = await send(w.base, 'GET', `/api/stories/${id}/timeline`, w.ownerCookie);
  assert.equal(timeline.status, 200);
  assert.equal(timeline.body.writable, true);
  for (const cookie of [w.adminCookie, w.passwordCookie]) {
    assert.equal((await send(w.base, 'GET', `/api/stories/${id}/timeline`, cookie)).body.writable, false);
  }
  const original = timeline.body.entries.find((e: { id: string }) => e.id === entryId);
  assert.equal(original.correctedBy, fix.body.id);

  // Remove needs a reason, and keeps the first one.
  const noReason = await send(w.base, 'POST', `/api/my-stories/${id}/entries/${entryId}/remove`, w.ownerCookie, { reason: ' ' });
  assert.equal(noReason.status, 422);
  const removed = await send(w.base, 'POST', `/api/my-stories/${id}/entries/${entryId}/remove`, w.ownerCookie, {
    reason: 'Posted twice',
  });
  assert.deepEqual(removed.body, { ok: true, id: entryId, outcome: 'removed' });
  const twice = await send(w.base, 'POST', `/api/my-stories/${id}/entries/${entryId}/remove`, w.ownerCookie, {
    reason: 'Other',
  });
  assert.equal(twice.body.outcome, 'unchanged');
  // An entry of another story is not found through this story.
  const otherStory = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id;
  const wrong = await send(w.base, 'POST', `/api/my-stories/${otherStory}/entries/${entryId}/remove`, w.ownerCookie, {
    reason: 'x',
  });
  assert.equal(wrong.status, 404);
  // There is no route that edits an entry.
  const edit = await fetch(`${w.base}/api/my-stories/${id}/entries/${entryId}`, {
    method: 'PUT',
    headers: { cookie: w.ownerCookie },
  });
  assert.equal(edit.status, 404);
});

async function artifact(pool: Pool, id: string, title: string): Promise<void> {
  await putArtifact(pool, TEST_WRITER, {
    id,
    type: 'filing',
    title,
    issuer: 'District Court',
    url: `https://court.example/${id}`,
  });
}

/** An entry already holding artifacts, written by the story's owner. The route cannot attach a new one. */
async function entryWith(w: World, storyId: string, artifactIds: string[]): Promise<string> {
  const id = randomUUID();
  await putEntry(w.pool, { userId: w.owner.id }, {
    id,
    storyId,
    occurredAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    precision: 'time',
    headline: 'With records',
    label: 'official',
    sources: [],
    artifactIds,
  });
  return id;
}

async function artifactWorld(t: TestContext) {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const post = (over: Record<string, unknown>) =>
    send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, anEntry(over));
  const count = async () => (await w.pool.query('SELECT count(*)::int AS n FROM story_entries')).rows[0].n as number;
  return { w, id, post, count };
}

test('entries: artifactIds keeps a correction its artifacts, in order, and leaving one out drops it (NEWS-517)', async (t) => {
  const { w, id, post } = await artifactWorld(t);
  await artifact(w.pool, 'art:b', 'Complaint');
  await artifact(w.pool, 'art:a', 'Answer');
  const shown = async (entryId: string) => {
    const timeline = await send(w.base, 'GET', `/api/stories/${id}/timeline`, w.ownerCookie);
    const entry = timeline.body.entries.find((e: { id: string }) => e.id === entryId);
    return (entry.artifacts ?? []).map((a: { id: string }) => a.id);
  };
  const first = await entryWith(w, id, ['art:b', 'art:a']);
  const fix = await post({ artifactIds: ['art:b', 'art:a'], corrects: first });
  assert.equal(fix.status, 201, JSON.stringify(fix.body));
  assert.deepEqual(await shown(fix.body.id), ['art:b', 'art:a']);

  const second = await entryWith(w, id, ['art:b', 'art:a']);
  const left = await post({ artifactIds: ['art:a'], corrects: second });
  assert.equal(left.status, 201, JSON.stringify(left.body));
  assert.deepEqual(await shown(left.body.id), ['art:a']);
});

test('entries: artifactIds takes only the corrected entry\'s own artifacts (NEWS-517)', async (t) => {
  const { w, id, post, count } = await artifactWorld(t);
  await artifact(w.pool, 'art:kept', 'Complaint');
  await artifact(w.pool, 'art:elsewhere', 'Another story record');
  await artifact(w.pool, 'art:gone', 'Withdrawn order');
  const old = await entryWith(w, id, ['art:kept']);
  const otherStory = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const foreign = await entryWith(w, otherStory, ['art:elsewhere', 'art:gone']);
  await softRemove(w.pool, TEST_WRITER, 'artifact', 'art:gone', 'wrong');
  const before = await count();

  // Not on the old entry, unknown, removed elsewhere, on no correction, and through another story's entry.
  for (const over of [
    { artifactIds: ['art:elsewhere'], corrects: old },
    { artifactIds: ['art:none'], corrects: old },
    { artifactIds: ['art:gone'], corrects: old },
    { artifactIds: ['art:kept'] },
    { artifactIds: ['art:elsewhere'], corrects: foreign },
  ]) {
    const refused = await post(over);
    assert.equal(refused.status, 422, JSON.stringify(over));
    assert.equal(refused.body.error, 'only the artifacts of the entry you are correcting can be kept', JSON.stringify(over));
  }
  assert.equal(await count(), before);
});

test('entries: a bad artifactIds is 422 and nothing is stored (NEWS-517)', async (t) => {
  const { w, id, post, count } = await artifactWorld(t);
  await artifact(w.pool, 'art:kept', 'Complaint');
  await artifact(w.pool, 'art:gone', 'Withdrawn order');
  const old = await entryWith(w, id, ['art:kept', 'art:gone']);
  // Its writer removes it while the correction is being typed.
  await softRemove(w.pool, TEST_WRITER, 'artifact', 'art:gone', 'wrong');

  const removed = await post({ artifactIds: ['art:kept', 'art:gone'], corrects: old });
  assert.equal(removed.status, 422);
  // The answer names the id, never the title: the timeline does not show a removed record's.
  assert.deepEqual(removed.body, {
    ok: false,
    error: 'An artifact of this entry has been removed. Remove it from this correction and save again.',
    artifactId: 'art:gone',
  });

  const unreadable = await post({ artifactIds: ['art:kept'], corrects: 'nul\u0000' });
  assert.equal(unreadable.status, 422, 'a corrects the database cannot hold');

  const repeated = await post({
    artifactIds: ['art:kept'],
    corrects: old,
    sources: [{ url: 'https://court.example/art:kept/', label: 'Court' }],
  });
  assert.equal(repeated.status, 422);
  assert.equal(
    repeated.body.error,
    "A source has the same link as one of this entry's artifacts. Leave one of them out.",
  );

  for (const artifactIds of ['art:kept', [1], ['art:kept', 'art:kept']]) {
    assert.equal((await post({ artifactIds, corrects: old })).status, 422, JSON.stringify(artifactIds));
  }
  assert.equal(await count(), 1);

  // Leaving the removed one out lets it save.
  assert.equal((await post({ artifactIds: ['art:kept'], corrects: old })).status, 201);
});

test('entries: bad input is 422, and a source must be an http or https link', async (t) => {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [anEntry({ headline: '' }), /headline/],
    [anEntry({ label: 'debunked' }), /unexpected label/],
    [anEntry({ occurredAt: '2026-12-08T10:00:00' }), /zone offset/],
    [anEntry({ sources: [{ url: 'javascript:alert(1)', label: 'x' }] }), /http or https/],
    [anEntry({ sources: [{ url: 'not a link' }] }), /http or https/],
    [anEntry({ headline: 'x'.repeat(201) }), /longer than 200/],
    [anEntry({ id: 'mine' }), /unknown field id/],
    [anEntry({ corrects: 'no-such' }), /does not exist/],
  ];
  for (const [json, message] of cases) {
    const res = await send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, json);
    assert.equal(res.status, 422, `${JSON.stringify(json).slice(0, 80)} → ${res.body.error}`);
    assert.match(res.body.error, message);
  }
});

test('entries: a tag over 200 characters is 422 in plain words, and nothing is stored (NEWS-500)', async (t) => {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const path = `/api/my-stories/${id}/entries`;
  const long = await send(w.base, 'POST', path, w.ownerCookie, anEntry({ tags: ['a'.repeat(201)] }));
  assert.deepEqual([long.status, long.body], [422, { ok: false, error: 'a tag is longer than 200 characters' }]);
  assert.equal((await w.pool.query('SELECT 1 FROM story_entries WHERE story_id = $1', [id])).rowCount, 0);
  assert.equal((await send(w.base, 'POST', path, w.ownerCookie, anEntry({ tags: ['a'.repeat(200)] }))).status, 201);
});

test('entries: the future-time rule (DECISIONS 2026-12-08) applies to typed dates', async (t) => {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const ahead = await send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, anEntry({
    occurredAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  }));
  assert.equal(ahead.status, 422);
  assert.match(ahead.body.error, /more than 2 minutes after/);
  const today = new Date().toISOString().slice(0, 10);
  const day = await send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, anEntry({ occurredAt: today, precision: 'day' }));
  assert.equal(day.status, 201, JSON.stringify(day.body));
});

/** A day-only entry for tomorrow's UTC date: a writer's "today" in a zone ahead of UTC, still after the server's now. */
function dayAhead(over: Record<string, unknown> = {}) {
  const at = new Date();
  at.setUTCDate(at.getUTCDate() + 1);
  return anEntry({ occurredAt: at.toISOString().slice(0, 10), precision: 'day', headline: 'Dated ahead', ...over });
}

test('timeline ?ahead=1: only the writer, or the admin on a shared story, gets entries dated ahead; anyone else gets the normal answer (NEWS-361)', async (t) => {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const past = (await send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, anEntry())).body.id as string;
  // Whole answers are compared, headers that depend on the body included.
  const raw = async (path: string, cookie: string) => {
    const res = await fetch(`${w.base}${path}`, { headers: cookie ? { cookie } : {} });
    return { status: res.status, cache: res.headers.get('cache-control'), etag: res.headers.get('etag'), text: await res.text() };
  };
  const url = `/api/stories/${id}/timeline`;
  const before = await raw(url, w.ownerCookie);
  const saved = await send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, dayAhead());
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const ahead = saved.body.id as string;

  // The writer asks: newest first, so the entry dated ahead leads.
  const asked = await send(w.base, 'GET', `${url}?ahead=1`, w.ownerCookie);
  assert.deepEqual(asked.body.entries.map((e: { id: string }) => e.id), [ahead, past]);
  assert.equal((await raw(`${url}?ahead=1`, w.ownerCookie)).cache, 'private, no-store');

  // The writer does not ask, or asks some other way: exactly what it was before the entry.
  for (const query of ['', '?ahead=0', '?ahead=', '?ahead=true', '?ahead=1&ahead=1', '?ahead[]=1']) {
    assert.deepEqual(await raw(`${url}${query}`, w.ownerCookie), before, query);
  }

  // The admin, the password-only sign-in, another user and signed out: no difference at all.
  for (const cookie of [w.adminCookie, w.passwordCookie, w.otherCookie, '']) {
    const normal = await raw(url, cookie);
    assert.deepEqual(await raw(`${url}?ahead=1`, cookie), normal);
    assert.equal(normal.text.includes(ahead), false);
    assert.equal(normal.text.includes('Dated ahead'), false);
  }

  // A shared story: a reader who asks gets no entry dated ahead. The admin, who edits it (NEWS-522), does.
  const shared = await createStory(w.pool, TEST_WRITER, {
    role: 'hub', hubId: null, title: 'Shared', status: 'developing', ownerUserId: null,
  });
  // A private story an agent wrote for the owner: they can read it, not write it.
  const byAgent = await createStory(w.pool, TEST_WRITER, {
    role: 'hub', hubId: null, title: 'By an agent', status: 'developing', ownerUserId: w.owner.id,
  });
  for (const storyId of [shared.id, byAgent.id]) {
    await createStoryEntry(w.pool, TEST_WRITER, {
      storyId, occurredAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(), precision: 'time',
      headline: 'Dated ahead', label: 'reported', sources: [],
    });
    for (const cookie of [w.ownerCookie, w.otherCookie, w.passwordCookie, w.adminCookie]) {
      const normal = await raw(`/api/stories/${storyId}/timeline`, cookie);
      assert.equal(normal.text.includes('Dated ahead'), false);
      const askedFor = await raw(`/api/stories/${storyId}/timeline?ahead=1`, cookie);
      if (cookie === w.adminCookie && storyId === shared.id) assert.equal(askedFor.text.includes('Dated ahead'), true);
      else assert.deepEqual(askedFor, normal);
    }
  }

  // The admin's own story: the password-only sign-in is the same account, and still may not write it.
  const own = (await send(w.base, 'POST', '/api/my-stories', w.adminCookie, NEW_STORY)).body.id as string;
  assert.equal((await send(w.base, 'POST', `/api/my-stories/${own}/entries`, w.adminCookie, dayAhead())).status, 201);
  const ownUrl = `/api/stories/${own}/timeline`;
  assert.equal((await send(w.base, 'GET', `${ownUrl}?ahead=1`, w.adminCookie)).body.entries.length, 1);
  const byPassword = await raw(`${ownUrl}?ahead=1`, w.passwordCookie);
  assert.equal(byPassword.status, 200);
  assert.deepEqual(JSON.parse(byPassword.text).entries, []);
  assert.deepEqual(byPassword, await raw(ownUrl, w.passwordCookie));
});

test('an entry dated ahead can be corrected and removed; the other reads never count it (NEWS-361)', async (t) => {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const entries = `/api/my-stories/${id}/entries`;
  const past = (await send(w.base, 'POST', entries, w.ownerCookie, anEntry())).body.id as string;
  const follow = await send(w.base, 'PUT', `/api/stories/${id}/follow-state`, w.ownerCookie, { state: 'follow' });
  assert.equal(follow.status, 200);
  const others = async () => {
    const dash = await send(w.base, 'GET', '/api/dashboard', w.ownerCookie);
    const stories = await send(w.base, 'GET', '/api/stories', w.ownerCookie);
    const row = (body: { developing?: { id: string }[]; stories?: { id: string }[] }) =>
      [...(body.developing ?? []), ...(body.stories ?? [])].find((s) => s.id === id);
    assert.ok(row(dash.body) && row(stories.body));
    return {
      home: row(dash.body),
      stories: row(stories.body),
      rail: (await send(w.base, 'GET', `/api/stories/${id}/rail`, w.ownerCookie)).body,
      updates: (await send(w.base, 'GET', '/api/dashboard/updates', w.ownerCookie)).body,
      timeline: (await send(w.base, 'GET', `/api/stories/${id}/timeline`, w.ownerCookie)).body,
      markers: (await w.pool.query('SELECT * FROM read_markers ORDER BY 1')).rows,
    };
  };
  const before = await others();
  const asked = async () => (await send(w.base, 'GET', `/api/stories/${id}/timeline?ahead=1`, w.ownerCookie)).body.entries;

  const ahead = (await send(w.base, 'POST', entries, w.ownerCookie, dayAhead())).body.id as string;
  // A correction of an entry dated ahead, itself dated ahead.
  const fix = (await send(w.base, 'POST', entries, w.ownerCookie, dayAhead({ headline: 'Fixed ahead', corrects: ahead }))).body.id as string;
  // A correction dated ahead of an entry that shows now.
  const fixPast = (await send(w.base, 'POST', entries, w.ownerCookie, dayAhead({ headline: 'Fixed past', corrects: past }))).body.id as string;
  const rows = await asked();
  const byId = (key: string) => rows.find((e: { id: string }) => e.id === key);
  assert.equal(rows.length, 4);
  assert.equal(rows[3].id, past);
  assert.equal(byId(ahead).correctedBy, fix);
  assert.equal(byId(fix).corrects, ahead);
  assert.equal(byId(past).correctedBy, fixPast);
  // Every other read, the normal timeline's `correctedBy` included, is as it was.
  assert.deepEqual(await others(), before);

  const removed = await send(w.base, 'POST', `${entries}/${ahead}/remove`, w.ownerCookie, { reason: 'Wrong day' });
  assert.deepEqual(removed.body, { ok: true, id: ahead, outcome: 'removed' });
  const stub = (await asked()).find((e: { id: string }) => e.id === ahead);
  assert.deepEqual(Object.keys(stub).sort(), ['id', 'removed', 'text']);
  assert.match(stub.text, /Wrong day/);
  assert.deepEqual(await others(), before);
});

test('edit details: title, status, summary and categories, with a category taken off; other fields kept', async (t) => {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const before = (await w.pool.query('SELECT now_updated_at FROM stories WHERE id = $1', [id])).rows[0].now_updated_at;
  const same = await send(w.base, 'PUT', `/api/my-stories/${id}`, w.ownerCookie, { ...NEW_STORY, nowSummary: ' Waiting on a ruling ' });
  assert.equal(same.body.outcome, 'unchanged');
  const edited = await send(w.base, 'PUT', `/api/my-stories/${id}`, w.ownerCookie, {
    title: 'Renamed',
    status: 'waiting',
    nowSummary: 'Ruling expected Friday',
    categoryIds: ['economy'],
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.outcome, 'updated');
  const read = await send(w.base, 'GET', `/api/my-stories/${id}`, w.ownerCookie);
  assert.equal(read.body.story.title, 'Renamed');
  assert.equal(read.body.story.status, 'waiting');
  assert.deepEqual(read.body.story.categoryIds, ['economy']);
  const row = (await w.pool.query('SELECT owner_user_id, role, now_updated_at FROM stories WHERE id = $1', [id])).rows[0];
  assert.equal(row.owner_user_id, w.owner.id);
  assert.equal(row.role, 'hub');
  assert.ok(row.now_updated_at > before);
  const cleared = await send(w.base, 'PUT', `/api/my-stories/${id}`, w.ownerCookie, { title: 'Renamed', status: 'waiting' });
  assert.equal(cleared.status, 200);
  assert.deepEqual((await send(w.base, 'GET', `/api/my-stories/${id}`, w.ownerCookie)).body.story.categoryIds, []);
});

test('remove story: a soft remove with a reason; then every write is refused and others see nothing', async (t) => {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  assert.equal((await send(w.base, 'POST', `/api/my-stories/${id}/remove`, w.ownerCookie, {})).status, 422);
  const removed = await send(w.base, 'POST', `/api/my-stories/${id}/remove`, w.ownerCookie, { reason: 'Not needed' });
  assert.deepEqual(removed.body, { ok: true, id, outcome: 'removed' });
  const write = await send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, anEntry());
  assert.equal(write.status, 422);
  assert.match(write.body.error, /is removed/);
  assert.equal((await send(w.base, 'PUT', `/api/my-stories/${id}`, w.ownerCookie, NEW_STORY)).status, 422);
  // The check is also made under the row lock, for an edit that races the remove.
  await assert.rejects(
    putStory(w.pool, { userId: w.owner.id }, { id, role: 'hub', title: 'Late edit', status: 'active', ownerUserId: w.owner.id, refuseRemoved: true }),
    /is removed/,
  );
  assert.equal((await send(w.base, 'GET', `/api/my-stories/${id}`, w.ownerCookie)).status, 404);
  const stored = (await w.pool.query('SELECT removed_reason, removed_by_user_id FROM stories WHERE id = $1', [id])).rows[0];
  assert.deepEqual(stored, { removed_reason: 'Not needed', removed_by_user_id: w.owner.id });
});

test('private stays private: owner and admin see it on every read; another user and agents get nothing', async (t) => {
  const w = await world(t);
  const id = (await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY)).body.id as string;
  const entryId = (await send(w.base, 'POST', `/api/my-stories/${id}/entries`, w.ownerCookie, anEntry())).body.id;
  const listed = async (cookie: string) => {
    const dash = await send(w.base, 'GET', '/api/dashboard', cookie);
    const stories = await send(w.base, 'GET', '/api/stories', cookie);
    const sources = await send(w.base, 'GET', '/api/sources?range=all', cookie);
    return {
      dashboard: [...dash.body.developing, ...dash.body.quiet].some((s: { id: string }) => s.id === id),
      stories: stories.body.stories.some((s: { id: string }) => s.id === id),
      sources: JSON.stringify(sources.body).includes(id),
      timeline: (await send(w.base, 'GET', `/api/stories/${id}/timeline`, cookie)).status,
      rail: (await send(w.base, 'GET', `/api/stories/${id}/rail`, cookie)).status,
    };
  };
  assert.deepEqual(await listed(w.ownerCookie), { dashboard: true, stories: true, sources: true, timeline: 200, rail: 200 });
  assert.deepEqual(await listed(w.adminCookie), { dashboard: true, stories: true, sources: true, timeline: 200, rail: 200 });
  assert.deepEqual(await listed(w.otherCookie), { dashboard: false, stories: false, sources: false, timeline: 404, rail: 404 });
  // The admin sees it, but it is not "Mine" for them.
  const adminRow = (await send(w.base, 'GET', '/api/stories', w.adminCookie)).body.stories.find(
    (s: { id: string }) => s.id === id,
  );
  assert.equal(adminRow.mine, false);

  // Agents: no read-back, no post, no entry, no correction, no remove.
  const reader = { agentId: TEST_AGENT_ID };
  assert.equal(await readIngested(w.pool, 'story', id, reader), null);
  assert.equal(await readIngested(w.pool, 'entry', entryId, reader), null);
  await assert.rejects(
    putStory(w.pool, TEST_WRITER, { id, role: 'hub', title: 'Taken over', status: 'active', ownerUserId: null }),
    /is taken/,
  );
  await assert.rejects(
    putEntry(w.pool, TEST_WRITER, {
      id: randomUUID(),
      storyId: id,
      occurredAt: new Date().toISOString(),
      precision: 'time',
      headline: 'x',
      label: 'reported',
      sources: [],
    }),
    /does not exist/,
  );
  await assert.rejects(
    putEntry(w.pool, TEST_WRITER, {
      id: randomUUID(),
      storyId: id,
      occurredAt: new Date().toISOString(),
      precision: 'time',
      headline: 'x',
      label: 'reported',
      sources: [],
      corrects: entryId,
    }),
    /does not exist/,
  );
  await assert.rejects(softRemove(w.pool, TEST_WRITER, 'story', id, 'r'), /no story with this id/);
  await assert.rejects(softRemove(w.pool, TEST_WRITER, 'entry', entryId, 'r'), /no entry with this id/);
});

test('GET /api/me says passwordOnly for the password-only sign-in, and an email sign-in clears it', async (t) => {
  const w = await world(t);
  const pw = await send(w.base, 'GET', '/api/me', w.passwordCookie);
  assert.equal(pw.body.passwordOnly, true);
  assert.equal(pw.body.user.id, w.admin.id);
  const email = await send(w.base, 'GET', '/api/me', w.adminCookie);
  assert.equal(email.body.passwordOnly, undefined);
});

test('a reader cannot close a private story from the site; one the operator closed stays closed on edit (NEWS-404)', async (t) => {
  const w = await world(t);
  const refused = await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, { ...NEW_STORY, status: 'closed' });
  assert.equal(refused.status, 422);
  assert.match(String(refused.body.error), /closed by its agent or the operator/);

  const made = await send(w.base, 'POST', '/api/my-stories', w.ownerCookie, NEW_STORY);
  const id = made.body.id as string;
  const close = await send(w.base, 'PUT', `/api/my-stories/${id}`, w.ownerCookie, { ...NEW_STORY, status: 'closed' });
  assert.equal(close.status, 422);

  await w.pool.query(`UPDATE stories SET status = 'closed' WHERE id = $1`, [id]);
  const edit = await send(w.base, 'PUT', `/api/my-stories/${id}`, w.ownerCookie, {
    ...NEW_STORY,
    status: 'closed',
    title: 'My filing watch, done',
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  const row = (await w.pool.query(`SELECT status, title, closed_at IS NOT NULL AS dated FROM stories WHERE id = $1`, [id])).rows[0];
  assert.deepEqual(row, { status: 'closed', title: 'My filing watch, done', dated: true });
  const read = await send(w.base, 'GET', `/api/my-stories/${id}`, w.ownerCookie);
  assert.equal(read.body.story.status, 'closed');
});
