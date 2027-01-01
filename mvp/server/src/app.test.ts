import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { get as httpGet, type Server } from 'node:http';
import express from 'express';

import type { CreateAppDeps } from './app.js';
import type { Article, StoreMeta } from './types/article.js';
import type { BriefSeenStore } from './types/brief.js';
import type { Topic } from './types/topic.js';
import type { TriageRecord, TriageStore } from './types/triage.js';
import type { KiteBatchCategoriesResponse, KiteBatchStoriesResponse } from './services/briefAdapter.js';
import {
  addMuteRule,
  readMuteRules,
  removeMuteRule,
  type MuteRule,
} from './store/muteRulesStore.js';
import {
  createTopic,
  readTopics,
  removeTopic,
  updateTopic,
} from './store/topicsStore.js';
import { createBriefOverviewRouter, createKiteBriefRouter, type CreateKiteBriefRouterDeps } from './services/briefRoutes.js';
import { createManualSeed, removeManualSeed } from './services/manualBriefSeed.js';
import { composeTopicBrief } from './services/topicBrief.js';
import { articleIdFromCanonicalUrl } from './store/articleId.js';
import { readAppVersion } from './appVersion.js';

function tempMuteRulesPath(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'mute-rules-'));
  return path.join(dir, 'mute-rules.json');
}

function tempTopicsPath(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'topics-'));
  return path.join(dir, 'topics.json');
}

async function startServer(app: { listen: (...args: any[]) => Server }): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  const address = server.address();
  assert.ok(address && typeof address === 'object' && typeof address.port === 'number');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    close: async () =>
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function login(baseUrl: string): Promise<string> {
  const resp = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'pw' }),
  });
  assert.equal(resp.status, 200);
  const anyHeaders = resp.headers as unknown as {
    getSetCookie?: () => string[];
    get: (key: string) => string | null;
  };
  const setCookies =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : (() => {
          const single = anyHeaders.get('set-cookie');
          return single ? [single] : [];
        })();

  assert.ok(setCookies.length >= 1);
  return setCookies.map((c) => c.split(';')[0]!).join('; ');
}

const SEED_NOW = '2026-09-21T12:00:00.000Z';
const SEED_UUID = '11111111-2222-4333-8444-555555555555';
const SEED_ARTICLE_ID = articleIdFromCanonicalUrl(`manual://seed/${SEED_UUID}`);

function seedTopic(id: string, overrides: Partial<Topic> = {}): Topic {
  return {
    id,
    name: `Topic ${id}`,
    kind: 'desired',
    level: 'core',
    description: '',
    keywords: [],
    searchQuery: id,
    sections: [],
    notes: '',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  };
}

/** Seed route over in-memory stores. */
async function startSeedApp(
  options: {
    topics?: Topic[];
    rules?: MuteRule[];
    articles?: Article[];
    triage?: TriageStore;
  } = {},
) {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const articles = [...(options.articles ?? [])];
  let triage: TriageStore = options.triage ?? { records: {}, updatedAt: null };

  const { createApp } = await import('./app.js');
  const app = createApp({
    createManualSeed: async (input) =>
      await createManualSeed(input, {
        now: () => SEED_NOW,
        uuid: () => SEED_UUID,
        readTopics: async () => ({ topics: options.topics ?? [seedTopic('t1')] }),
        readMuteRules: async () => ({ rules: options.rules ?? [] }),
        readArticles: async () => articles,
        readTriage: async () => triage,
        upsertArticle: async (article) => {
          articles.push(article as Article);
          return article as Article;
        },
        updateTriage: async (mutate) => (triage = await mutate(triage)),
        scrapePublisherBody: async () => ({
          bodyText: null,
          bodyStatus: 'unavailable',
          publisherTitle: null,
          imageUrl: null,
          imageCaption: null,
          imageCredit: null,
          publishedAt: null,
        }),
      }),
    removeManualSeed: async (articleId) =>
      await removeManualSeed(articleId, {
        now: () => SEED_NOW,
        readArticles: async () => articles,
        readTriage: async () => triage,
        updateTriage: async (mutate) => (triage = await mutate(triage)),
      }),
  });

  const server = await startServer(app);
  const cookie = await login(server.baseUrl);
  const post = async (body: unknown) => {
    const resp = await fetch(`${server.baseUrl}/api/brief/seed`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: resp.status, json: (await resp.json()) as unknown };
  };
  const remove = async (articleId: string, opts: { session?: boolean } = {}) => {
    const resp = await fetch(
      `${server.baseUrl}/api/brief/stories/${encodeURIComponent(articleId)}/remove`,
      {
        method: 'POST',
        headers: opts.session === false ? {} : { cookie },
      },
    );
    return { status: resp.status, json: (await resp.json()) as unknown };
  };
  return {
    post,
    remove,
    close: server.close,
    articles: () => articles,
    triage: () => triage,
  };
}

test('POST /api/brief/seed saves a kept seed under its topic', async () => {
  const seedApp = await startSeedApp();
  try {
    const resp = await seedApp.post({
      title: 'Port strike halts container traffic',
      topicId: 't1',
      urls: ['https://news.example.com/port-strike'],
    });
    assert.equal(resp.status, 200);
    assert.deepEqual(resp.json, {
      ok: true,
      articleId: SEED_ARTICLE_ID,
      clusterId: SEED_ARTICLE_ID,
      topicId: 't1',
    });
    assert.deepEqual(
      seedApp.articles().map((a) => a.id),
      [SEED_ARTICLE_ID],
    );
    assert.equal(seedApp.triage().records[SEED_ARTICLE_ID]?.stage, 'manual');
  } finally {
    await seedApp.close();
  }
});

test('POST /api/brief/seed returns 400 for each validation error', async () => {
  const seedApp = await startSeedApp({
    topics: [seedTopic('t1'), seedTopic('u1', { kind: 'undesired', level: null })],
  });
  const url = 'https://news.example.com/a';
  const rows: Array<[unknown, string]> = [
    [{ topicId: 't1', urls: [url] }, 'title is required'],
    [{ title: '  ', topicId: 't1', urls: [url] }, 'title is required'],
    [{ title: 'x', urls: [url] }, 'topicId is required'],
    [{ title: 'x', topicId: 3, urls: [url] }, 'topicId is required'],
    [{ title: 'x', topicId: 'missing', urls: [url] }, 'topic must be a desired topic'],
    [{ title: 'x', topicId: 'u1', urls: [url] }, 'topic must be a desired topic'],
    [{ title: 'x', topicId: 't1' }, 'at least one URL is required'],
    [{ title: 'x', topicId: 't1', urls: [] }, 'at least one URL is required'],
    [{ title: 'x', topicId: 't1', urls: ['ftp://x.example.com/a'] }, 'urls must be valid http or https URLs'],
  ];
  try {
    for (const [body, error] of rows) {
      const resp = await seedApp.post(body);
      assert.equal(resp.status, 400, error);
      assert.deepEqual(resp.json, { ok: false, error });
    }
    assert.deepEqual(seedApp.articles(), []);
    assert.deepEqual(seedApp.triage().records, {});
  } finally {
    await seedApp.close();
  }
});

test('POST /api/brief/seed returns 409 for muted seeds and writes nothing', async () => {
  const seedApp = await startSeedApp({
    topics: [
      seedTopic('t1'),
      seedTopic('u1', { kind: 'undesired', level: null, name: 'Celebrity', keywords: ['gossip'] }),
    ],
    rules: [{ id: 'r1', keyword: 'strike', source: null, createdAt: SEED_NOW }],
  });
  try {
    const rule = await seedApp.post({
      title: 'Port strike halts container traffic',
      topicId: 't1',
      urls: ['https://news.example.com/a'],
    });
    assert.equal(rule.status, 409);
    assert.deepEqual(rule.json, {
      ok: false,
      code: 'muted',
      error: "This matches your mute rule 'strike', so it wouldn't show.",
    });

    const topic = await seedApp.post({
      title: 'Weekend gossip roundup',
      topicId: 't1',
      urls: ['https://news.example.com/b'],
    });
    assert.equal(topic.status, 409);
    assert.deepEqual(topic.json, {
      ok: false,
      code: 'muted',
      error: "This matches your undesired topic 'Celebrity', so it wouldn't show.",
    });
    assert.deepEqual(seedApp.articles(), []);
    assert.deepEqual(seedApp.triage().records, {});
  } finally {
    await seedApp.close();
  }
});

test('POST /api/brief/seed returns 409 for a duplicate of a kept story', async () => {
  const existing = {
    id: 'old',
    title: 'Dockworkers walk out at the port',
    sourceKind: 'search',
    canonicalUrl: 'https://news.example.com/port-strike',
    citations: [],
    publisherUrl: 'https://news.example.com/port-strike',
    publisherDomain: 'news.example.com',
    publishedAt: '2026-09-21T09:00:00.000Z',
    fetchedAt: '2026-09-21T09:00:00.000Z',
    snippet: '',
    bodyText: null,
  } as unknown as Article;
  const keptRecord: TriageRecord = {
    articleId: 'old',
    status: 'kept',
    reason: null,
    stage: 'manual',
    final: true,
    topicIds: ['t2'],
    labels: [],
    duplicateOf: null,
    memberIds: [],
    outletCount: 1,
    significance: 2,
    bodyChecked: false,
    jevCalls: 1,
    triagedAt: '2026-09-21T09:00:00.000Z',
  };
  const seedApp = await startSeedApp({
    topics: [seedTopic('t1'), seedTopic('t2', { name: 'Shipping' })],
    articles: [existing],
    triage: { records: { old: keptRecord }, updatedAt: null },
  });
  try {
    const resp = await seedApp.post({
      title: 'Port strike halts container traffic',
      topicId: 't1',
      urls: ['https://news.example.com/port-strike'],
    });
    assert.equal(resp.status, 409);
    assert.deepEqual(resp.json, {
      ok: false,
      code: 'duplicate',
      error: "Already in your Brief: 'Dockworkers walk out at the port' under Shipping.",
      existing: {
        articleId: 'old',
        title: 'Dockworkers walk out at the port',
        topicName: 'Shipping',
      },
    });
    assert.deepEqual(
      seedApp.articles().map((a) => a.id),
      ['old'],
    );
    assert.deepEqual(Object.keys(seedApp.triage().records), ['old']);
  } finally {
    await seedApp.close();
  }
});

test('POST /api/brief/seed returns 500 on unexpected errors', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const { createApp } = await import('./app.js');
  const app = createApp({
    createManualSeed: async () => {
      throw new Error('disk full');
    },
  });
  const { baseUrl, close } = await startServer(app);
  try {
    const cookie = await login(baseUrl);
    const resp = await fetch(`${baseUrl}/api/brief/seed`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'x', topicId: 't1', urls: ['https://news.example.com/a'] }),
    });
    assert.equal(resp.status, 500);
    assert.deepEqual(await resp.json(), { ok: false, error: 'disk full' });
  } finally {
    await close();
  }
});

const SEED_BODY = {
  title: 'Port strike halts container traffic',
  topicId: 't1',
  urls: ['https://news.example.com/port-strike'],
};

test('POST /api/brief/stories/:articleId/remove requires session', async () => {
  const seedApp = await startSeedApp();
  try {
    assert.equal((await seedApp.post(SEED_BODY)).status, 200);
    const resp = await seedApp.remove(SEED_ARTICLE_ID, { session: false });
    assert.equal(resp.status, 401);
    assert.ok(seedApp.triage().records[SEED_ARTICLE_ID]);
  } finally {
    await seedApp.close();
  }
});

test('POST /api/brief/stories/:articleId/remove 404s unknown or untriaged stories and 409s non-seeds', async () => {
  const searchArticle = { id: 'found', sourceKind: 'search' } as Article;
  const untriagedSeed = { id: 'lonely-seed', sourceKind: 'manual' } as Article;
  const foundRecord: TriageRecord = {
    articleId: 'found',
    status: 'kept',
    reason: null,
    stage: 'headline',
    final: true,
    topicIds: ['t1'],
    labels: [],
    duplicateOf: null,
    memberIds: [],
    outletCount: 1,
    significance: 2,
    bodyChecked: false,
    jevCalls: 1,
    triagedAt: '2026-09-21T09:00:00.000Z',
  };
  const triage: TriageStore = { records: { found: foundRecord }, updatedAt: null };
  const seedApp = await startSeedApp({ articles: [searchArticle, untriagedSeed], triage });
  try {
    assert.deepEqual(await seedApp.remove('missing'), {
      status: 404,
      json: { ok: false, error: 'story_not_found' },
    });
    assert.deepEqual(await seedApp.remove('found'), {
      status: 409,
      json: { ok: false, error: 'not_a_seed' },
    });
    assert.deepEqual(await seedApp.remove('lonely-seed'), {
      status: 404,
      json: { ok: false, error: 'story_not_found' },
    });
    assert.equal(seedApp.triage(), triage);
  } finally {
    await seedApp.close();
  }
});

test('POST /api/brief/stories/:articleId/remove takes a saved seed off the Brief without a dropped trace', async () => {
  const seedApp = await startSeedApp();
  try {
    assert.equal((await seedApp.post(SEED_BODY)).status, 200);

    assert.deepEqual(await seedApp.remove(SEED_ARTICLE_ID), { status: 200, json: { ok: true } });
    assert.deepEqual(seedApp.triage(), { records: {}, updatedAt: SEED_NOW });
    assert.deepEqual(
      seedApp.articles().map((a) => a.id),
      [SEED_ARTICLE_ID],
    );
    const brief = composeTopicBrief({
      topics: [seedTopic('t1')],
      muteRules: [],
      articles: seedApp.articles(),
      triage: seedApp.triage(),
      seen: { seen: {}, updatedAt: null },
      refresh: null,
      now: new Date(SEED_NOW),
    });
    assert.deepEqual(
      brief.sections.flatMap((s) => s.stories.map((story) => story.articleId)),
      [],
    );
  } finally {
    await seedApp.close();
  }
});

test('POST /api/brief/stories/:articleId/remove returns 500 on unexpected errors', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const { createApp } = await import('./app.js');
  const app = createApp({
    removeManualSeed: async () => {
      throw new Error('disk full');
    },
  });
  const { baseUrl, close } = await startServer(app);
  try {
    const cookie = await login(baseUrl);
    const resp = await fetch(`${baseUrl}/api/brief/stories/x/remove`, {
      method: 'POST',
      headers: { cookie },
    });
    assert.equal(resp.status, 500);
    assert.deepEqual(await resp.json(), { ok: false, error: 'disk full' });
  } finally {
    await close();
  }
});

test('GET /api/brief/mutes returns empty store when missing', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const mutesPath = tempMuteRulesPath();

  const { createApp } = await import('./app.js');
  const app = createApp({
    readMuteRules: async () => await readMuteRules(mutesPath),
    addMuteRule: async (keyword, source) => await addMuteRule(keyword, source, mutesPath),
    removeMuteRule: async (id) => await removeMuteRule(id, mutesPath),
  });

  const { baseUrl, close } = await startServer(app);
  try {
    const cookie = await login(baseUrl);
    const resp = await fetch(`${baseUrl}/api/brief/mutes`, { headers: { cookie } });
    assert.equal(resp.status, 200);
    const body = (await resp.json()) as {
      ok: true;
      rules: unknown[];
      updatedAt: string | null;
    };
    assert.equal(body.ok, true);
    assert.deepEqual(body.rules, []);
    assert.equal(body.updatedAt, null);
  } finally {
    await close();
  }
});

test('POST /api/brief/mutes returns 400 on empty keyword', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const mutesPath = tempMuteRulesPath();

  const { createApp } = await import('./app.js');
  const app = createApp({
    readMuteRules: async () => await readMuteRules(mutesPath),
    addMuteRule: async (keyword, source) => await addMuteRule(keyword, source, mutesPath),
    removeMuteRule: async (id) => await removeMuteRule(id, mutesPath),
  });

  const { baseUrl, close } = await startServer(app);
  try {
    const cookie = await login(baseUrl);
    const resp = await fetch(`${baseUrl}/api/brief/mutes`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ keyword: '   ' }),
    });
    assert.equal(resp.status, 400);
    const body = (await resp.json()) as { ok: false; error: string };
    assert.equal(body.ok, false);
    assert.match(body.error, /keyword/i);
  } finally {
    await close();
  }
});

test('POST /api/brief/mutes persists rule; DELETE /api/brief/mutes/:id removes it', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const mutesPath = tempMuteRulesPath();

  const { createApp } = await import('./app.js');
  const app = createApp({
    readMuteRules: async () => await readMuteRules(mutesPath),
    addMuteRule: async (keyword, source) => await addMuteRule(keyword, source, mutesPath),
    removeMuteRule: async (id) => await removeMuteRule(id, mutesPath),
  });

  const { baseUrl, close } = await startServer(app);
  try {
    const cookie = await login(baseUrl);

    const createResp = await fetch(`${baseUrl}/api/brief/mutes`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ keyword: 'Alpha', source: 'example.com' }),
    });
    assert.equal(createResp.status, 200);
    const created = (await createResp.json()) as {
      ok: true;
      rules: Array<{ id: string; keyword: string; source: string | null; createdAt: string }>;
    };
    assert.equal(created.ok, true);
    assert.equal(created.rules.length, 1);
    assert.equal(created.rules[0]!.keyword, 'Alpha');
    assert.equal(created.rules[0]!.source, 'example.com');
    assert.equal(typeof created.rules[0]!.id, 'string');

    const listResp = await fetch(`${baseUrl}/api/brief/mutes`, { headers: { cookie } });
    assert.equal(listResp.status, 200);
    const listed = (await listResp.json()) as {
      ok: true;
      rules: Array<{ id: string }>;
      updatedAt: string | null;
    };
    assert.equal(listed.ok, true);
    assert.equal(listed.rules.length, 1);
    assert.equal(listed.rules[0]!.id, created.rules[0]!.id);
    assert.equal(typeof listed.updatedAt, 'string');

    const deleteResp = await fetch(
      `${baseUrl}/api/brief/mutes/${encodeURIComponent(created.rules[0]!.id)}`,
      { method: 'DELETE', headers: { cookie } },
    );
    assert.equal(deleteResp.status, 200);
    const deleted = (await deleteResp.json()) as {
      ok: true;
      rules: unknown[];
    };
    assert.equal(deleted.ok, true);
    assert.deepEqual(deleted.rules, []);

    const listAfterResp = await fetch(`${baseUrl}/api/brief/mutes`, { headers: { cookie } });
    assert.equal(listAfterResp.status, 200);
    const after = (await listAfterResp.json()) as {
      ok: true;
      rules: unknown[];
    };
    assert.equal(after.ok, true);
    assert.deepEqual(after.rules, []);
  } finally {
    await close();
  }
});

type TopicBody = {
  id: string;
  name: string;
  kind: string;
  level: string | null;
  sections: string[];
  searchQuery?: string;
};

async function startTopicsServer(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const topicsPath = tempTopicsPath();

  const { createApp } = await import('./app.js');
  const app = createApp({
    readTopics: async () => await readTopics({ topicsPath }),
    createTopic: async (fields) => await createTopic(fields, { topicsPath }),
    updateTopic: async (id, patch) => await updateTopic(id, patch, { topicsPath }),
    removeTopic: async (id) => await removeTopic(id, { topicsPath }),
  });
  return await startServer(app);
}

async function postTopic(baseUrl: string, cookie: string, body: unknown): Promise<Response> {
  return await fetch(`${baseUrl}/api/topics`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function patchTopic(
  baseUrl: string,
  cookie: string,
  id: string,
  body: unknown,
): Promise<Response> {
  return await fetch(`${baseUrl}/api/topics/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function listTopics(baseUrl: string, cookie: string): Promise<TopicBody[]> {
  const resp = await fetch(`${baseUrl}/api/topics`, { headers: { cookie } });
  assert.equal(resp.status, 200);
  const body = (await resp.json()) as { ok: true; topics: TopicBody[] };
  assert.equal(body.ok, true);
  return body.topics;
}

test('GET /api/topics requires session', async () => {
  const { baseUrl, close } = await startTopicsServer();
  try {
    const resp = await fetch(`${baseUrl}/api/topics`);
    assert.equal(resp.status, 401);
    const body = (await resp.json()) as { ok: false; error: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, 'Unauthorized');
  } finally {
    await close();
  }
});

test('GET /api/topics seeds 23 topics on an empty store', async () => {
  const { baseUrl, close } = await startTopicsServer();
  try {
    const cookie = await login(baseUrl);
    const resp = await fetch(`${baseUrl}/api/topics`, { headers: { cookie } });
    assert.equal(resp.status, 200);
    const body = (await resp.json()) as {
      ok: true;
      topics: TopicBody[];
      updatedAt: string | null;
    };
    assert.equal(body.ok, true);
    assert.equal(body.topics.length, 23);
    assert.equal(typeof body.updatedAt, 'string');
  } finally {
    await close();
  }
});

test('POST /api/topics creates desired and undesired topics', async () => {
  const { baseUrl, close } = await startTopicsServer();
  try {
    const cookie = await login(baseUrl);

    const desiredResp = await postTopic(baseUrl, cookie, {
      name: 'Arctic shipping',
      kind: 'desired',
      level: 'watch',
      sections: ['map', 'business'],
    });
    assert.equal(desiredResp.status, 201);
    const desired = (await desiredResp.json()) as {
      ok: true;
      topic: TopicBody;
      topics: TopicBody[];
    };
    assert.equal(desired.ok, true);
    assert.equal(desired.topic.name, 'Arctic shipping');
    assert.equal(desired.topic.level, 'watch');
    assert.deepEqual(desired.topic.sections, ['business', 'map']);
    assert.ok(desired.topics.some((t) => t.id === desired.topic.id));
    assert.ok((await listTopics(baseUrl, cookie)).some((t) => t.id === desired.topic.id));

    const undesiredResp = await postTopic(baseUrl, cookie, {
      name: 'Celebrity gossip',
      kind: 'undesired',
      level: 'core',
      searchQuery: 'celebrity news',
      sections: ['business'],
    });
    assert.equal(undesiredResp.status, 201);
    const undesired = (await undesiredResp.json()) as { ok: true; topic: TopicBody };
    assert.equal(undesired.topic.kind, 'undesired');
    assert.equal(undesired.topic.level, null);
    assert.deepEqual(undesired.topic.sections, []);
    assert.equal(undesired.topic.searchQuery, '');
  } finally {
    await close();
  }
});

test('POST /api/topics returns 400 on invalid bodies', async () => {
  const { baseUrl, close } = await startTopicsServer();
  try {
    const cookie = await login(baseUrl);

    const missingName = await postTopic(baseUrl, cookie, { kind: 'desired', level: 'core' });
    assert.equal(missingName.status, 400);
    const missingNameBody = (await missingName.json()) as { ok: false; error: string };
    assert.equal(missingNameBody.ok, false);
    assert.equal(missingNameBody.error, 'name is required');

    const noLevel = await postTopic(baseUrl, cookie, { name: 'No level', kind: 'desired' });
    assert.equal(noLevel.status, 400);
    const noLevelBody = (await noLevel.json()) as { ok: false; error: string };
    assert.equal(noLevelBody.error, 'level is required for desired topics');

    const badSection = await postTopic(baseUrl, cookie, {
      name: 'Bad section',
      kind: 'desired',
      level: 'core',
      sections: ['sports'],
    });
    assert.equal(badSection.status, 400);
    const badSectionBody = (await badSection.json()) as { ok: false; error: string };
    assert.match(badSectionBody.error, /sections/);
  } finally {
    await close();
  }
});

test('POST /api/topics returns 409 on duplicate name', async () => {
  const { baseUrl, close } = await startTopicsServer();
  try {
    const cookie = await login(baseUrl);
    const first = await postTopic(baseUrl, cookie, {
      name: 'Arctic shipping',
      kind: 'desired',
      level: 'core',
    });
    assert.equal(first.status, 201);

    const dup = await postTopic(baseUrl, cookie, {
      name: '  arctic SHIPPING ',
      kind: 'undesired',
    });
    assert.equal(dup.status, 409);
    const body = (await dup.json()) as { ok: false; error: string };
    assert.equal(body.ok, false);
    assert.match(body.error, /already exists/);
  } finally {
    await close();
  }
});

test('POST /api/topics requires session', async () => {
  const { baseUrl, close } = await startTopicsServer();
  try {
    const resp = await postTopic(baseUrl, '', {
      name: 'No session',
      kind: 'desired',
      level: 'watch',
    });
    assert.equal(resp.status, 401);
  } finally {
    await close();
  }
});

test('PATCH /api/topics/:id returns 409 when renaming onto another topic', async () => {
  const { baseUrl, close } = await startTopicsServer();
  try {
    const cookie = await login(baseUrl);
    const resp = await patchTopic(baseUrl, cookie, 'iran', { name: 'Israel' });
    assert.equal(resp.status, 409);
    const body = (await resp.json()) as { ok: false; error: string };
    assert.equal(body.ok, false);
    assert.match(body.error, /already exists/);
    assert.match(body.error, /Israel/);
  } finally {
    await close();
  }
});

test('PATCH /api/topics/:id updates, 404s unknown ids, 400s invalid bodies', async () => {
  const { baseUrl, close } = await startTopicsServer();
  try {
    const cookie = await login(baseUrl);

    const resp = await patchTopic(baseUrl, cookie, 'iran', { level: 'watch' });
    assert.equal(resp.status, 200);
    const body = (await resp.json()) as { ok: true; topic: TopicBody; topics: TopicBody[] };
    assert.equal(body.ok, true);
    assert.equal(body.topic.id, 'iran');
    assert.equal(body.topic.level, 'watch');
    assert.equal(body.topics.length, 23);
    const iran = (await listTopics(baseUrl, cookie)).find((t) => t.id === 'iran');
    assert.equal(iran?.level, 'watch');

    const missing = await patchTopic(baseUrl, cookie, 'no-such-topic', { level: 'watch' });
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { ok: false, error: 'topic not found' });

    const invalid = await patchTopic(baseUrl, cookie, 'iran', { kind: 'bogus' });
    assert.equal(invalid.status, 400);
    const invalidBody = (await invalid.json()) as { ok: false; error: string };
    assert.equal(invalidBody.ok, false);
    assert.match(invalidBody.error, /kind/);
  } finally {
    await close();
  }
});

test('DELETE /api/topics/:id removes a topic idempotently', async () => {
  const { baseUrl, close } = await startTopicsServer();
  try {
    const cookie = await login(baseUrl);

    const first = await fetch(`${baseUrl}/api/topics/iran`, {
      method: 'DELETE',
      headers: { cookie },
    });
    assert.equal(first.status, 200);
    const firstBody = (await first.json()) as {
      ok: true;
      removed: boolean;
      topics: TopicBody[];
    };
    assert.equal(firstBody.ok, true);
    assert.equal(firstBody.removed, true);
    assert.equal(firstBody.topics.length, 22);
    assert.ok(!(await listTopics(baseUrl, cookie)).some((t) => t.id === 'iran'));

    const repeat = await fetch(`${baseUrl}/api/topics/iran`, {
      method: 'DELETE',
      headers: { cookie },
    });
    assert.equal(repeat.status, 200);
    const repeatBody = (await repeat.json()) as { ok: true; removed: boolean };
    assert.equal(repeatBody.removed, false);
  } finally {
    await close();
  }
});

// --- Less like this (NEWS-90) ----------------------------------------------

type LessLikeThisBody = {
  ok: boolean;
  created?: boolean;
  error?: string;
  topic?: TopicBody & { keywords: string[]; description: string; notes: string };
  topics?: TopicBody[];
};

async function startLessLikeThisServer(
  articles: Article[],
  overrides: Partial<CreateAppDeps> = {},
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const topicsPath = tempTopicsPath();
  const { createApp } = await import('./app.js');
  const app = createApp({
    readArticles: async () => articles,
    readTopics: async () => await readTopics({ topicsPath }),
    createTopic: async (fields) => await createTopic(fields, { topicsPath }),
    ...overrides,
  });
  return await startServer(app);
}

function postLessLikeThis(baseUrl: string, articleId: string, body: unknown, cookie?: string) {
  return fetch(`${baseUrl}/api/brief/stories/${encodeURIComponent(articleId)}/less-like-this`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

function lessArticles(): Article[] {
  return [
    briefArticle('mail', { title: 'Royal row deepens', publisherDomain: 'www.dailymail.co.uk' }),
    briefArticle('usmail', { title: 'US edition story', publisherDomain: 'us.dailymail.co.uk' }),
    briefArticle('nodomain', { publisherDomain: null }),
    briefArticle('long', { title: 'L'.repeat(600) }),
  ];
}

test('POST /api/brief/stories/:articleId/less-like-this requires session', async () => {
  const { baseUrl, close } = await startLessLikeThisServer(lessArticles());
  try {
    const resp = await postLessLikeThis(baseUrl, 'mail', { kind: 'outlet' });
    assert.equal(resp.status, 401);
  } finally {
    await close();
  }
});

test('POST /api/brief/stories/:articleId/less-like-this 400s bad kind and no outlet, 404s unknown stories', async () => {
  const { baseUrl, close } = await startLessLikeThisServer(lessArticles());
  try {
    const cookie = await login(baseUrl);
    for (const body of [{}, { kind: 'mute' }, { kind: 'OUTLET' }]) {
      const resp = await postLessLikeThis(baseUrl, 'mail', body, cookie);
      assert.equal(resp.status, 400);
      assert.deepEqual(await resp.json(), { ok: false, error: 'kind must be outlet or subject' });
    }

    const missing = await postLessLikeThis(baseUrl, 'no-such-story', { kind: 'outlet' }, cookie);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { ok: false, error: 'story_not_found' });

    const noOutlet = await postLessLikeThis(baseUrl, 'nodomain', { kind: 'outlet' }, cookie);
    assert.equal(noOutlet.status, 400);
    assert.deepEqual(await noOutlet.json(), { ok: false, error: 'no_outlet' });
  } finally {
    await close();
  }
});

test('POST /api/brief/stories/:articleId/less-like-this outlet creates a block once, then dedupes', async () => {
  const { baseUrl, close } = await startLessLikeThisServer(lessArticles());
  try {
    const cookie = await login(baseUrl);
    const first = await postLessLikeThis(baseUrl, 'mail', { kind: 'outlet' }, cookie);
    assert.equal(first.status, 201);
    const created = (await first.json()) as LessLikeThisBody;
    assert.equal(created.ok, true);
    assert.equal(created.created, true);
    assert.equal(created.topic!.name, 'dailymail.co.uk');
    assert.equal(created.topic!.kind, 'undesired');
    assert.deepEqual(created.topic!.keywords, ['dailymail.co.uk']);
    assert.equal(created.topic!.description, 'Outlet blocked from the Brief.');
    assert.equal(created.topic!.notes, 'Added with Less like this on: Royal row deepens');
    assert.ok(created.topics!.some((t) => t.id === created.topic!.id));
    assert.ok((await listTopics(baseUrl, cookie)).some((t) => t.id === created.topic!.id));

    for (const id of ['mail', 'usmail']) {
      const again = await postLessLikeThis(baseUrl, id, { kind: 'outlet' }, cookie);
      assert.equal(again.status, 200);
      const body = (await again.json()) as LessLikeThisBody;
      assert.equal(body.ok, true);
      assert.equal(body.created, false);
      assert.equal(body.topic!.id, created.topic!.id);
      assert.equal(body.topics!.length, created.topics!.length);
    }
  } finally {
    await close();
  }
});

test('POST /api/brief/stories/:articleId/less-like-this subject creates an undesired topic; validation and conflicts map to 400 / 409', async () => {
  const { baseUrl, close } = await startLessLikeThisServer(lessArticles());
  try {
    const cookie = await login(baseUrl);
    const resp = await postLessLikeThis(
      baseUrl,
      'long',
      { kind: 'subject', name: 'Royal family', keywords: ['royal'], description: 'Palace news' },
      cookie,
    );
    assert.equal(resp.status, 201);
    const body = (await resp.json()) as LessLikeThisBody;
    assert.equal(body.created, true);
    assert.equal(body.topic!.name, 'Royal family');
    assert.equal(body.topic!.kind, 'undesired');
    assert.equal(body.topic!.level, null);
    assert.deepEqual(body.topic!.keywords, ['royal']);
    assert.equal(body.topic!.description, 'Palace news');
    assert.equal(body.topic!.notes.length, 500);
    assert.ok(body.topic!.notes.startsWith('Added with Less like this on: LLL'));
    assert.ok(body.topic!.notes.endsWith('L…'));

    const invalid = await postLessLikeThis(baseUrl, 'mail', { kind: 'subject', name: '' }, cookie);
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { ok: false, error: 'name is required' });

    const dup = await postLessLikeThis(baseUrl, 'mail', { kind: 'subject', name: 'royal FAMILY' }, cookie);
    assert.equal(dup.status, 409);
    const dupBody = (await dup.json()) as LessLikeThisBody;
    assert.equal(dupBody.ok, false);
    assert.match(dupBody.error!, /already exists/);
  } finally {
    await close();
  }
});

test('POST /api/brief/stories/:articleId/less-like-this store write failure → 500', async () => {
  const { baseUrl, close } = await startLessLikeThisServer(lessArticles(), {
    createTopic: async () => {
      throw new Error('disk full');
    },
  });
  try {
    const cookie = await login(baseUrl);
    const resp = await postLessLikeThis(baseUrl, 'mail', { kind: 'outlet' }, cookie);
    assert.equal(resp.status, 500);
    assert.deepEqual(await resp.json(), { ok: false, error: 'disk full' });
  } finally {
    await close();
  }
});

function triageRecordFixture(articleId: string, triagedAt: string): TriageRecord {
  return {
    articleId,
    status: 'dropped',
    reason: 'off_topic',
    stage: 'keyword',
    final: true,
    topicIds: [],
    labels: [],
    duplicateOf: null,
    memberIds: [],
    outletCount: null,
    significance: null,
    bodyChecked: false,
    jevCalls: 0,
    triagedAt,
  };
}

// --- Topic Brief (NEWS-88) -------------------------------------------------

const BRIEF_NOW = new Date('2026-09-30T12:00:00.000Z');
const BRIEF_RECENT = '2026-09-30T10:00:00.000Z';

function briefArticle(id: string, overrides: Partial<Article> = {}): Article {
  return {
    id,
    title: `Headline ${id}`,
    sourceKind: 'rss',
    canonicalUrl: `https://cfp.example/${id}`,
    citations: [],
    publisherUrl: `https://${id}.example.com/story`,
    publisherDomain: `${id}.example.com`,
    handle: null,
    publishedAt: BRIEF_RECENT,
    snippet: '',
    bodyText: null,
    bodyStatus: 'unavailable',
    publisherTitle: null,
    imageUrl: null,
    imageCaption: null,
    imageCredit: null,
    clusterId: null,
    fetchedAt: BRIEF_RECENT,
    classification: null,
    classifiedAt: null,
    classifyError: null,
    ...overrides,
  };
}

function briefTopic(id: string, overrides: Partial<Topic> = {}): Topic {
  return {
    id,
    name: id.toUpperCase(),
    kind: 'desired',
    level: 'core',
    description: '',
    keywords: [],
    searchQuery: id,
    sections: [],
    notes: '',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  };
}

function keptRecord(
  id: string,
  topicIds: string[],
  overrides: Partial<TriageRecord> = {},
): TriageRecord {
  return {
    ...triageRecordFixture(id, BRIEF_RECENT),
    status: 'kept',
    reason: null,
    stage: 'manual',
    topicIds,
    outletCount: 1,
    significance: 1,
    ...overrides,
  };
}

function triageStoreOf(records: TriageRecord[]): TriageStore {
  return { records: Object.fromEntries(records.map((r) => [r.articleId, r])), updatedAt: null };
}

type BriefFixture = {
  articles: Article[];
  records?: TriageRecord[];
  topics?: Topic[];
  meta?: StoreMeta;
  seen?: BriefSeenStore;
};

/** Store reads shared by the Kite brief router and createApp (same dep names). */
function briefReads(f: BriefFixture) {
  return {
    readArticles: async () => f.articles,
    readTriage: async () => triageStoreOf(f.records ?? []),
    readTopics: async () => ({ topics: f.topics ?? [briefTopic('t1')], updatedAt: null }),
    readMuteRules: async () => ({ rules: [], updatedAt: null }),
    readBriefSeen: async () => f.seen ?? { seen: {}, updatedAt: null },
    readMeta: async (): Promise<StoreMeta> => f.meta ?? { lastFetchAt: null, lastError: null },
    now: () => BRIEF_NOW,
  };
}

async function startBriefRouter(
  f: BriefFixture,
  extra: CreateKiteBriefRouterDeps = {},
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = express();
  // Both Brief routers as a signed-in reader reaches them (NEWS-365); accountRoutes.test.ts covers signed out.
  app.use((req, _res, next) => {
    req.session = { authenticated: true, sid: 'test-session', iat: Date.now() } as typeof req.session;
    next();
  });
  const deps: CreateKiteBriefRouterDeps = {
    ...briefReads(f),
    ...extra,
  };
  app.use('/api', createBriefOverviewRouter(deps));
  app.use('/api', createKiteBriefRouter(deps));
  return await startServer(app);
}

async function getJson<T>(url: string, cookie = ''): Promise<T> {
  const resp = await fetch(url, { headers: { cookie } });
  assert.equal(resp.status, 200, url);
  return (await resp.json()) as T;
}

test('GET /api/categories/metadata and /api/chaos/history: owned Brief category, no chaos history', async () => {
  const { baseUrl, close } = await startBriefRouter({ articles: [] });
  try {
    const metadata = await getJson<unknown>(`${baseUrl}/api/categories/metadata`);
    assert.deepEqual(metadata, {
      categories: [
        { categoryId: 'world', categoryType: 'core', isCore: true, displayName: 'Brief' },
      ],
    });
    assert.deepEqual(await getJson<unknown>(`${baseUrl}/api/chaos/history?days=7`), []);
  } finally {
    await close();
  }
});

test('Kite brief: non-empty store with no kept records → zero stories, category still world / Brief', async () => {
  const { baseUrl, close } = await startBriefRouter({
    articles: [briefArticle('a1')],
    records: [triageRecordFixture('a1', BRIEF_RECENT)],
  });
  try {
    const categories = await getJson<KiteBatchCategoriesResponse>(
      `${baseUrl}/api/batches/owned-latest/categories`,
    );
    assert.equal(categories.categories.length, 1);
    assert.equal(categories.categories[0]!.categoryId, 'world');
    assert.equal(categories.categories[0]!.categoryName, 'Brief');
    assert.equal(categories.categories[0]!.clusterCount, 0);

    const body = await getJson<KiteBatchStoriesResponse>(
      `${baseUrl}/api/batches/owned-latest/categories/world/stories`,
    );
    assert.deepEqual(body.stories, []);

    const missing = await fetch(`${baseUrl}/api/batches/latest/categories/sports/stories`);
    assert.equal(missing.status, 404);
  } finally {
    await close();
  }
});

test('Kite brief via createApp: kept stories only (dropped ones gone), limit ignored, timestamp = last success', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const lastSuccess = {
    trigger: 'timer' as const,
    startedAt: '2026-09-30T11:00:00.000Z',
    completedAt: '2026-09-30T11:02:00.000Z',
    ok: true,
    error: null,
  };
  const { createApp } = await import('./app.js');
  const app = createApp(
    briefReads({
      articles: [briefArticle('dropped'), briefArticle('k1'), briefArticle('k2')],
      records: [
        triageRecordFixture('dropped', BRIEF_RECENT),
        keptRecord('k1', ['t1'], { significance: 2 }),
        keptRecord('k2', ['t1']),
      ],
      meta: { lastFetchAt: null, lastError: null, refresh: { last: lastSuccess, lastSuccess } },
    }),
  );
  const { baseUrl, close } = await startServer(app);
  try {
    const cookie = await login(baseUrl);
    const body = await getJson<KiteBatchStoriesResponse>(
      `${baseUrl}/api/batches/latest/categories/world/stories?limit=1`,
      cookie,
    );
    assert.deepEqual(
      body.stories.map((s) => s.id),
      ['k1', 'k2'],
    );
    assert.equal(body.stories[0]!.category, 'T1');
    assert.equal(body.stories[0]!.informed_topic_name, 'T1');
    assert.notEqual(body.stories[0]!.category.toLowerCase(), 'world');
    assert.equal(body.stories[0]!.informed_topic_id, 't1');
    assert.equal(body.timestamp, Date.parse(lastSuccess.completedAt) / 1000);

    const categories = await getJson<KiteBatchCategoriesResponse>(
      `${baseUrl}/api/batches/latest/categories`,
      cookie,
    );
    assert.equal(categories.categories[0]!.clusterCount, 2);

    const batch = await getJson<{ id: string; totalReadCount: number }>(
      `${baseUrl}/api/batches/latest`,
      cookie,
    );
    assert.equal(batch.id, 'owned-latest');
    assert.equal(batch.totalReadCount, 2);
  } finally {
    await close();
  }
});

test('GET /api/brief/overview: sections with More split, quiet, topics, version', async () => {
  const { baseUrl, close } = await startBriefRouter({
    articles: ['c1', 'c2', 'c3', 'c4', 'w1'].map((id) => briefArticle(id)),
    records: [
      keptRecord('c1', ['core']),
      keptRecord('c2', ['core']),
      keptRecord('c3', ['core', 'watch']),
      keptRecord('c4', ['core']),
      keptRecord('w1', ['watch']),
    ],
    topics: [
      briefTopic('watch', { name: 'Gas prices', level: 'watch' }),
      briefTopic('core', { name: 'Iran' }),
      briefTopic('quiet', { name: 'Palantir' }),
    ],
  });
  try {
    const resp = await fetch(`${baseUrl}/api/brief/overview`);
    assert.equal(resp.status, 200);
    assert.match(resp.headers.get('cache-control') ?? '', /no-store/);
    const overview: unknown = await resp.json();
    assert.deepEqual(overview, {
      ok: true,
      notices: [],
      sections: [
        { topicId: 'core', name: 'Iran', level: 'core', storyIds: ['c1', 'c2', 'c3'], moreIds: ['c4'] },
        { topicId: 'watch', name: 'Gas prices', level: 'watch', storyIds: ['w1'], moreIds: [] },
      ],
      quiet: [{ id: 'quiet', name: 'Palantir', level: 'core' }],
      // NEWS-312: one row per desired topic.
      topics: [
        { topicId: 'core', name: 'Iran', level: 'core', shown: 4, lastNewAt: BRIEF_RECENT, keywords: [] },
        { topicId: 'watch', name: 'Gas prices', level: 'watch', shown: 1, lastNewAt: BRIEF_RECENT, keywords: [] },
        { topicId: 'quiet', name: 'Palantir', level: 'core', shown: 0, lastNewAt: null, keywords: [] },
      ],
      version: readAppVersion(),
      signedIn: true,
    });
  } finally {
    await close();
  }
});

test('NEWS-572: stories kept by the retired topic scoring are not shown, and nothing says a provider is missing', async () => {
  const { baseUrl, close } = await startBriefRouter({
    articles: ['scored', 'added'].map((id) => briefArticle(id)),
    records: [
      keptRecord('scored', ['t1'], { stage: 'headline', significance: 2, outletCount: 5 }),
      keptRecord('added', ['t1']),
    ],
  });
  try {
    const body = await getJson<KiteBatchStoriesResponse>(
      `${baseUrl}/api/batches/latest/categories/world/stories`,
    );
    assert.deepEqual(body.stories.map((s) => s.id), ['added']);
    const overview = await getJson<{ notices: string[]; topics: Array<{ shown: number }> }>(
      `${baseUrl}/api/brief/overview`,
    );
    assert.deepEqual(overview.notices, []);
    assert.deepEqual(overview.topics.map((t) => t.shown), [1]);
  } finally {
    await close();
  }
});

test('Kite brief: unreadable seen store degrades to empty with an overview notice', async () => {
  const { baseUrl, close } = await startBriefRouter(
    {
      articles: ['k1', 'k2'].map((id) => briefArticle(id)),
      records: [keptRecord('k1', ['t1']), keptRecord('k2', ['t1'])],
    },
    {
      readBriefSeen: async () => {
        throw new Error('corrupt seen');
      },
    },
  );
  try {
    const body = await getJson<KiteBatchStoriesResponse>(
      `${baseUrl}/api/batches/latest/categories/world/stories`,
    );
    assert.deepEqual(body.stories.map((s) => s.id).sort(), ['k1', 'k2']);
    const overview = await getJson<{ notices: string[] }>(`${baseUrl}/api/brief/overview`);
    assert.deepEqual(overview.notices, ['Read history unavailable (brief-seen.json unreadable)']);
  } finally {
    await close();
  }
});

test('GET /api/brief/overview signedIn follows the session cookie', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const { createApp } = await import('./app.js');
  const app = createApp(briefReads({ articles: [] }));
  const { baseUrl, close } = await startServer(app);
  try {
    const anon = await fetch(`${baseUrl}/api/brief/overview`);
    assert.equal(anon.status, 200);
    assert.equal(((await anon.json()) as { signedIn: boolean }).signedIn, false);

    const cookie = await login(baseUrl);
    const authed = await fetch(`${baseUrl}/api/brief/overview`, { headers: { cookie } });
    assert.equal(authed.status, 200);
    assert.equal(((await authed.json()) as { signedIn: boolean }).signedIn, true);
  } finally {
    await close();
  }
});

test('Kite brief: unreadable triage store still fails with 500', async () => {
  const { baseUrl, close } = await startBriefRouter(
    { articles: [briefArticle('k1')] },
    {
      readTriage: async () => {
        throw new Error('corrupt triage');
      },
    },
  );
  try {
    const resp = await fetch(`${baseUrl}/api/brief/overview`);
    assert.equal(resp.status, 500);
  } finally {
    await close();
  }
});

async function startSeenServer(f: BriefFixture & {
  updateBriefSeen?: CreateAppDeps['updateBriefSeen'];
}): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  let disk: BriefSeenStore = structuredClone(f.seen ?? { seen: {}, updatedAt: null });
  const { createApp } = await import('./app.js');
  const app = createApp({
    ...briefReads(f),
    readBriefSeen: async () => structuredClone(disk),
    updateBriefSeen:
      f.updateBriefSeen ??
      (async (mutate) => {
        disk = await mutate(structuredClone(disk));
        return disk;
      }),
  });
  return await startServer(app);
}

function postJson(baseUrl: string, route: string, body: unknown, cookie?: string) {
  return fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

test('POST /api/brief/seen requires session', async () => {
  let writes = 0;
  const { baseUrl, close } = await startSeenServer({
    articles: [],
    updateBriefSeen: async (mutate) => {
      writes += 1;
      return mutate({ seen: {}, updatedAt: null });
    },
  });
  try {
    const resp = await postJson(baseUrl, '/api/brief/seen', { articleIds: ['k1'] });
    assert.equal(resp.status, 401);
    assert.equal(writes, 0);
  } finally {
    await close();
  }
});

test('POST /api/brief/seen returns 400 on bad bodies', async () => {
  let writes = 0;
  const { baseUrl, close } = await startSeenServer({
    articles: [],
    updateBriefSeen: async (mutate) => {
      writes += 1;
      return mutate({ seen: {}, updatedAt: null });
    },
  });
  try {
    const cookie = await login(baseUrl);
    const bad: unknown[] = [
      {},
      { articleIds: 'k1' },
      { articleIds: [] },
      { articleIds: ['k1', 7] },
      { articleIds: ['k1', '  '] },
      { articleIds: Array.from({ length: 101 }, (_, i) => `id${i}`) },
    ];
    for (const body of bad) {
      const resp = await postJson(baseUrl, '/api/brief/seen', body, cookie);
      assert.equal(resp.status, 400, JSON.stringify(body).slice(0, 40));
      const json = (await resp.json()) as { ok: boolean };
      assert.equal(json.ok, false);
    }
    assert.equal(writes, 0);

    const max = await postJson(
      baseUrl,
      '/api/brief/seen',
      { articleIds: Array.from({ length: 100 }, (_, i) => `id${i}`) },
      cookie,
    );
    assert.equal(max.status, 200);
  } finally {
    await close();
  }
});

test('POST /api/brief/seen records kept-record snapshots, ignores unknown ids, prunes', async () => {
  const written: BriefSeenStore[] = [];
  const { baseUrl, close } = await startSeenServer({
    articles: [],
    records: [
      keptRecord('k1', ['t1'], { outletCount: 3, significance: 1.4 }),
      keptRecord('k-recent', ['t1']),
      keptRecord('k-old', ['t1']),
      triageRecordFixture('dropped', BRIEF_RECENT),
    ],
    seen: {
      seen: {
        'k-recent': { seenAt: '2026-09-25T00:00:00.000Z', outletCount: 1, significance: 1 },
        'k-old': { seenAt: '2026-09-20T00:00:00.000Z', outletCount: 1, significance: 1 },
        gone: { seenAt: '2026-09-29T00:00:00.000Z', outletCount: 1, significance: 1 },
      },
      updatedAt: null,
    },
    updateBriefSeen: async (mutate) => {
      const next = await mutate({
        seen: {
          'k-recent': { seenAt: '2026-09-25T00:00:00.000Z', outletCount: 1, significance: 1 },
          'k-old': { seenAt: '2026-09-20T00:00:00.000Z', outletCount: 1, significance: 1 },
          gone: { seenAt: '2026-09-29T00:00:00.000Z', outletCount: 1, significance: 1 },
        },
        updatedAt: null,
      });
      written.push(next);
      return next;
    },
  });
  try {
    const cookie = await login(baseUrl);
    const resp = await postJson(
      baseUrl,
      '/api/brief/seen',
      { articleIds: ['k1', 'unknown', 'dropped'] },
      cookie,
    );
    assert.equal(resp.status, 200);
    assert.deepEqual(await resp.json(), { ok: true, recorded: 1 });
    assert.equal(written.length, 1);
    assert.deepEqual(written[0], {
      seen: {
        'k-recent': { seenAt: '2026-09-25T00:00:00.000Z', outletCount: 1, significance: 1 },
        k1: { seenAt: BRIEF_NOW.toISOString(), outletCount: 3, significance: 1.4 },
      },
      updatedAt: BRIEF_NOW.toISOString(),
    });
  } finally {
    await close();
  }
});

test('NEWS-157 POST /api/brief/seen serializes concurrent marks so none are lost', async () => {
  let disk: BriefSeenStore = { seen: {}, updatedAt: null };
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  const { enqueueFileWrite } = await import('./store/jsonFileQueue.js');
  const queueKey = path.join(mkdtempSync(path.join(tmpdir(), 'brief-seen-q-')), 'brief-seen.json');
  const { createApp } = await import('./app.js');
  const app = createApp({
    ...briefReads({
      articles: [],
      records: ['k1', 'k2', 'k3'].map((id) => keptRecord(id, ['t1'])),
    }),
    updateBriefSeen: (mutate) =>
      enqueueFileWrite(queueKey, async () => {
        const snapshot = structuredClone(disk);
        await new Promise((resolve) => setTimeout(resolve, 10));
        const next = await mutate(snapshot);
        await new Promise((resolve) => setTimeout(resolve, 5));
        disk = next;
        return next;
      }),
  });
  const { baseUrl, close } = await startServer(app);
  try {
    const cookie = await login(baseUrl);
    const responses = await Promise.all(
      ['k1', 'k2', 'k3'].map((id) => postJson(baseUrl, '/api/brief/seen', { articleIds: [id] }, cookie)),
    );
    for (const resp of responses) assert.equal(resp.status, 200);
    assert.deepEqual(Object.keys(disk.seen).sort(), ['k1', 'k2', 'k3']);
  } finally {
    await close();
  }
});

const SEEN_ENTRY = { seenAt: '2026-09-30T11:30:00.000Z', outletCount: 1, significance: 1 };
const SEEN_BOUNDARY_META: StoreMeta = {
  lastFetchAt: null,
  lastError: null,
  refresh: {
    last: { trigger: 'manual', startedAt: '2026-09-30T11:00:00.000Z', completedAt: '2026-09-30T11:05:00.000Z', ok: true, error: null },
    lastSuccess: { trigger: 'manual', startedAt: '2026-09-30T11:00:00.000Z', completedAt: '2026-09-30T11:05:00.000Z', ok: true, error: null },
  },
};

test('NEWS-206 DELETE /api/brief/seen/:id requires session', async () => {
  let writes = 0;
  const { baseUrl, close } = await startSeenServer({
    articles: [],
    updateBriefSeen: async (mutate) => {
      writes += 1;
      return mutate({ seen: {}, updatedAt: null });
    },
  });
  try {
    const resp = await fetch(`${baseUrl}/api/brief/seen/k1`, { method: 'DELETE' });
    assert.equal(resp.status, 401);
    assert.equal(writes, 0);
  } finally {
    await close();
  }
});

test('NEWS-206 DELETE /api/brief/seen/:id clears the record and is idempotent', async () => {
  const { baseUrl, close } = await startSeenServer({
    articles: [briefArticle('k1'), briefArticle('k2')],
    records: [keptRecord('k1', ['t1']), keptRecord('k2', ['t1'])],
    meta: SEEN_BOUNDARY_META,
    seen: { seen: { k1: SEEN_ENTRY, k2: SEEN_ENTRY }, updatedAt: null },
  });
  try {
    const cookie = await login(baseUrl);
    const first = await fetch(`${baseUrl}/api/brief/seen/k1`, { method: 'DELETE', headers: { cookie } });
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { ok: true, cleared: 1 });
    const again = await fetch(`${baseUrl}/api/brief/seen/k1`, { method: 'DELETE', headers: { cookie } });
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { ok: true, cleared: 0 });
    const unknown = await fetch(`${baseUrl}/api/brief/seen/nope`, { method: 'DELETE', headers: { cookie } });
    assert.equal(unknown.status, 200);

    const body = await getJson<KiteBatchStoriesResponse>(
      `${baseUrl}/api/batches/latest/categories/world/stories`,
      cookie,
    );
    const byId = Object.fromEntries(body.stories.map((s) => [s.id, s]));
    assert.equal(byId.k1!.informed_seen, undefined);
    assert.equal(byId.k2!.informed_seen, true);
  } finally {
    await close();
  }
});

/** fetch() adds Cache-Control: no-cache to conditional requests, which defeats 304; use node:http. */
function conditionalGet(
  url: string,
  ifNoneMatch: string,
  cookie: string,
): Promise<{ status: number; etag: string | null; body: string }> {
  return new Promise((resolve, reject) => {
    httpGet(url, { headers: { 'if-none-match': ifNoneMatch, cookie } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, etag: res.headers.etag ?? null, body }),
      );
    }).on('error', reject);
  });
}

test('NEWS-206 stories list carries seen state and its ETag changes on seen / unseen', async () => {
  const { baseUrl, close } = await startSeenServer({
    articles: [briefArticle('k1')],
    records: [keptRecord('k1', ['t1'])],
    meta: SEEN_BOUNDARY_META,
  });
  const url = `${baseUrl}/api/batches/latest/categories/world/stories`;
  try {
    const cookie = await login(baseUrl);
    const unread = await fetch(url, { headers: { cookie } });
    const unreadTag = unread.headers.get('etag');
    assert.ok(unreadTag);
    const unreadBody = (await unread.json()) as KiteBatchStoriesResponse;
    assert.equal(unreadBody.stories[0]!.informed_seen, undefined);
    assert.equal(unreadBody.stories[0]!.informed_seen_at, undefined);
    assert.equal((await conditionalGet(url, unreadTag, cookie)).status, 304);

    const mark = await postJson(baseUrl, '/api/brief/seen', { articleIds: ['k1'] }, cookie);
    assert.equal(mark.status, 200);
    const read = await conditionalGet(url, unreadTag, cookie);
    assert.equal(read.status, 200);
    assert.notEqual(read.etag, unreadTag);
    const readBody = JSON.parse(read.body) as KiteBatchStoriesResponse;
    assert.equal(readBody.stories[0]!.informed_seen, true);
    assert.equal(readBody.stories[0]!.informed_seen_at, BRIEF_NOW.toISOString());

    await fetch(`${baseUrl}/api/brief/seen/k1`, { method: 'DELETE', headers: { cookie } });
    const back = await conditionalGet(url, read.etag!, cookie);
    assert.equal(back.status, 200);
    assert.equal(back.etag, unreadTag);
  } finally {
    await close();
  }
});

test('CORS: unset CORS_ORIGINS sends no CORS headers; listed origins get them with credentials (NEWS-267)', async () => {
  const prior = process.env.CORS_ORIGINS;
  const { createApp } = await import('./app.js');
  const probe = async (origin: string): Promise<Response> => {
    const { baseUrl, close } = await startServer(createApp({}));
    try {
      return await fetch(`${baseUrl}/healthz`, { headers: { Origin: origin } });
    } finally {
      await close();
    }
  };
  try {
    delete process.env.CORS_ORIGINS;
    const unset = await probe('https://evil.example');
    assert.equal(unset.headers.get('access-control-allow-origin'), null);

    process.env.CORS_ORIGINS = 'https://news.example, http://localhost:5173';
    const evil = await probe('https://evil.example');
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
    assert.equal(evil.headers.get('access-control-allow-credentials'), null);

    const listed = await probe('http://localhost:5173');
    assert.equal(listed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(listed.headers.get('access-control-allow-credentials'), 'true');
  } finally {
    if (prior === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = prior;
  }
});

test('CORS: a CORS_ORIGINS entry with trailing slashes still allows that origin (NEWS-293)', async () => {
  const prior = process.env.CORS_ORIGINS;
  const { createApp } = await import('./app.js');
  const probe = async (origin: string): Promise<Response> => {
    const { baseUrl, close } = await startServer(createApp({}));
    try {
      return await fetch(`${baseUrl}/healthz`, { headers: { Origin: origin } });
    } finally {
      await close();
    }
  };
  try {
    process.env.CORS_ORIGINS = ' https://news.example/ , http://localhost:5173// , /// ';
    const listed = await probe('https://news.example');
    assert.equal(listed.headers.get('access-control-allow-origin'), 'https://news.example');
    assert.equal(listed.headers.get('access-control-allow-credentials'), 'true');

    const multi = await probe('http://localhost:5173');
    assert.equal(multi.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const evil = await probe('https://evil.example');
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
    assert.equal(evil.headers.get('access-control-allow-credentials'), null);

    // The Origin header is compared as sent: a slash on it does not match.
    const slashed = await probe('https://news.example/');
    assert.equal(slashed.headers.get('access-control-allow-origin'), null);

    process.env.CORS_ORIGINS = '///';
    const onlySlashes = await probe('https://news.example');
    assert.equal(onlySlashes.headers.get('access-control-allow-origin'), null);

    delete process.env.CORS_ORIGINS;
    const unset = await probe('https://news.example');
    assert.equal(unset.headers.get('access-control-allow-origin'), null);
  } finally {
    if (prior === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = prior;
  }
});
