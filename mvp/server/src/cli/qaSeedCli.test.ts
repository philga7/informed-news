import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

// The stores resolve MVP_DATA_DIR when they load, and node --test gives each file its own process,
// so the command and the app below both use this folder through their default paths.
const dataDir = mkdtempSync(path.join(tmpdir(), 'qa-seed-'));
process.env.MVP_DATA_DIR = dataDir;
process.env.MVP_PASSWORD = 'pw';
process.env.MVP_PASSWORD_HASH = '';
process.env.SESSION_SECRET = 'test-secret';
process.env.OLLAMA_API_KEY = '';
process.env.TYPESAFE_API_KEY = '';

const { createApp } = await import('../app.js');
const { articleIdFromCanonicalUrl } = await import('../store/index.js');
const { runQaSeedCli } = await import('./qaSeedCli.js');

const QA = { INFORMED_NEWS_INSTANCE: 'qa', POSTGRES_DB: 'informed_news_qa' };
const HOUR = 60 * 60 * 1000;

after(() => rmSync(dataDir, { recursive: true, force: true }));
beforeEach(() => {
  for (const file of readdirSync(dataDir)) rmSync(path.join(dataDir, file), { recursive: true });
});

async function run(argv: string[], env: NodeJS.ProcessEnv = QA, now = new Date()) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runQaSeedCli(argv, env, { out: (l) => void out.push(l), err: (l) => void err.push(l) }, now);
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const save = (file: string, value: unknown) => writeFileSync(path.join(dataDir, file), JSON.stringify(value));
const load = (file: string) => JSON.parse(readFileSync(path.join(dataDir, file), 'utf8'));

/** Calls the real app, signed in, with its default file stores. */
async function withSite(work: (call: (method: string, url: string, body?: unknown) => Promise<any>) => Promise<void>) {
  const app = createApp();
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address() as { port: number };
  let cookie = '';
  const send = (method: string, url: string, body?: unknown) =>
    fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  try {
    const login = await send('POST', '/api/login', { password: 'pw' });
    assert.equal(login.status, 200);
    cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    await work(async (method, url, body) => {
      const res = await send(method, url, body);
      assert.ok(res.ok, `${method} ${url} answered ${res.status}`);
      return res.json();
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const STORIES = '/api/batches/latest/categories/world/stories';

const OLD_URL = 'https://news.example/old';
const OLD_ID = articleIdFromCanonicalUrl(OLD_URL);

/** What QA holds today: an old filtered article, its last run, and a fetch long ago. */
function oldStore() {
  const at = '2026-11-12T15:00:00.000Z';
  const id = OLD_ID;
  const run = { at, skipped: false, candidates: 1, kept: 0, dropped: 1, byReason: { off_topic: 1 }, jev: { budget: 300, used: 1, errors: 0 }, summaryBudget: 60, errors: [] };
  const refreshRun = { trigger: 'manual', startedAt: at, completedAt: at, ok: true, error: null };
  const canonicalUrl = OLD_URL;
  save('articles.json', [{
    id, title: 'Old filtered story', sourceKind: 'search', canonicalUrl, citations: [], publisherUrl: canonicalUrl,
    publisherDomain: 'news.example', handle: null, publishedAt: at, snippet: '', bodyText: null, bodyStatus: 'unavailable',
    publisherTitle: null, imageUrl: null, imageCaption: null, imageCredit: null, clusterId: null, fetchedAt: at,
    classification: null, classifiedAt: null, classifyError: null,
  }]);
  save('triage.json', { updatedAt: at, records: { [id]: {
    articleId: id, status: 'dropped', reason: 'off_topic', stage: 'headline', final: true, topicIds: [], labels: [], duplicateOf: null,
    memberIds: [], outletCount: null, significance: null, bodyChecked: false, jevCalls: 1, triagedAt: at,
  } } });
  save('meta.json', { lastFetchAt: at, lastError: null, triage: run, refresh: { last: refreshRun, lastSuccess: refreshRun } });
  return { run, at };
}

test('seeding an empty QA store puts stories on two topic pages, with Refresh still disabled', async () => {
  const { code, out } = await run(['seed']);
  assert.equal(code, 0, out);

  await withSite(async (call) => {
    const overview = await call('GET', '/api/brief/overview');
    assert.equal(overview.keysOn, false);
    assert.equal(overview.sections.length, 2);
    const [first, second] = overview.sections;
    assert.deepEqual([first.storyIds.length, first.moreIds.length, second.storyIds.length], [3, 1, 1]);
    // The first two topics QA already follows, in page order.
    const topics = load('topics.json').topics.filter((t: any) => t.kind === 'desired' && t.level === 'core');
    assert.deepEqual([first.topicId, second.topicId], [topics[0].id, topics[1].id]);

    const { stories } = await call('GET', STORIES);
    assert.equal(stories.length, 5);
    for (const story of stories) {
      assert.match(story.title, /^\[Sample\] /);
      assert.equal(story.informed_added_by_you, undefined, 'Less like this, not Remove');
      for (const article of story.articles) assert.match(new URL(article.link).hostname, /\.example\.com$/);
    }
    // A full story on each topic page, summaries, a second outlet, and every kind of citation mark.
    for (const section of [first, second]) {
      const lead = stories.find((s: any) => s.id === section.storyIds[0]);
      assert.equal(lead.informed_full_story_status, 'ok');
      assert.ok(lead.talking_points.length > 0 && lead.timeline.length > 0 && lead.suggested_qna.length > 0);
    }
    assert.deepEqual(stories.map((s: any) => s.informed_summary_status), ['ok', 'ok', 'ok', 'unavailable', 'ok']);
    assert.equal(stories.at(-1).informed_outlet_count, 2);
    const marks = stories.flatMap((s: any) => s.informed_citation_marks ?? []);
    assert.deepEqual(marks.map((m: any) => `${m.kind} ${m.display}`), ['quote unverified', 'url unverified', 'claim unconfirmed']);

    const filtered = await call('GET', '/api/triage/filtered?scope=last');
    for (const section of [first, second]) {
      assert.ok(filtered.items.some((i: any) => i.topics.some((t: any) => t.id === section.topicId)));
    }
  });
});

test('anything that is not QA is refused and nothing is written', async () => {
  const live = [
    {},
    { INFORMED_NEWS_INSTANCE: 'live' },
    { INFORMED_NEWS_INSTANCE: 'live', INFORMED_NEWS_PORT: '3002' },
    { INFORMED_NEWS_INSTANCE: 'QA' },
    { INFORMED_NEWS_INSTANCE: 'qa', POSTGRES_DB: 'informed_news' },
  ];
  for (const env of live) {
    for (const command of ['seed', 'clear']) {
      const { code, err } = await run([command], env);
      assert.equal(code, 1, JSON.stringify(env));
      assert.match(err, /refused/);
      assert.deepEqual(readdirSync(dataDir), []);
    }
  }
});

test('a wrong command prints the usage and writes nothing', async () => {
  for (const argv of [[], ['reset'], ['seed', 'now']]) {
    const { code, err } = await run(argv);
    assert.equal(code, 2);
    assert.match(err, /qa-seed/);
  }
  assert.deepEqual(readdirSync(dataDir), []);
});

test('clear takes out the samples and what was done to them, and nothing else', async () => {
  const { run: oldRun, at } = oldStore();
  await run(['seed']);
  assert.equal(load('meta.json').lastFetchAt, at, 'the last fetch time stays true');

  await withSite(async (call) => {
    const { stories } = await call('GET', STORIES);
    await call('POST', '/api/feedback', { itemId: stories[0].id, signal: 'like' });
    await call('POST', '/api/feedback', { itemId: OLD_ID, signal: 'not_relevant' });
    await call('POST', '/api/brief/seen', { articleIds: [stories[0].id] });
  });

  const { code, out } = await run(['clear']);
  assert.equal(code, 0);
  assert.match(out, /Removed 10 sample articles and 1 Like or Not relevant/);
  assert.deepEqual(load('articles.json').map((a: any) => a.id), [OLD_ID]);
  assert.deepEqual(Object.keys(load('triage.json').records), [OLD_ID]);
  assert.deepEqual(load('meta.json').triage, oldRun);
  assert.deepEqual(load('feedback.json').entries.map((e: any) => e.itemId), [OLD_ID]);
  assert.deepEqual(load('brief-seen.json').seen, {});
  assert.deepEqual(load('brief-summaries.json').summaries, {});
  assert.deepEqual(load('brief-full-stories.json').fullStories, {});
  assert.deepEqual(load('citation-check-log.json').logs, {});

  assert.match((await run(['clear'])).out, /Removed 0 sample articles/);
});

test('seeding again replaces the samples with fresh, unread ones and keeps the run from before', async () => {
  const { run: oldRun } = oldStore();
  const now = Date.now();
  await run(['seed'], QA, new Date(now - 60 * HOUR));
  await withSite(async (call) => assert.equal((await call('GET', STORIES)).stories.length, 0, 'gone after two days'));

  await run(['seed'], QA, new Date(now));
  assert.equal(load('articles.json').length, 11);
  await withSite(async (call) => assert.equal((await call('GET', STORIES)).stories.length, 5));
  await run(['clear']);
  assert.deepEqual(load('meta.json').triage, oldRun);
});

test('clear leaves the run summary of a real refresh made after seeding', async () => {
  const { run: oldRun } = oldStore();
  await run(['seed']);
  const real = { ...oldRun, at: new Date().toISOString().replace('Z', '1Z') };
  save('meta.json', { ...load('meta.json'), triage: real });
  await run(['clear']);
  assert.deepEqual(load('meta.json').triage, real);
});

test('a QA with fewer than two followed topics is refused and no sample is written', async () => {
  save('topics.json', { topics: [], updatedAt: null });
  const { code, err } = await run(['seed']);
  assert.equal(code, 1);
  assert.match(err, /two followed topics/);
  assert.deepEqual(readdirSync(dataDir), ['topics.json']);
});

test('samples that QA mute rules hide are named, and the command fails', async () => {
  save('mute-rules.json', { rules: [{ id: 'm1', keyword: 'ferry', source: null, createdAt: new Date().toISOString() }] });
  const { code, err } = await run(['seed']);
  assert.equal(code, 1);
  assert.match(err, /4 of 5/);
  assert.match(err, /ferry/i);
});
