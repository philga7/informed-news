import assert from 'node:assert/strict';
import { request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

import type { Accounts } from './auth/accounts.js';
import type { CreateAppDeps } from './app.js';
import { HSTS_VALUE } from './securityHeaders.js';

/**
 * NEWS-422: the API on a public name. Requests go to 127.0.0.1 (a trusted peer,
 * like the Docker hop behind Caddy or Tailscale Serve) with the Host and
 * forwarded headers the proxy would send.
 */

const PUBLIC = 'news-api.example.com';
const TAILNET = 'srv.tail0000.ts.net';
const SHELL = 'https://news.example.com';

const ENV_KEYS = ['SESSION_SECRET', 'MVP_PASSWORD', 'MVP_PASSWORD_HASH', 'PUBLIC_API_HOST', 'CORS_ORIGINS'] as const;
const saved: Record<string, string | undefined> = {};

before(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  process.env.PUBLIC_API_HOST = PUBLIC;
  process.env.CORS_ORIGINS = SHELL;
});

after(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

type Reply = { status: number; headers: IncomingHttpHeaders; body: string };
type Send = (
  method: string,
  path: string,
  headers?: Record<string, string>,
  body?: unknown,
) => Promise<Reply>;

/** `peer` replaces the address each connection comes from; without it, the peer is 127.0.0.1. */
async function serve(
  deps: CreateAppDeps = {},
  peer?: string,
): Promise<{ send: Send; close: () => Promise<void> }> {
  const { createApp } = await import('./app.js');
  const server: Server = await new Promise((resolve) => {
    const s = createApp(deps).listen(0, '127.0.0.1', () => resolve(s));
  });
  if (peer) {
    server.on('connection', (socket) => Object.defineProperty(socket, 'remoteAddress', { value: peer }));
  }
  const port = (server.address() as AddressInfo).port;
  const send: Send = (method, path, headers = {}, body) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          headers: {
            ...(payload ? { 'Content-Type': 'application/json' } : {}),
            ...headers,
          },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
        },
      );
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  return { send, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** What Caddy sends on the public name. */
function viaPublic(extra: Record<string, string> = {}): Record<string, string> {
  return { Host: PUBLIC, 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': PUBLIC, ...extra };
}

function fakeAccounts(): Accounts {
  return {
    prepare: async () => {},
    signIn: async () => null,
    hasOperator: false,
    operator: async () => null,
    activeUser: async () => null,
    isRevoked: async () => false,
    pendingUser: async () => 'no-operator',
    revokeSession: async () => {},
  };
}

test('ingest answers 404 on the public host, whatever the case or path under it', async () => {
  const { send, close } = await serve();
  try {
    for (const path of ['/api/ingest', '/api/ingest/batch', '/API/Ingest/stories', '/api/ingest?x=1', '/api/ingestx']) {
      const reply = await send('POST', path, viaPublic({ Authorization: 'Bearer x' }), {});
      assert.equal(reply.status, 404, path);
      assert.deepEqual(JSON.parse(reply.body), { error: 'not found' });
    }
    // Host alone, or X-Forwarded-Host alone, is enough; a port and a trailing dot are ignored.
    assert.equal((await send('GET', '/api/ingest/story?limit=1', { Host: `${PUBLIC.toUpperCase()}.:443` })).status, 404);
    assert.equal(
      (await send('GET', '/api/ingest/story?limit=1', { Host: '127.0.0.1:3001', 'X-Forwarded-Host': PUBLIC })).status,
      404,
    );
    assert.equal(
      (await send('GET', '/api/ingest/story?limit=1', { Host: TAILNET, 'X-Forwarded-Host': `${PUBLIC}:443` })).status,
      404,
    );
  } finally {
    await close();
  }
});

test('ingest still reaches its router on the tailnet name, localhost and unknown hosts', async () => {
  const { send, close } = await serve();
  try {
    for (const host of [TAILNET, '127.0.0.1:3001', 'localhost:3002', 'unknown.example']) {
      // The ingest router answers a malformed token with its own Bearer 401: it was reached.
      const reply = await send('POST', '/api/ingest', { Host: host, Authorization: 'Bearer x' }, {});
      assert.equal(reply.status, 401, host);
      assert.equal(reply.headers['www-authenticate'], 'Bearer', host);
    }
  } finally {
    await close();
  }
});

test('with PUBLIC_API_HOST unset, nothing is refused and no HSTS is sent', async () => {
  process.env.PUBLIC_API_HOST = '';
  const { send, close } = await serve();
  try {
    const reply = await send('POST', '/api/ingest', viaPublic({ Authorization: 'Bearer x' }), {});
    assert.equal(reply.status, 401);
    assert.equal(reply.headers['www-authenticate'], 'Bearer');
    assert.equal((await send('GET', '/healthz', viaPublic())).headers['strict-transport-security'], undefined);
  } finally {
    process.env.PUBLIC_API_HOST = PUBLIC;
    await close();
  }
});

test('a malformed PUBLIC_API_HOST stops the app at start', async () => {
  const { createApp } = await import('./app.js');
  for (const bad of ['https://news-api.example.com', 'news-api.example.com:443', 'news-api.example.com/api']) {
    process.env.PUBLIC_API_HOST = bad;
    assert.throws(() => createApp({}), /PUBLIC_API_HOST/, bad);
  }
  process.env.PUBLIC_API_HOST = PUBLIC;
});

test('security headers on every host, HSTS on the public host only, no X-Powered-By', async () => {
  const { send, close } = await serve();
  try {
    for (const headers of [viaPublic(), { Host: TAILNET }, { Host: '127.0.0.1:3001' }]) {
      const reply = await send('GET', '/healthz', headers);
      assert.equal(reply.headers['x-content-type-options'], 'nosniff');
      assert.equal(reply.headers['x-frame-options'], 'DENY');
      assert.equal(reply.headers['content-security-policy'], "frame-ancestors 'none'");
      assert.equal(reply.headers['referrer-policy'], 'strict-origin-when-cross-origin');
      assert.equal(reply.headers['x-powered-by'], undefined);
    }
    assert.equal((await send('GET', '/healthz', viaPublic())).headers['strict-transport-security'], HSTS_VALUE);
    assert.equal((await send('GET', '/healthz', { Host: TAILNET })).headers['strict-transport-security'], undefined);
    // A 404 and a 401 carry them too.
    const refused = await send('GET', '/api/me', viaPublic());
    assert.equal(refused.status, 401);
    assert.equal(refused.headers['x-frame-options'], 'DENY');
  } finally {
    await close();
  }
});

test('CORS: the shell origin gets credentialed answers and preflight; any other origin gets none', async () => {
  const { send, close } = await serve();
  try {
    const preflight = await send(
      'OPTIONS',
      '/api/me',
      viaPublic({
        Origin: SHELL,
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'content-type',
      }),
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers['access-control-allow-origin'], SHELL);
    assert.equal(preflight.headers['access-control-allow-credentials'], 'true');
    assert.equal(preflight.headers['access-control-allow-methods'], 'GET,POST,PUT,PATCH,DELETE');
    assert.equal(preflight.headers['access-control-allow-headers'], 'Content-Type');
    assert.equal(preflight.headers['access-control-max-age'], '600');
    assert.match(String(preflight.headers.vary), /Origin/);

    const evil = await send(
      'OPTIONS',
      '/api/me',
      viaPublic({ Origin: 'https://evil.example', 'Access-Control-Request-Method': 'PUT' }),
    );
    assert.equal(evil.headers['access-control-allow-origin'], undefined);
    assert.equal(evil.headers['access-control-allow-credentials'], undefined);

    // A sibling of the shell on the same site is still another origin.
    const sibling = await send('GET', '/api/me', viaPublic({ Origin: 'https://other.example.com' }));
    assert.equal(sibling.headers['access-control-allow-origin'], undefined);
  } finally {
    await close();
  }
});

test('CORS: the live stream GET carries credentialed CORS for the shell (EventSource sends no preflight)', async () => {
  const { send, close } = await serve();
  try {
    // Signed out, so 401, but the browser still needs the headers to read the answer.
    const reply = await send('GET', '/api/stream', viaPublic({ Origin: SHELL, Accept: 'text/event-stream' }));
    assert.equal(reply.status, 401);
    assert.equal(reply.headers['access-control-allow-origin'], SHELL);
    assert.equal(reply.headers['access-control-allow-credentials'], 'true');
  } finally {
    await close();
  }
});

test('CORS: ingest never gets CORS headers, even for the shell origin on a tailnet host', async () => {
  const { send, close } = await serve();
  try {
    const preflight = await send('OPTIONS', '/api/ingest', {
      Host: TAILNET,
      Origin: SHELL,
      'Access-Control-Request-Method': 'POST',
    });
    assert.equal(preflight.headers['access-control-allow-origin'], undefined);
    const post = await send('POST', '/api/ingest', { Host: TAILNET, Origin: SHELL, Authorization: 'Bearer x' }, {});
    assert.equal(post.headers['access-control-allow-origin'], undefined);
  } finally {
    await close();
  }
});

test('the session cookie is Secure, HttpOnly, SameSite=Lax and host-only behind TLS on the public name', async () => {
  const { send, close } = await serve();
  try {
    const reply = await send('POST', '/api/login', viaPublic({ Origin: SHELL }), { password: 'pw' });
    assert.equal(reply.status, 200);
    const cookies = reply.headers['set-cookie'] ?? [];
    const session = cookies.find((c) => c.startsWith('mvp_session='));
    assert.ok(session, 'session cookie set');
    assert.match(session, /;\s*Secure/i);
    assert.match(session, /;\s*HttpOnly/i);
    assert.match(session, /;\s*SameSite=Lax/i);
    assert.doesNotMatch(session, /;\s*Domain=/i);

    // Plain HTTP on localhost (no X-Forwarded-Proto) stays without Secure, as before.
    const local = await send('POST', '/api/login', { Host: '127.0.0.1:3001' }, { password: 'pw' });
    const plain = (local.headers['set-cookie'] ?? []).find((c) => c.startsWith('mvp_session='));
    assert.ok(plain);
    assert.doesNotMatch(plain, /;\s*Secure/i);
  } finally {
    await close();
  }
});

test('sign-in: 10 failed tries from one IP answer 429 with Retry-After, even with the right password', async () => {
  let clock = 1_000_000;
  const { send, close } = await serve({ signInClock: () => clock });
  try {
    const from = (ip: string) => viaPublic({ 'X-Forwarded-For': ip });
    for (let i = 0; i < 10; i += 1) {
      assert.equal((await send('POST', '/api/login', from('203.0.113.7'), { password: 'nope' })).status, 401);
    }
    const limited = await send('POST', '/api/login', from('203.0.113.7'), { password: 'pw' });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers['retry-after'], String(15 * 60));
    assert.equal(JSON.parse(limited.body).ok, false);

    // Another IP on another account key is not held up by this one.
    const other = await send('POST', '/api/login', { Host: TAILNET, 'X-Forwarded-For': '100.64.0.9' }, { password: 'pw' });
    assert.equal(other.status, 200);

    clock += 10 * 60 * 1000;
    const later = await send('POST', '/api/login', from('203.0.113.7'), { password: 'pw' });
    assert.equal(later.headers['retry-after'], String(5 * 60));

    clock += 5 * 60 * 1000;
    assert.equal((await send('POST', '/api/login', from('203.0.113.7'), { password: 'pw' })).status, 200);
  } finally {
    await close();
  }
});

test('sign-in: 20 failures for one account from many IPs lock it on the public host only', async () => {
  const { send, close } = await serve({ accounts: fakeAccounts() });
  try {
    const body = { email: 'Phil@Example.com', password: 'wrong' };
    for (let i = 0; i < 20; i += 1) {
      const reply = await send('POST', '/api/login', viaPublic({ 'X-Forwarded-For': `198.51.100.${i}` }), body);
      assert.equal(reply.status, 401);
    }
    const locked = await send(
      'POST',
      '/api/login',
      viaPublic({ 'X-Forwarded-For': '198.51.100.200' }),
      { email: 'phil@example.com', password: 'wrong' },
    );
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers['retry-after']) > 0);

    // Over Tailscale the same account still gets an answer from the accounts store.
    const tailnet = await send('POST', '/api/login', { Host: TAILNET, 'X-Forwarded-For': '100.64.0.2' }, body);
    assert.equal(tailnet.status, 401);
  } finally {
    await close();
  }
});

test('sign-in: malformed requests and an unset accounts store are not counted as failures', async () => {
  const { send, close } = await serve();
  try {
    for (let i = 0; i < 12; i += 1) {
      assert.equal((await send('POST', '/api/login', viaPublic(), {})).status, 400);
      assert.equal((await send('POST', '/api/login', viaPublic(), { email: 'a@b.c', password: 'x' })).status, 503);
    }
    assert.equal((await send('POST', '/api/login', viaPublic(), { password: 'pw' })).status, 200);
  } finally {
    await close();
  }
});

test('sign-in: 30 wrong tries sent at once from one IP get at most 10 answers, the rest 429', async () => {
  const { send, close } = await serve();
  try {
    const replies = await Promise.all(
      Array.from({ length: 30 }, () =>
        send('POST', '/api/login', viaPublic({ 'X-Forwarded-For': '203.0.113.50' }), { password: 'nope' }),
      ),
    );
    const statuses = replies.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 401).length, 10);
    assert.equal(statuses.filter((s) => s === 429).length, 20);
  } finally {
    await close();
  }
});

test('sign-in: an email over 254 characters is a 400, and is not counted', async () => {
  const { send, close } = await serve({ accounts: fakeAccounts() });
  try {
    const long = `${'a'.repeat(250)}@x.co`;
    const reply = await send('POST', '/api/login', viaPublic(), { email: long, password: 'x' });
    assert.equal(reply.status, 400);
  } finally {
    await close();
  }
});

test('trust proxy covers the private ranges only, so a public peer cannot set the client IP', async () => {
  const { createApp } = await import('./app.js');
  const trust = createApp({}).get('trust proxy fn') as (addr: string, i: number) => boolean;
  for (const addr of ['127.0.0.1', '172.18.0.1', '10.1.2.3', '192.168.1.1', '::1', 'fd7a:115c:a1e0::1', '::ffff:172.17.0.1']) {
    assert.equal(trust(addr, 0), true, addr);
  }
  for (const addr of ['203.0.113.9', '8.8.8.8', '100.64.0.2', '2001:db8::1', '::ffff:203.0.113.9', '::ffff:cb00:7109']) {
    assert.equal(trust(addr, 0), false, addr);
  }
});

test('a client outside the trusted proxies cannot choose its address with X-Forwarded-For (NEWS-546)', async () => {
  // Ten wrong passwords, each with another made-up address, then the right one: 429 means
  // all ten were counted for one client, 200 means the made-up address was believed.
  const eleventhTry = async (peer: string, forwardedFor: (i: number) => string): Promise<number> => {
    const { send, close } = await serve({}, peer);
    try {
      const from = (i: number) => viaPublic({ 'X-Forwarded-For': forwardedFor(i) });
      for (let i = 0; i < 10; i += 1) {
        assert.equal((await send('POST', '/api/login', from(i), { password: 'nope' })).status, 401);
      }
      return (await send('POST', '/api/login', from(10), { password: 'pw' })).status;
    } finally {
      await close();
    }
  };

  // Straight to the server, over IPv4 and on the IPv4-mapped IPv6 address a dual-stack socket gives.
  for (const peer of ['203.0.113.9', '::ffff:203.0.113.9', '2001:db8::1']) {
    assert.equal(await eleventhTry(peer, (i) => `198.51.100.${i}`), 429, peer);
    assert.equal(await eleventhTry(peer, (i) => `::ffff:198.51.100.${i}`), 429, `${peer}, mapped header`);
  }

  for (const proxy of ['172.18.0.1', '::ffff:172.18.0.1']) {
    // Through a trusted proxy, which adds the real address after what the client sent.
    assert.equal(await eleventhTry(proxy, (i) => `198.51.100.${i}, 203.0.113.9`), 429, proxy);
    assert.equal(await eleventhTry(proxy, (i) => `198.51.100.${i}, ::ffff:203.0.113.9`), 429, `${proxy}, mapped`);
    // The address the proxy itself adds is believed, so other clients are not held up.
    assert.equal(await eleventhTry(proxy, (i) => `198.51.100.${i}`), 200, `${proxy}, other clients`);
  }
});
