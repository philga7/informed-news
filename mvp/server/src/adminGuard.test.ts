import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Accounts, SessionUser } from './auth/index.js';
import { createApp, type CreateAppDeps } from './app.js';
import type { RefreshRunner } from './services/index.js';
import type { Article } from './types/article.js';

/**
 * NEWS-445: shared topics, mutes, Refresh and the Brief's shared-store actions are
 * for the admin (OPERATOR_EMAIL) only; so is Like / Not relevant, its list included (NEWS-566). Anyone else signed in gets 404; no session,
 * and an agent token on a session route, get 401. Other reads stay open.
 */

const saved = {
  SESSION_SECRET: process.env.SESSION_SECRET,
  MVP_PASSWORD: process.env.MVP_PASSWORD,
  MVP_PASSWORD_HASH: process.env.MVP_PASSWORD_HASH,
};

before(() => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const PHIL: SessionUser = { id: 'u-phil', email: 'Phil@Example.com', displayName: 'Phil' };
const READER: SessionUser = { id: 'u-reader', email: 'reader@example.com', displayName: 'Reader' };
const OPERATOR_EMAIL = 'phil@example.com';

/** Two accounts, password "secret"; Phil is the operator account. */
function fakeAccounts(options: { failing?: boolean } = {}): Accounts {
  const users = [PHIL, READER];
  return {
    async prepare() {},
    async signIn(email, password) {
      const user = users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
      return user && password === 'secret' ? { user, stamp: `stamp-${user.id}` } : null;
    },
    hasOperator: true,
    async operator() {
      return { user: PHIL, stamp: `stamp-${PHIL.id}` };
    },
    async activeUser(id, stamp) {
      if (options.failing) throw new Error('database down');
      const user = users.find((u) => u.id === id);
      return user && stamp === `stamp-${user.id}` ? user : null;
    },
    async isRevoked() {
      if (options.failing) throw new Error('database down');
      return false;
    },
    async pendingUser() {
      if (options.failing) throw new Error('database down');
      return PHIL;
    },
    async revokeSession() {},
  };
}

type Calls = string[];

const TOPIC = {
  id: 't1',
  kind: 'desired',
  level: 'core',
  name: 'Iran',
  keywords: ['iran'],
  description: '',
  notes: '',
} as const;

function fakeRunner(calls: Calls): RefreshRunner {
  return {
    isRunning: () => false,
    runningSince: () => null,
    run: async () => {
      calls.push('refresh');
      return {
        trigger: 'manual',
        joined: false,
        startedAt: '2026-12-18T05:00:00.000Z',
        completedAt: '2026-12-18T05:00:01.000Z',
        fetch: {
          cfp: { feedUrl: 'x', limit: 1, fetched: 0, upserted: 0 },
          fetched: 0,
          tiers: {},
          clustered: 0,
          clusters: 0,
          curated: { skipped: true, sources: 0, fetched: 0, errors: [], upserted: 0 },
          topicSearch: { skipped: true, providers: [], fetched: 0, perTopic: [], errors: [], upserted: [] },
          triage: {
            skipped: true,
            candidates: 0,
            kept: 0,
            dropped: 0,
            byReason: {},
            jev: null,
            summaryBudget: null,
            errors: [],
          },
          articles: 0,
        },
        brief: { summaries: { budget: 0, used: 0, generated: 0, reused: 0, unavailable: 0, errors: [] } },
      } as unknown as Awaited<ReturnType<RefreshRunner['run']>>;
    },
  };
}

/** Every guarded route's store and service, faked; each records that it was reached. */
function fakeDeps(calls: Calls): CreateAppDeps {
  const article = { id: 'a1', title: 'A story', publisherDomain: 'outlet.example' } as Article;
  return {
    refreshRunner: fakeRunner(calls),
    readArticles: async () => {
      calls.push('readArticles');
      return [article];
    },
    readTopics: async () => ({ topics: [TOPIC], updatedAt: null }) as never,
    createTopic: (async () => {
      calls.push('createTopic');
      return { topic: TOPIC, topics: [TOPIC] };
    }) as never,
    updateTopic: (async () => {
      calls.push('updateTopic');
      return { topic: TOPIC, topics: [TOPIC] };
    }) as never,
    removeTopic: (async () => {
      calls.push('removeTopic');
      return { removed: true, topics: [] };
    }) as never,
    readMuteRules: async () => ({ rules: [], updatedAt: null }) as never,
    addMuteRule: (async () => {
      calls.push('addMuteRule');
      return { rules: [] };
    }) as never,
    removeMuteRule: (async () => {
      calls.push('removeMuteRule');
      return { rules: [] };
    }) as never,
    parseManualSeedBody: ((body: unknown) => {
      calls.push('parseManualSeedBody');
      return body;
    }) as never,
    createManualSeed: (async () => {
      calls.push('createManualSeed');
      return { article: { id: 'seed-1', clusterId: 'c-seed' }, topicId: 't1' };
    }) as never,
    removeManualSeed: (async () => {
      calls.push('removeManualSeed');
      return { ok: true };
    }) as never,
    getArticleById: async () => article,
    readTriage: async () => ({ records: {}, updatedAt: null }),
    feedbackTopicNames: async () => new Map(),
    readFeedback: (async () => {
      calls.push('readFeedback');
      return { entries: [], updatedAt: null };
    }) as never,
    createFeedback: (async () => {
      calls.push('createFeedback');
      return { replaced: false, entry: {}, entries: [] };
    }) as never,
    updateFeedback: (async () => {
      calls.push('updateFeedback');
      return { entry: {}, entries: [] };
    }) as never,
    removeFeedback: (async () => {
      calls.push('removeFeedback');
      return { entries: [] };
    }) as never,
  };
}

type Guarded = { name: string; method: string; path: string; body?: unknown; reaches: string };

const GUARDED: Guarded[] = [
  { name: 'create a topic', method: 'POST', path: '/api/topics', body: { kind: 'desired', level: 'core', name: 'Gaza', keywords: ['gaza'] }, reaches: 'createTopic' },
  { name: 'edit a topic', method: 'PATCH', path: '/api/topics/t1', body: { level: 'watch' }, reaches: 'updateTopic' },
  { name: 'remove a topic', method: 'DELETE', path: '/api/topics/t1', reaches: 'removeTopic' },
  { name: 'add a mute', method: 'POST', path: '/api/brief/mutes', body: { keyword: 'gossip' }, reaches: 'addMuteRule' },
  { name: 'remove a mute', method: 'DELETE', path: '/api/brief/mutes/m1', reaches: 'removeMuteRule' },
  { name: 'Refresh', method: 'POST', path: '/api/fetch', body: {}, reaches: 'refresh' },
  { name: 'Add story', method: 'POST', path: '/api/brief/seed', body: { topicId: 't1', url: 'https://x.example/a' }, reaches: 'createManualSeed' },
  { name: 'Less like this', method: 'POST', path: '/api/brief/stories/a1/less-like-this', body: { kind: 'outlet' }, reaches: 'createTopic' },
  { name: 'Remove', method: 'POST', path: '/api/brief/stories/seed-1/remove', body: {}, reaches: 'removeManualSeed' },
  { name: 'read feedback', method: 'GET', path: '/api/feedback', reaches: 'readFeedback' },
  { name: 'Like', method: 'POST', path: '/api/feedback', body: { itemId: 'a1', signal: 'like' }, reaches: 'createFeedback' },
  { name: 'edit feedback', method: 'PATCH', path: '/api/feedback/f1', body: { comment: 'mine now' }, reaches: 'updateFeedback' },
  { name: 'delete feedback', method: 'DELETE', path: '/api/feedback/f1', reaches: 'removeFeedback' },
];

async function serve(t: TestContext, deps: CreateAppDeps): Promise<string> {
  const server = createApp(deps).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function signIn(base: string, body: unknown): Promise<string> {
  const resp = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(resp.status, 200, `sign-in ${JSON.stringify(body)}`);
  return resp.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
}

function call(base: string, route: Guarded, headers: Record<string, string>): Promise<Response> {
  return fetch(`${base}${route.path}`, {
    method: route.method,
    headers: { 'content-type': 'application/json', ...headers },
    ...(route.body === undefined ? {} : { body: JSON.stringify(route.body) }),
  });
}

async function expectAllowed(base: string, cookie: string, calls: Calls): Promise<void> {
  for (const route of GUARDED) {
    calls.length = 0;
    const resp = await call(base, route, { cookie });
    assert.ok(resp.status >= 200 && resp.status < 300, `${route.name}: ${resp.status} ${await resp.text()}`);
    assert.ok(calls.includes(route.reaches), `${route.name} reached ${route.reaches}`);
  }
}

async function expectNotFound(base: string, headers: Record<string, string>, calls: Calls): Promise<void> {
  for (const route of GUARDED) {
    calls.length = 0;
    const resp = await call(base, route, headers);
    assert.equal(resp.status, 404, route.name);
    assert.deepEqual(await resp.json(), { ok: false, error: 'not found' }, route.name);
    assert.deepEqual(calls, [], `${route.name} touched nothing`);
  }
}

test('the operator account (email sign-in) passes every guarded route', async (t) => {
  const calls: Calls = [];
  const base = await serve(t, { ...fakeDeps(calls), accounts: fakeAccounts(), operatorEmail: OPERATOR_EMAIL });
  const cookie = await signIn(base, { email: 'phil@example.com', password: 'secret' });
  await expectAllowed(base, cookie, calls);
});

test('the password-only sign-in that resolves to the operator account passes', async (t) => {
  const calls: Calls = [];
  const base = await serve(t, { ...fakeDeps(calls), accounts: fakeAccounts(), operatorEmail: ` ${OPERATOR_EMAIL.toUpperCase()} ` });
  const cookie = await signIn(base, { password: 'pw' });
  await expectAllowed(base, cookie, calls);
});

test('a signed-in reader who is not the admin gets 404 on every guarded route and changes nothing', async (t) => {
  const calls: Calls = [];
  const base = await serve(t, { ...fakeDeps(calls), accounts: fakeAccounts(), operatorEmail: OPERATOR_EMAIL });
  const cookie = await signIn(base, { email: READER.email, password: 'secret' });
  await expectNotFound(base, { cookie }, calls);
});

test('reads and per-reader routes stay open to a non-admin reader', async (t) => {
  const calls: Calls = [];
  const base = await serve(t, { ...fakeDeps(calls), accounts: fakeAccounts(), operatorEmail: OPERATOR_EMAIL });
  const cookie = await signIn(base, { email: READER.email, password: 'secret' });

  const topics = await fetch(`${base}/api/topics`, { headers: { cookie } });
  assert.equal(topics.status, 200);
  assert.deepEqual(((await topics.json()) as { topics: unknown }).topics, [TOPIC]);

  const mutes = await fetch(`${base}/api/brief/mutes`, { headers: { cookie } });
  assert.equal(mutes.status, 200);

  // Follow / Hide is per reader (NEWS-363); without a database it answers 503, not the guard's 404.
  const follow = await fetch(`${base}/api/topics/t1/follow-state`, {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ state: 'follow' }),
  });
  assert.notEqual(follow.status, 404);
});

test('no session, and an agent token on a session route, get 401 and change nothing', async (t) => {
  const calls: Calls = [];
  const base = await serve(t, { ...fakeDeps(calls), accounts: fakeAccounts(), operatorEmail: OPERATOR_EMAIL });
  for (const headers of [{}, { authorization: 'Bearer agent-token-123' }] as Record<string, string>[]) {
    for (const route of GUARDED) {
      calls.length = 0;
      const resp = await call(base, route, headers);
      assert.equal(resp.status, 401, `${route.name} ${JSON.stringify(headers)}`);
      assert.deepEqual(calls, [], route.name);
    }
  }
});

test('with OPERATOR_EMAIL unset, no account is the admin', async (t) => {
  const calls: Calls = [];
  const base = await serve(t, { ...fakeDeps(calls), accounts: fakeAccounts() });
  const cookie = await signIn(base, { email: 'phil@example.com', password: 'secret' });
  await expectNotFound(base, { cookie }, calls);
});

test('with OPERATOR_EMAIL unset, the password-only sign-in is not the admin either', async (t) => {
  const calls: Calls = [];
  const accounts = { ...fakeAccounts(), hasOperator: false, operator: async () => null };
  const base = await serve(t, { ...fakeDeps(calls), accounts });
  const cookie = await signIn(base, { password: 'pw' });
  await expectNotFound(base, { cookie }, calls);
});

test('a password sign-in made while the operator lookup failed is not the admin while the database stays down', async (t) => {
  const calls: Calls = [];
  const down: Accounts = {
    ...fakeAccounts(),
    async operator() {
      throw new Error('database down');
    },
    async pendingUser() {
      throw new Error('database down');
    },
  };
  const base = await serve(t, { ...fakeDeps(calls), accounts: down, operatorEmail: OPERATOR_EMAIL });
  const cookie = await signIn(base, { password: 'pw' });
  await expectNotFound(base, { cookie }, calls);
});

test('when the account check cannot reach the database, the guard fails closed (404)', async (t) => {
  const calls: Calls = [];
  const base = await serve(t, {
    ...fakeDeps(calls),
    accounts: fakeAccounts({ failing: true }),
    operatorEmail: OPERATOR_EMAIL,
  });
  const cookie = await signIn(base, { email: 'phil@example.com', password: 'secret' });
  await expectNotFound(base, { cookie }, calls);
});

test('with accounts off, the MVP password session is the operator and passes', async (t) => {
  const calls: Calls = [];
  const base = await serve(t, fakeDeps(calls));
  const cookie = await signIn(base, { password: 'pw' });
  await expectAllowed(base, cookie, calls);
});

test('/api/me says whether the session is the admin', async (t) => {
  const withAccounts = await serve(t, { ...fakeDeps([]), accounts: fakeAccounts(), operatorEmail: OPERATOR_EMAIL });
  const phil = await signIn(withAccounts, { email: 'phil@example.com', password: 'secret' });
  const reader = await signIn(withAccounts, { email: READER.email, password: 'secret' });
  const philMe = (await (await fetch(`${withAccounts}/api/me`, { headers: { cookie: phil } })).json()) as Record<string, unknown>;
  const readerMe = (await (await fetch(`${withAccounts}/api/me`, { headers: { cookie: reader } })).json()) as Record<string, unknown>;
  assert.equal(philMe.admin, true);
  assert.equal(readerMe.admin, false);

  const accountsOff = await serve(t, fakeDeps([]));
  const operator = await signIn(accountsOff, { password: 'pw' });
  const offMe = (await (await fetch(`${accountsOff}/api/me`, { headers: { cookie: operator } })).json()) as Record<string, unknown>;
  assert.deepEqual(offMe, { ok: true, user: null, admin: true });
});

/** NEWS-563: the old Radar and claims desk. Their server code is gone, for the admin as well. */
const REMOVED_ROUTES: ReadonlyArray<readonly [method: string, path: string]> = [
  ['GET', '/api/radar'],
  ['GET', '/api/brief/membership'],
  ['POST', '/api/brief/accept'],
  ['POST', '/api/brief/unaccept'],
  ['GET', '/api/brief/tracked'],
  ['POST', '/api/brief/track'],
  ['POST', '/api/brief/untrack'],
  ['POST', '/api/brief/tracked/ack'],
  ['GET', '/api/claims/radar'],
  ['GET', '/api/claims/membership'],
  ['GET', '/api/claims/tracked'],
  ['GET', '/api/batches/latest/claims'],
  ['POST', '/api/claims/accept'],
  ['POST', '/api/claims/unaccept'],
  ['POST', '/api/claims/review/dismiss'],
  ['POST', '/api/claims/review/dismiss-all'],
  ['POST', '/api/claims/track'],
  ['POST', '/api/claims/untrack'],
  ['POST', '/api/claims/tracked/ack'],
  ['POST', '/api/claims/extract'],
  ['POST', '/api/claims/enrich'],
  ['POST', '/api/classify'],
  ['POST', '/api/classify/a1'],
  ['POST', '/api/enrich'],
];

test('the old Radar and claims desk routes are gone: no route answers, for the admin or a reader (NEWS-563)', async (t) => {
  assert.equal(REMOVED_ROUTES.length, 24);
  const base = await serve(t, { ...fakeDeps([]), accounts: fakeAccounts(), operatorEmail: OPERATOR_EMAIL });
  for (const email of [PHIL.email, READER.email]) {
    const cookie = await signIn(base, { email, password: 'secret' });
    for (const [method, path] of REMOVED_ROUTES) {
      const resp = await fetch(`${base}${path}`, {
        method,
        headers: { cookie, 'content-type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify({ clusterId: 'c1', claimId: 'x1' }) } : {}),
      });
      assert.equal(resp.status, 404, `${method} ${path} as ${email}`);
      // Express' own "no such route" answer, not a handler's "not found".
      assert.match(await resp.text(), new RegExp(`Cannot ${method} `), `${method} ${path} as ${email}`);
    }
  }
});
