import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { articleIdFromCanonicalUrl } from './store/articleId.js';

/**
 * NEWS-572: Ollama Cloud and TypeSafe are retired. The real server, started on the files an older
 * version left behind, comes up with or without the old settings, runs its cleanup, makes no outside
 * call, shows none of the scored stories and says nothing about a missing provider.
 */
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const RETIRED_ENV = {
  OLLAMA_API_KEY: 'left-over-ollama-value',
  OLLAMA_MODEL: 'left-over',
  TYPESAFE_API_KEY: 'left-over-typesafe-value',
  TYPESAFE_MODEL: 'left-over',
  TRIAGE_ENABLED: 'on',
  TRIAGE_JEV_BUDGET: '300',
  TRIAGE_SUMMARY_BUDGET: '60',
  TRIAGE_FEEDBACK_ENABLED: 'on',
  SEARXNG_URL: 'http://searxng.invalid:8080',
  CFP_FEED_URL: 'https://cfp.invalid/feed',
  COURTLISTENER_API_TOKEN: 'left-over-court-value',
};

/** Stored articles take their id from their address. */
const idOf = (name: string) => articleIdFromCanonicalUrl(`https://${name}.example.com/story`);
const SCORED = idOf('scored');
const ADDED = idOf('added');
const AGED = idOf('aged');

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

function article(name: string, sourceKind: string, publishedAt: string) {
  return {
    id: idOf(name),
    title: `Headline ${name}`,
    sourceKind,
    sourceTier: 'sensor',
    canonicalUrl: `https://${name}.example.com/story`,
    citations: [{ label: name, url: `https://${name}.example.com/story` }],
    publisherUrl: `https://${name}.example.com/story`,
    publisherDomain: `${name}.example.com`,
    handle: null,
    publishedAt,
    snippet: 'A snippet',
    bodyText: null,
    bodyStatus: 'ok',
    publisherTitle: null,
    imageUrl: null,
    clusterId: null,
    fetchedAt: publishedAt,
  };
}

function record(articleId: string, stage: string) {
  return {
    articleId,
    status: 'kept',
    reason: null,
    stage,
    final: true,
    topicIds: ['iran'],
    labels: [],
    duplicateOf: null,
    memberIds: [],
    outletCount: 4,
    significance: 1.9,
    bodyChecked: true,
    jevCalls: 2,
    triagedAt: hoursAgo(1),
  };
}

/** What v0.163 left in `mvp/data`: scored stories, summaries, full stories, feedback, run history. */
function writeOldFiles(dir: string): void {
  const put = (name: string, value: unknown) => writeFileSync(path.join(dir, name), JSON.stringify(value));
  put('articles.json', [
    article('scored', 'search', hoursAgo(2)),
    article('added', 'manual', hoursAgo(3)),
    article('aged', 'search', hoursAgo(24 * 30)),
  ]);
  put('triage.json', {
    records: {
      [SCORED]: record(SCORED, 'headline'),
      [ADDED]: record(ADDED, 'manual'),
      [AGED]: record(AGED, 'headline'),
    },
    updatedAt: hoursAgo(1),
  });
  put('topics.json', {
    topics: [
      {
        id: 'iran', name: 'Iran', kind: 'desired', level: 'core', description: '', keywords: ['Iran'],
        searchQuery: 'Iran', sections: [], notes: '', createdAt: hoursAgo(900), updatedAt: hoursAgo(900),
      },
    ],
    updatedAt: null,
  });
  put('brief-summaries.json', { summaries: { [SCORED]: { articleId: SCORED, status: 'ok', text: 'OLD SUMMARY' } }, updatedAt: null });
  put('brief-full-stories.json', { fullStories: { [SCORED]: { articleId: SCORED, status: 'ok', content: { text: 'OLD FULL STORY' } } }, updatedAt: null });
  put('feedback.json', { entries: [{ id: 'f1', itemId: SCORED, signal: 'like' }], updatedAt: null });
  put('citation-check-log.json', { broken: true });
  const old = { trigger: 'timer', startedAt: hoursAgo(5), completedAt: hoursAgo(5), ok: true, error: null };
  put('meta.json', {
    lastFetchAt: hoursAgo(5),
    lastError: null,
    refresh: { last: old, lastSuccess: old },
    triage: { at: hoursAgo(5), skipped: false, candidates: 9, kept: 2, dropped: 7, byReason: { off_topic: 7 } },
    topicSearch: { at: hoursAgo(5), providers: { searxng: { state: 'down' } } },
    brief: { summaries: { budget: 60, used: 3 } },
  });
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function start(t: TestContext, extraEnv: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'retired-providers-'));
  writeOldFiles(dir);
  const port = await freePort();
  // Any address the server process asks for is printed, and refused.
  const noNetwork = `data:text/javascript,${encodeURIComponent(
    "globalThis.fetch = async (url) => { console.log('OUTSIDE CALL', String(url)); throw new Error('no network'); };",
  )}`;
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', noNetwork, 'src/index.ts'], {
    cwd: serverDir,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      MVP_DATA_DIR: dir,
      MVP_ENV_FILE: path.join(dir, 'no-env-file'),
      PORT: String(port),
      SESSION_SECRET: 'test-secret',
      MVP_PASSWORD: 'pw',
      ...extraEnv,
    },
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  t.after(async () => {
    const closed = new Promise((resolve) => child.once('close', resolve));
    if (child.exitCode === null) {
      child.kill('SIGKILL');
      await closed;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const meta = () => JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  const startedAt = Date.now();
  const before = meta().refresh.last.completedAt;
  while (meta().refresh.last.completedAt === before || !output.includes('listening')) {
    assert.equal(child.exitCode, null, output);
    assert.ok(Date.now() - startedAt < 30_000, `no cleanup run: ${output}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { dir, base: `http://127.0.0.1:${port}`, output: () => output, meta };
}

for (const [name, env] of [
  ['with none of the old settings', {}],
  ['with the old settings still in the env file', RETIRED_ENV],
] as const) {
  test(`the server starts on old data ${name}, cleans up and calls nobody`, async (t) => {
    const server = await start(t, env);
    const { refresh } = server.meta();
    assert.equal(refresh.last.ok, true);
    assert.equal(refresh.last.trigger, 'startup');

    const read = (file: string) => JSON.parse(readFileSync(path.join(server.dir, file), 'utf8'));
    assert.deepEqual(read('articles.json').map((a: { id: string }) => a.id).sort(), [ADDED, SCORED].sort());
    assert.deepEqual(Object.keys(read('triage.json').records).sort(), [ADDED, SCORED].sort());
    // Nothing else stored is touched.
    for (const file of ['brief-summaries.json', 'brief-full-stories.json', 'feedback.json', 'citation-check-log.json']) {
      assert.ok(existsSync(path.join(server.dir, file)), file);
    }

    const login = await fetch(`${server.base}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'pw' }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    const get = async (route: string) => {
      const resp = await fetch(`${server.base}${route}`, { headers: { cookie } });
      assert.equal(resp.status, 200, route);
      return await resp.text();
    };
    const overview = JSON.parse(await get('/api/brief/overview'));
    assert.deepEqual(overview.notices, []);
    assert.deepEqual(overview.sections, [
      { topicId: 'iran', name: 'Iran', level: 'core', storyIds: [ADDED], moreIds: [] },
    ]);
    const stories = await get('/api/batches/latest/categories/world/stories');
    assert.deepEqual(JSON.parse(stories).stories.map((s: { id: string }) => s.id), [ADDED]);
    assert.ok(stories.includes('https://added.example.com/story'));
    assert.doesNotMatch(stories, /OLD SUMMARY|OLD FULL STORY/);

    const output = server.output();
    assert.doesNotMatch(output, /OUTSIDE CALL|not configured|left-over|ollama|typesafe|searxng/i);
  });
}
