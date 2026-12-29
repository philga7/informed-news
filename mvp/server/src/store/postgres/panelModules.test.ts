import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { ensureTestAgent, TEST_AGENT_ID, TEST_WRITER, testPool } from '../../testing/dashboardTestDb.js';
import { ensureDashboardSchema } from './dashboardStore.js';
import {
  putEntry,
  putStory,
  readIngested,
  type IngestedStory,
  type StoryPost,
} from './ingestStore.js';
import { softRemove } from './softRemove.js';
import { DashboardStoreError } from './storeSupport.js';

// Story module kinds in the ingest contract (NEWS-454).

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
const hub = (over: Partial<StoryPost> = {}): StoryPost => ({
  id: uid('story'),
  role: 'hub',
  title: 'Hub',
  status: 'developing',
  ...over,
});
const panel = (kind: string, payload: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id: uid('panel'),
  kind,
  title: kind,
  payload: payload as never,
  ...extra,
});

async function invalid(run: Promise<unknown>, message: RegExp): Promise<void> {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof DashboardStoreError, String(error));
    assert.equal(error.reason, 'invalid', error.message);
    assert.match(error.message, message);
    return true;
  });
}

const text = (n: number) => 'x'.repeat(n);

test('each kind accepts a good payload, stores it as sent and reads it back', async (t) => {
  const pool = store(t);
  const post = hub({
    panels: [
      panel('fronts', { rows: [{ front: 'Gulf', summary: 'Attacks intercepted', label: 'Gulf front' }] }),
      panel('claims', { rows: [{ claim: 'Stolen', who: 'Likud', date: '2026-11-12', label: 'claim_no_new_evidence' }] }),
      panel('figures', { rows: [{ row: 'US deaths', value: '23', source: 'DCAS', asOf: '2026-10-30' }] }),
      panel('actors', { rows: [{ group: 'Gulf states', names: ['Kuwait', 'Bahrain'] }] }),
      panel('watch', { items: ['A date', 'A draft'] }),
    ],
  });
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'created');
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'unchanged');
  const read = (await readIngested(pool, 'story', post.id, { agentId: TEST_AGENT_ID })) as IngestedStory;
  assert.equal(read.panels.length, 5);
  assert.deepEqual(read.panels.find((p) => p.kind === 'watch')?.payload, { items: ['A date', 'A draft'] });
  assert.ok(read.panels.every((p) => p.lead === undefined));
});

test('limits: rows, watch items, names, text length and size are 422 naming the field', async (t) => {
  const pool = store(t);
  const front = { front: 'F', summary: 'S' };
  const send = (p: ReturnType<typeof panel>) => putStory(pool, TEST_WRITER, hub({ panels: [p] }));
  assert.equal((await send(panel('fronts', { rows: Array(30).fill(front) }))).outcome, 'created');
  await invalid(send(panel('fronts', { rows: Array(31).fill(front) })), /payload\.rows must hold 1 to 30/);
  await invalid(send(panel('fronts', { rows: [] })), /payload\.rows must hold 1 to 30/);
  await invalid(send(panel('claims', { rows: Array(31).fill({}) })), /payload\.rows must hold 1 to 30/);
  await invalid(send(panel('figures', { rows: Array(31).fill({}) })), /payload\.rows must hold 1 to 30/);
  await invalid(send(panel('actors', { rows: Array(31).fill({}) })), /payload\.rows must hold 1 to 30/);
  assert.equal((await send(panel('watch', { items: Array(20).fill('x') }))).outcome, 'created');
  await invalid(send(panel('watch', { items: Array(21).fill('x') })), /payload\.items must hold 1 to 20/);
  assert.equal((await send(panel('fronts', { rows: [{ front: text(500), summary: text(500) }] }))).outcome, 'created');
  await invalid(send(panel('fronts', { rows: [{ front: 'F', summary: text(501) }] })), /payload\.rows\[0\]\.summary is longer than 500/);
  await invalid(send(panel('fronts', { rows: [{ front: text(501), summary: 'S' }] })), /rows\[0\]\.front is longer than 500/);
  await invalid(send(panel('fronts', { rows: [{ front: 'F', summary: 'S', label: text(501) }] })), /rows\[0\]\.label is longer/);
  await invalid(send(panel('watch', { items: [text(501)] })), /payload\.items\[0\] is longer than 500/);
  await invalid(send(panel('actors', { rows: [{ group: 'G', names: [text(501)] }] })), /names\[0\] is longer than 500/);
  await invalid(send(panel('figures', { rows: [{ row: 'r', value: text(501), source: 's', asOf: '2026-01-01' }] })), /rows\[0\]\.value is longer/);
  await invalid(
    send(panel('figures', { rows: Array(30).fill({ row: text(500), value: text(500), source: text(500), asOf: '2026-01-01' }) })),
    /larger than 32768 bytes/,
  );
});

test('shape: missing fields, unknown fields, non-dates and a payload key named lead are 422', async (t) => {
  const pool = store(t);
  const send = (p: ReturnType<typeof panel>) => putStory(pool, TEST_WRITER, hub({ panels: [p] }));
  await invalid(send(panel('fronts', { rows: [{ front: 'F' }] })), /rows\[0\]\.summary must be text/);
  await invalid(send(panel('fronts', { rows: [{ front: 'F', summary: 'S', extra: 1 }] })), /unknown field extra/);
  await invalid(send(panel('fronts', { rows: [{ front: 'F', summary: 'S' }], more: 1 })), /unknown field more/);
  await invalid(send(panel('fronts', { rows: [{ front: 'F', summary: 'S' }], lead: true })), /payload.lead is reserved/);
  await invalid(send(panel('claims', { rows: [{ claim: 'C', who: 'W', date: 'Nov 12', label: 'reported' }] })), /rows\[0\]\.date/);
  await invalid(send(panel('claims', { rows: [{ claim: 'C', who: 'W', label: 'reported' }] })), /rows\[0\]\.date must be text/);
  await invalid(send(panel('figures', { rows: [{ row: 'r', value: 'v', source: 's', asOf: 'soon' }] })), /rows\[0\]\.asOf/);
  await invalid(send(panel('actors', { rows: [{ group: 'G', names: [] }] })), /names must hold 1 to 30/);
  await invalid(send(panel('watch', { items: ['ok', ''] })), /payload\.items\[1\] must be text/);
});

test('figures: a link and a freshness limit are optional, kept as sent, and checked (NEWS-532)', async (t) => {
  const pool = store(t);
  const row = { row: 'r', value: 'v', source: 's', asOf: '2026-01-01' };
  const rows = [row, { ...row, row: 'q', url: 'https://www.example.gov/report', staleAfterDays: 14, note: 'A notice.' }];
  const post = hub({ panels: [panel('figures', { rows })] });
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'created');
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'unchanged');
  const read = (await readIngested(pool, 'story', post.id, { agentId: TEST_AGENT_ID })) as IngestedStory;
  assert.deepEqual(read.panels[0]?.payload, { rows });
  const send = (extra: Record<string, unknown>) =>
    putStory(pool, TEST_WRITER, hub({ panels: [panel('figures', { rows: [{ ...row, ...extra }] })] }));
  await invalid(send({ url: 'ftp://x' }), /payload\.rows\[0\]\.url must start with http:\/\/ or https:\/\//);
  await invalid(send({ url: `https://${text(500)}` }), /payload\.rows\[0\]\.url is longer than 500/);
  await invalid(send({ note: text(501) }), /payload\.rows\[0\]\.note/);
  await invalid(send({ staleAfterDays: 0 }), /payload\.rows\[0\]\.staleAfterDays must be a whole number from 1 to 730/);
  await invalid(send({ staleAfterDays: 2.5 }), /payload\.rows\[0\]\.staleAfterDays must be a whole number from 1 to 730/);
});

test('claims: a label outside the eight is 422; each of the eight is accepted', async (t) => {
  const pool = store(t);
  const labels = ['official_ruling', 'official', 'on_record', 'reported', 'working', 'single_outlet', 'claim_no_new_evidence', 'claim_no_evidence_shown'];
  const row = (label: string) => ({ claim: 'C', who: 'W', date: '2026-11-12', label });
  const send = (label: string) => putStory(pool, TEST_WRITER, hub({ panels: [panel('claims', { rows: [row(label)] })] }));
  for (const label of labels) assert.equal((await send(label)).outcome, 'created');
  await invalid(send('rumor'), /rows\[0\]\.label must be one of official_ruling/);
  await invalid(send('Reported'), /rows\[0\]\.label must be one of/);
});

test('fronts: a branch id must be a branch of this story', async (t) => {
  const pool = store(t);
  const owner = hub();
  await putStory(pool, TEST_WRITER, owner);
  const branch = { id: uid('branch'), role: 'branch' as const, hubId: owner.id, title: 'Branch', status: 'developing' as const };
  await putStory(pool, TEST_WRITER, branch);
  const otherHub = hub();
  await putStory(pool, TEST_WRITER, otherHub);
  const foreign = { id: uid('branch'), role: 'branch' as const, hubId: otherHub.id, title: 'Other', status: 'developing' as const };
  await putStory(pool, TEST_WRITER, foreign);
  const post = (branchId?: string) => ({
    ...owner,
    panels: [panel('fronts', { rows: [{ front: 'F', summary: 'S', ...(branchId ? { branchId } : {}) }] }, { id: 'p' + owner.id })],
  });
  assert.equal((await putStory(pool, TEST_WRITER, post())).outcome, 'updated');
  assert.equal((await putStory(pool, TEST_WRITER, post(branch.id))).outcome, 'updated');
  await invalid(putStory(pool, TEST_WRITER, post(foreign.id)), /branchId .* is not an unremoved branch of this story/);
  await invalid(putStory(pool, TEST_WRITER, post(otherHub.id)), /is not an unremoved branch of this story/);
  await invalid(putStory(pool, TEST_WRITER, post(owner.id)), /is not an unremoved branch of this story/);
  await softRemove(pool, TEST_WRITER, 'story', branch.id, 'withdrawn');
  await invalid(putStory(pool, TEST_WRITER, post(branch.id)), /is not an unremoved branch of this story/);
  await invalid(putStory(pool, TEST_WRITER, post('story:nope')), /is not an unremoved branch of this story/);
});

test('claims: an entry id must be an unremoved entry of this story', async (t) => {
  const pool = store(t);
  const owner = hub();
  await putStory(pool, TEST_WRITER, owner);
  const other = hub();
  await putStory(pool, TEST_WRITER, other);
  const entry = (storyId: string) => ({
    id: uid('entry'),
    storyId,
    occurredAt: '2026-11-03',
    precision: 'day' as const,
    headline: 'Headline',
    label: 'reported' as const,
    sources: [],
  });
  const own = entry(owner.id);
  const foreign = entry(other.id);
  const removed = entry(owner.id);
  for (const e of [own, foreign, removed]) await putEntry(pool, TEST_WRITER, e);
  await softRemove(pool, TEST_WRITER, 'entry', removed.id, 'withdrawn');
  const post = (entryId?: string) => ({
    ...owner,
    panels: [
      panel('claims', { rows: [{ claim: 'C', who: 'W', date: '2026-11-12', label: 'reported', ...(entryId ? { entryId } : {}) }] }, { id: 'p' + owner.id }),
    ],
  });
  assert.equal((await putStory(pool, TEST_WRITER, post())).outcome, 'updated');
  assert.equal((await putStory(pool, TEST_WRITER, post(own.id))).outcome, 'updated');
  await invalid(putStory(pool, TEST_WRITER, post(foreign.id)), /entryId .* is not an entry of this story/);
  await invalid(putStory(pool, TEST_WRITER, post(removed.id)), /is not an entry of this story/);
  await invalid(putStory(pool, TEST_WRITER, post('entry:nope')), /is not an entry of this story/);
});

test('lead: one reads back with lead true, two in a post are 422, and it can be dropped later', async (t) => {
  const pool = store(t);
  const lead = panel('fronts', { rows: [{ front: 'F', summary: 'S' }] }, { lead: true });
  const plain = panel('watch', { items: ['a'] });
  const post = hub({ panels: [lead, plain] });
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'created');
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'unchanged');
  const read = (await readIngested(pool, 'story', post.id, { agentId: TEST_AGENT_ID })) as IngestedStory;
  const byId = new Map(read.panels.map((p) => [p.id, p]));
  assert.equal(byId.get(lead.id)?.lead, true);
  assert.deepEqual(byId.get(lead.id)?.payload, { rows: [{ front: 'F', summary: 'S' }] });
  assert.equal(byId.get(plain.id)?.lead, undefined);

  const dropped = { ...post, panels: [{ ...lead, lead: false }, plain] };
  assert.equal((await putStory(pool, TEST_WRITER, dropped)).outcome, 'updated');
  const after = (await readIngested(pool, 'story', post.id, { agentId: TEST_AGENT_ID })) as IngestedStory;
  assert.ok(after.panels.every((p) => p.lead === undefined));

  const two = hub({ panels: [lead, { ...plain, lead: true }] });
  await invalid(putStory(pool, TEST_WRITER, two), /only one panel in a post can be the lead/);
  // Any kind may lead, including seats and kinds the site does not know.
  const seats = panel('seats', { segments: [{ name: 'A', value: 1 }] }, { lead: true });
  assert.equal((await putStory(pool, TEST_WRITER, hub({ panels: [seats] }))).outcome, 'created');
});

test('lead: a later post with a new lead clears the old stored lead, even when that panel is left out', async (t) => {
  const pool = store(t);
  const first = panel('fronts', { rows: [{ front: 'F', summary: 'S' }] }, { lead: true });
  const second = panel('watch', { items: ['a'] });
  const post = hub({ panels: [first, second] });
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'created');

  // The new lead is posted alone: the old lead panel is not in this post.
  const moved = { ...post, panels: [{ ...second, lead: true }] };
  assert.equal((await putStory(pool, TEST_WRITER, moved)).outcome, 'updated');
  const read = (await readIngested(pool, 'story', post.id, { agentId: TEST_AGENT_ID })) as IngestedStory;
  const byId = new Map(read.panels.map((p) => [p.id, p]));
  assert.equal(byId.get(second.id)?.lead, true);
  assert.equal(byId.get(first.id)?.lead, undefined);
  assert.deepEqual(byId.get(first.id)?.payload, { rows: [{ front: 'F', summary: 'S' }] });
  assert.equal(read.panels.filter((p) => p.lead === true).length, 1);
  // Posting the same again changes nothing.
  assert.equal((await putStory(pool, TEST_WRITER, moved)).outcome, 'unchanged');
  // A free-form panel stored before NEWS-454 with its own `lead` key keeps it.
  const old = uid('old-polls');
  await pool.query(
    `INSERT INTO story_panels (id, story_id, kind, title, payload) VALUES ($1, $2, 'polls', 'Old', '{"lead":"Bloc A ahead"}'::jsonb)`,
    [old, post.id],
  );
  assert.equal((await putStory(pool, TEST_WRITER, { ...post, panels: [{ ...first, lead: true }] })).outcome, 'updated');
  const kept = await pool.query<{ payload: unknown }>('SELECT payload FROM story_panels WHERE id = $1', [old]);
  assert.deepEqual(kept.rows[0]?.payload, { lead: 'Bloc A ahead' });
});

test('old posts: unknown kinds and seats behave as before, and nothing stored is re-checked', async (t) => {
  const pool = store(t);
  const post = hub({
    panels: [
      panel('polls', { anything: [1, 2, { deep: true }] }),
      panel('seats', { segments: [{ name: 'A', value: 61 }] }),
    ],
  });
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'created');
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'unchanged');
  const read = (await readIngested(pool, 'story', post.id, { agentId: TEST_AGENT_ID })) as IngestedStory;
  assert.deepEqual(read.panels.find((p) => p.kind === 'polls')?.payload, { anything: [1, 2, { deep: true }] });
  // The reserved key is refused for any kind: only the panel's own lead sets it.
  await invalid(putStory(pool, TEST_WRITER, hub({ panels: [panel('polls', { lead: true })] })), /payload\.lead is reserved/);
  // A kind the site has no shape for is still accepted with rows of any size.
  const many = hub({ panels: [panel('polls', { rows: Array(100).fill({ a: 1 }) })] });
  assert.equal((await putStory(pool, TEST_WRITER, many)).outcome, 'created');
  // A stored panel of a new kind written before this check (bad rows) is only checked when re-posted.
  await pool.query(`INSERT INTO story_panels (id, story_id, kind, title, payload) VALUES ($1, $2, 'fronts', 'Old', '{"rows":[]}'::jsonb)`, [uid('old'), post.id]);
  assert.equal((await putStory(pool, TEST_WRITER, post)).outcome, 'unchanged');
});
