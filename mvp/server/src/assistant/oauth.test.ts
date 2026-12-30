import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createApp } from '../app.js';
import { createAccounts, hashPassword } from '../auth/accounts.js';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { createUser, disableUser, enableUser } from '../store/postgres/userStore.js';
import { scratchSchemaPool } from '../testing/dashboardTestDb.js';
import { ACCESS_MS, CLAUDE_CALLBACK, CLAUDE_CLIENT_ID, CODE_MS, CONNECTIONS_PER_ACCOUNT, REFRESH_MS, REQUEST_MS, REUSE_MS } from './connections.js';
import { BAD_KEYS_PER_MINUTE } from './mcpRoutes.js';
import { BAD_TOKENS_PER_MINUTE } from './oauthRoutes.js';

/** Connecting Claude's own apps by signing in (NEWS-545): what they find, the reader's answer, and the tokens. */

const OPERATOR = 'operator@example.com';
const SITE = 'https://news.example.com';
const SETTINGS = ['SESSION_SECRET', 'MVP_PASSWORD', 'MVP_PASSWORD_HASH', 'CORS_ORIGINS', 'ASSISTANT_ACCESS', 'PUBLIC_API_HOST'] as const;
const saved = new Map(SETTINGS.map((name) => [name, process.env[name]]));
let passwordHash: string;

before(async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'site-pw';
  process.env.CORS_ORIGINS = SITE;
  delete process.env.MVP_PASSWORD_HASH;
  delete process.env.ASSISTANT_ACCESS;
  delete process.env.PUBLIC_API_HOST;
  passwordHash = await hashPassword('secret');
});

after(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

type Site = { base: string; pool: Pool; operatorId: string; clock: { ms: number } };

async function site(t: TestContext): Promise<Site> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  const operator = await createUser(pool, { email: OPERATOR, displayName: 'Operator', passwordHash });
  const clock = { ms: Date.parse('2026-12-30T15:00:00Z') };
  const app = createApp({
    ingest: { pool, ready: async () => undefined },
    accounts: createAccounts(pool, { OPERATOR_EMAIL: OPERATOR }),
    operatorEmail: OPERATOR,
    now: () => new Date(clock.ms),
    assistantClock: () => clock.ms,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, pool, operatorId: operator.id, clock };
}

type Answer = { status: number; body: Record<string, unknown>; headers: Headers };

async function send(url: string, method = 'GET', headers: Record<string, string> = {}, body?: object): Promise<Answer> {
  const form = body instanceof URLSearchParams;
  const response = await fetch(url, {
    method,
    redirect: 'manual',
    headers: { ...(body === undefined || form ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : { text }, headers: response.headers };
}

async function login(base: string, body: object = { email: OPERATOR, password: 'secret' }): Promise<{ cookie: string }> {
  const answer = await send(`${base}/api/login`, 'POST', {}, body);
  assert.equal(answer.status, 200);
  return { cookie: answer.headers.getSetCookie().map((part) => part.split(';')[0]).join('; ') };
}

const VERIFIER = randomBytes(32).toString('base64url');
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const CONNECT = '/api/me/assistant-connect';

function authorizeUrl(base: string, change: Record<string, string | undefined> = {}): string {
  const url = new URL(`${base}/oauth/authorize`);
  const ask = {
    response_type: 'code',
    client_id: CLAUDE_CLIENT_ID,
    redirect_uri: CLAUDE_CALLBACK,
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    state: 'st&ate=1',
    scope: 'stories:read',
    resource: `${base}/mcp`,
    ...change,
  };
  for (const [name, value] of Object.entries(ask)) if (value !== undefined) url.searchParams.set(name, value);
  return url.href;
}

/** The signed request the approval page is opened with. */
async function ask(base: string): Promise<string> {
  const answer = await send(authorizeUrl(base));
  assert.equal(answer.status, 302);
  const page = new URL(answer.headers.get('location') ?? '');
  assert.equal(`${page.origin}${page.pathname}`, `${SITE}/shell/connect`);
  return page.searchParams.get('request') ?? '';
}

const me = async (base: string, session: { cookie: string }): Promise<string> =>
  ((await send(`${base}/api/me`, 'GET', session)).body.user as { id: string }).id;

async function allow(base: string, session: { cookie: string }): Promise<string> {
  const answer = await send(`${base}${CONNECT}`, 'POST', session, { request: await ask(base), account: await me(base, session), allow: true });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return new URL(answer.body.redirect as string).searchParams.get('code') ?? '';
}

const tokenCall = (base: string, body: Record<string, string>) =>
  send(`${base}/oauth/token`, 'POST', {}, new URLSearchParams({ client_id: CLAUDE_CLIENT_ID, ...body }));
const trade = (base: string, code: string, change: Record<string, string> = {}) =>
  tokenCall(base, { grant_type: 'authorization_code', code, redirect_uri: CLAUDE_CALLBACK, code_verifier: VERIFIER, resource: `${base}/mcp`, ...change });
const renew = (base: string, refresh: string) => tokenCall(base, { grant_type: 'refresh_token', refresh_token: refresh });

type Tokens = { access: string; refresh: string };
const tokensOf = (answer: Answer): Tokens => {
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return { access: answer.body.access_token as string, refresh: answer.body.refresh_token as string };
};
const connect = async (base: string, session?: { cookie: string }): Promise<Tokens> =>
  tokensOf(await trade(base, await allow(base, session ?? (await login(base)))));

const ping = (base: string, secret: string) =>
  send(`${base}/mcp`, 'POST', { accept: 'application/json, text/event-stream', authorization: `Bearer ${secret}` }, { jsonrpc: '2.0', id: 1, method: 'ping' });
const connections = async (base: string, session: { cookie: string }) =>
  (await send(`${base}/api/me/assistant-keys`, 'GET', session)).body.connections as { id: string; app: string; createdAt: string; lastUsedAt: string | null }[];

test('a refused /mcp request leads to the sign-in, at the public name when there is one', async (t) => {
  const { base } = await site(t);
  const refused = await send(`${base}/mcp`, 'POST', {}, {});
  assert.equal(refused.status, 401);
  const challenge = refused.headers.get('www-authenticate') ?? '';
  assert.equal(challenge, `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="stories:read"`);
  assert.match((await ping(base, `inra_${'a'.repeat(43)}`)).headers.get('www-authenticate') ?? '', /^Bearer error="invalid_token", /);

  for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
    const { status, body } = await send(`${base}${path}`);
    assert.equal(status, 200);
    assert.equal(body.resource, `${base}/mcp`);
    assert.deepEqual(body.authorization_servers, [base]);
  }
  process.env.PUBLIC_API_HOST = 'news-api.example.com';
  t.after(() => delete process.env.PUBLIC_API_HOST);
  assert.equal((await send(`${base}/.well-known/oauth-protected-resource`)).body.resource, 'https://news-api.example.com/mcp');
  const server = (await send(`${base}/.well-known/oauth-authorization-server`)).body;
  assert.equal(server.issuer, 'https://news-api.example.com');
  assert.equal(server.authorization_endpoint, 'https://news-api.example.com/oauth/authorize');
  assert.equal(server.token_endpoint, 'https://news-api.example.com/oauth/token');
  assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
  assert.equal(server.client_id_metadata_document_supported, true);
  assert.deepEqual(server.token_endpoint_auth_methods_supported, ['none']);
});

test('only Claude with its own callback reaches the approval page, and nothing is sent anywhere else', async (t) => {
  const { base, pool } = await site(t);
  const badOnes = [
    { client_id: 'https://evil.example/client' },
    { client_id: undefined },
    { redirect_uri: 'https://evil.example/cb' },
    { redirect_uri: `${CLAUDE_CALLBACK}/` },
    { redirect_uri: undefined },
    { state: 'x'.repeat(2_001) },
  ];
  for (const change of badOnes) {
    assert.equal((await send(authorizeUrl(base, change))).headers.get('location'), `${SITE}/shell/connect`, JSON.stringify(change));
  }
  assert.equal((await send(`${authorizeUrl(base)}&redirect_uri=https://evil.example`)).headers.get('location'), `${SITE}/shell/connect`);

  const wrong: [Record<string, string | undefined>, string][] = [
    [{ response_type: 'token' }, 'unsupported_response_type'],
    [{ code_challenge: undefined }, 'invalid_request'],
    [{ code_challenge: 'short' }, 'invalid_request'],
    [{ code_challenge_method: 'plain' }, 'invalid_request'],
    [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
  ];
  for (const [change, error] of wrong) {
    const back = new URL((await send(authorizeUrl(base, change))).headers.get('location') ?? '');
    assert.equal(`${back.origin}${back.pathname}`, CLAUDE_CALLBACK);
    assert.equal(back.searchParams.get('error'), error);
    assert.equal(back.searchParams.get('state'), 'st&ate=1');
    assert.equal(back.searchParams.get('iss'), base);
  }
  await ask(base);
  assert.equal((await pool.query('SELECT 1 FROM assistant_codes')).rowCount, 0, 'an ask alone stores nothing');
});

test('Allow connects Claude, once: the tokens read, are stored as hashes, and the use is listed', async (t) => {
  const { base, pool, clock, operatorId: account } = await site(t);
  const session = await login(base);
  const request = await ask(base);
  const url = `${base}${CONNECT}?request=${encodeURIComponent(request)}`;
  assert.equal((await send(url)).status, 401, 'signed out');
  assert.deepEqual((await send(url, 'GET', session)).body, { ok: true, app: 'Claude', returnsTo: 'claude.ai' });

  const allowed = await send(`${base}${CONNECT}`, 'POST', session, { request, account, allow: true });
  const back = new URL(allowed.body.redirect as string);
  assert.equal(`${back.origin}${back.pathname}`, CLAUDE_CALLBACK);
  assert.equal(back.searchParams.get('state'), 'st&ate=1');
  assert.equal(back.searchParams.get('iss'), base);
  assert.deepEqual(await connections(base, session), [], 'not connected until Claude trades the code');
  assert.equal((await send(url, 'GET', session)).status, 410);
  for (const again of [true, false]) {
    assert.equal((await send(`${base}${CONNECT}`, 'POST', session, { request, account, allow: again })).status, 410);
  }

  const answer = await trade(base, back.searchParams.get('code') ?? '');
  const tokens = tokensOf(answer);
  assert.equal(answer.headers.get('cache-control'), 'no-store');
  assert.equal(answer.body.token_type, 'Bearer');
  assert.equal(answer.body.expires_in, 3600);
  assert.equal((await ping(base, tokens.access)).status, 200);
  assert.equal((await ping(base, tokens.refresh)).status, 401, 'a refresh token reads nothing');

  const stored = JSON.stringify([
    (await pool.query('SELECT * FROM assistant_tokens')).rows,
    (await pool.query('SELECT * FROM assistant_codes')).rows,
  ]);
  for (const secret of [tokens.access, tokens.refresh, back.searchParams.get('code') ?? '-']) assert.ok(!stored.includes(secret));

  let [listed] = await connections(base, session);
  for (let i = 0; i < 50 && listed?.lastUsedAt === null; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    [listed] = await connections(base, session);
  }
  assert.equal(listed?.app, 'Claude');
  assert.equal(listed?.createdAt, new Date(clock.ms).toISOString());
  assert.ok(listed?.lastUsedAt);
});

test("Don't allow tells Claude so and connects nothing; a changed or old request can't be used", async (t) => {
  const { base, pool, clock, operatorId: account } = await site(t);
  const session = await login(base);
  const request = await ask(base);
  const post = (body: object) => send(`${base}${CONNECT}`, 'POST', session, body);
  assert.equal((await post({ request, account })).status, 422);
  assert.equal((await post({ request, account: 'someone-else', allow: true })).status, 409);
  const denied = await post({ request, account, allow: false });
  const back = new URL(denied.body.redirect as string);
  assert.equal(back.searchParams.get('error'), 'access_denied');
  assert.equal(back.searchParams.get('code'), null);
  assert.equal((await pool.query('SELECT 1 FROM assistant_codes')).rowCount, 0);

  const [payload = '', signature = ''] = request.split('.');
  const changed = Buffer.from(payload, 'base64url').toString().replace('st&ate=1', 'st&ate=2');
  for (const bad of ['', 'x', '.', `${Buffer.from(changed).toString('base64url')}.${signature}`, `${request}.x`]) {
    assert.equal((await post({ request: bad, account, allow: true })).status, 410, bad);
  }
  clock.ms += REQUEST_MS;
  assert.equal((await post({ request, account, allow: true })).status, 410);
});

test('a code needs its verifier and callback, lasts a minute, and ends the connection when sent twice', async (t) => {
  const { base, clock } = await site(t);
  const session = await login(base);
  const code = await allow(base, session);
  const wrong: Record<string, string>[] = [
    { code_verifier: randomBytes(32).toString('base64url') },
    { redirect_uri: 'https://evil.example/cb' },
    { code: 'inrc_nope' },
  ];
  for (const change of wrong) assert.deepEqual((await trade(base, code, change)).body, { error: 'invalid_grant' });
  assert.deepEqual((await trade(base, code, { client_id: 'https://evil.example' })).body, { error: 'invalid_client' });
  assert.deepEqual((await trade(base, code, { resource: 'https://evil.example/mcp' })).body, { error: 'invalid_target' });
  assert.deepEqual((await trade(base, code, { grant_type: 'password' })).body, { error: 'unsupported_grant_type' });

  const tokens = tokensOf(await trade(base, code));
  assert.equal((await ping(base, tokens.access)).status, 200);
  assert.equal((await trade(base, code)).status, 400);
  assert.equal((await ping(base, tokens.access)).status, 401);
  assert.equal((await renew(base, tokens.refresh)).status, 400);

  const late = await allow(base, session);
  clock.ms += CODE_MS;
  assert.equal((await trade(base, late)).status, 400);
});

test('two trades of one code at once leave nothing connected', async (t) => {
  const { base } = await site(t);
  const session = await login(base);
  const code = await allow(base, session);
  const statuses = (await Promise.all([trade(base, code), trade(base, code)])).map((answer) => answer.status);
  assert.deepEqual(statuses.sort(), [200, 400]);
  assert.deepEqual(await connections(base, session), []);
});

test('access lasts an hour and is renewed; a refresh token used again later ends the connection', async (t) => {
  const { base, clock } = await site(t);
  const session = await login(base);
  const first = await connect(base, session);
  clock.ms += ACCESS_MS;
  assert.equal((await ping(base, first.access)).status, 401);
  const second = tokensOf(await renew(base, first.refresh));
  assert.notEqual(second.refresh, first.refresh);
  assert.equal((await ping(base, second.access)).status, 200);

  // The answer was lost, or a second device renewed at the same moment.
  clock.ms += REUSE_MS;
  const sibling = tokensOf(await renew(base, first.refresh));
  assert.equal((await ping(base, sibling.access)).status, 200);
  assert.equal((await ping(base, second.access)).status, 200);

  clock.ms += 1;
  assert.deepEqual((await renew(base, first.refresh)).body, { error: 'invalid_grant' });
  for (const { access, refresh } of [second, sibling]) {
    assert.equal((await ping(base, access)).status, 401);
    assert.equal((await renew(base, refresh)).status, 400);
  }
  assert.deepEqual(await connections(base, session), []);
});

test('a connection nobody renews runs out, and one in use does not', async (t) => {
  const { base, clock } = await site(t);
  let tokens = await connect(base);
  clock.ms += REFRESH_MS - 1;
  tokens = tokensOf(await renew(base, tokens.refresh));
  clock.ms += REFRESH_MS - 1;
  tokens = tokensOf(await renew(base, tokens.refresh));
  clock.ms += REFRESH_MS;
  assert.equal((await renew(base, tokens.refresh)).status, 400);
});

test('Turn off ends a connection at once, and only its own account can', async (t) => {
  const { base, pool } = await site(t);
  process.env.ASSISTANT_ACCESS = 'everyone';
  t.after(() => delete process.env.ASSISTANT_ACCESS);
  await createUser(pool, { email: 'reader@example.com', displayName: 'Reader', passwordHash });
  const other = await login(base, { email: 'reader@example.com', password: 'secret' });
  const session = await login(base);
  const tokens = await connect(base, session);
  const [listed] = await connections(base, session);
  const url = `${base}/api/me/assistant-connections/${listed?.id}`;
  assert.deepEqual(await connections(base, other), []);
  assert.equal((await send(url, 'DELETE', other)).status, 404);
  assert.equal((await ping(base, tokens.access)).status, 200);
  assert.equal((await send(url, 'DELETE', session)).status, 200);
  assert.equal((await ping(base, tokens.access)).status, 401);
  assert.equal((await renew(base, tokens.refresh)).status, 400);
  assert.equal((await send(url, 'DELETE', session)).status, 404);
});

test('Turn off and a renewal at the same moment leave nothing that works', async (t) => {
  const { base } = await site(t);
  const session = await login(base);
  for (let i = 0; i < 5; i += 1) {
    const tokens = await connect(base, session);
    const [listed] = await connections(base, session);
    const [renewed, ended] = await Promise.all([
      renew(base, tokens.refresh),
      send(`${base}/api/me/assistant-connections/${listed?.id}`, 'DELETE', session),
    ]);
    assert.equal(ended.status, 200);
    assert.ok([200, 400].includes(renewed.status), String(renewed.status));
    if (renewed.status === 200) assert.equal((await ping(base, tokensOf(renewed).access)).status, 401);
    assert.equal((await ping(base, tokens.access)).status, 401);
  }
});

test('a password change and a disabled account end connections and unused codes for good', async (t) => {
  const { base, pool, operatorId } = await site(t);
  const session = await login(base);
  const tokens = await connect(base, session);
  const code = await allow(base, session);
  const changed = await send(`${base}/api/me/password`, 'POST', session, { currentPassword: 'secret', newPassword: 'a-new-long-password' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal((await ping(base, tokens.access)).status, 401);
  assert.equal((await renew(base, tokens.refresh)).status, 400);
  assert.equal((await trade(base, code)).status, 400);

  const again = await connect(base, await login(base, { email: OPERATOR, password: 'a-new-long-password' }));
  await disableUser(pool, operatorId);
  assert.equal((await ping(base, again.access)).status, 401);
  await enableUser(pool, operatorId);
  assert.equal((await ping(base, again.access)).status, 401);
  assert.equal((await renew(base, again.refresh)).status, 400);
});

test('only an account with assistant access can allow Claude, by its email sign-in', async (t) => {
  const { base, pool } = await site(t);
  await createUser(pool, { email: 'reader@example.com', displayName: 'Reader', passwordHash });
  const reader = await login(base, { email: 'reader@example.com', password: 'secret' });
  const request = await ask(base);
  const url = `${base}${CONNECT}?request=${encodeURIComponent(request)}`;
  assert.equal((await send(url, 'GET', reader)).status, 404);
  assert.equal((await send(`${base}${CONNECT}`, 'POST', reader, { request, allow: true })).status, 404);
  const sitePassword = await login(base, { password: 'site-pw' });
  assert.equal((await send(`${base}${CONNECT}`, 'POST', sitePassword, { request, allow: true })).status, 403);

  // Opened to everyone and closed again: the reader's connection stops, renewals included.
  process.env.ASSISTANT_ACCESS = 'everyone';
  t.after(() => delete process.env.ASSISTANT_ACCESS);
  const tokens = await connect(base, reader);
  assert.equal((await ping(base, tokens.access)).status, 200);
  delete process.env.ASSISTANT_ACCESS;
  assert.equal((await ping(base, tokens.access)).status, 401);
  assert.equal((await renew(base, tokens.refresh)).status, 400);
});

test('an account keeps its ten most recently used connections', async (t) => {
  const { base, clock } = await site(t);
  const session = await login(base);
  const made: Tokens[] = [];
  for (let i = 0; i <= CONNECTIONS_PER_ACCOUNT; i += 1) {
    clock.ms += 1_000;
    made.push(await connect(base, session));
  }
  assert.equal((await connections(base, session)).length, CONNECTIONS_PER_ACCOUNT);
  assert.equal((await ping(base, made[0]!.access)).status, 401);
  assert.equal((await ping(base, made[1]!.access)).status, 200);
});

test('bad tokens wait out the minute and good ones do not; odd bodies and web pages get nothing', async (t) => {
  const { base, clock } = await site(t);
  assert.equal((await send(`${base}/oauth/token`, 'POST', {}, { grant_type: 'refresh_token' })).status, 400);
  const twice = new URLSearchParams([['client_id', CLAUDE_CLIENT_ID], ['client_id', CLAUDE_CLIENT_ID]]);
  assert.equal((await send(`${base}/oauth/token`, 'POST', {}, twice)).status, 400);
  const big = await send(`${base}/oauth/token`, 'POST', {}, new URLSearchParams({ client_id: 'x'.repeat(20_000) }));
  assert.deepEqual([big.status, big.body], [400, { error: 'invalid_request' }]);
  const fromPage = await send(`${base}/oauth/token`, 'POST', { origin: SITE }, new URLSearchParams());
  assert.equal(fromPage.headers.get('access-control-allow-origin'), null);

  const good = await connect(base);
  for (let i = 0; i < BAD_TOKENS_PER_MINUTE; i += 1) assert.equal((await renew(base, 'inrr_bad')).status, 400);
  const blocked = await renew(base, 'inrr_bad');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '60');
  assert.equal((await renew(base, good.refresh)).status, 200, 'a working one from the same address goes through');
  clock.ms += 60_000;
  assert.equal((await renew(base, 'inrr_bad')).status, 400);

  // Access that ran out is not a bad guess, however often it is sent.
  clock.ms += ACCESS_MS;
  const fresh = await connect(base);
  for (let i = 0; i <= BAD_KEYS_PER_MINUTE; i += 1) assert.equal((await ping(base, good.access)).status, 401);
  assert.equal((await ping(base, fresh.access)).status, 200);
});
