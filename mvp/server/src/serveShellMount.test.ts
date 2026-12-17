import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { test } from 'node:test';
import type { RequestHandler } from 'express';

import { createApp } from './app.js';
import type { RefreshRunner } from './services/refreshRunner.js';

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

function makeRefreshRunner(): RefreshRunner {
  return {
    isRunning: () => false,
    runningSince: () => null,
    run: async (): Promise<never> => {
      throw new Error('unexpected refresh');
    },
  };
}

test('shell paths hit the shell, other pages are 404, Express keeps healthz and /api/fetch', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const shellSeen: string[] = [];
  let fetchRequestCount = 0;
  const shellHandler: RequestHandler = (req, res) => {
    shellSeen.push(req.path);
    if (req.path === '/api/fetch') {
      fetchRequestCount += 1;
    }
    res.status(200).send('shell-page');
  };

  const app = createApp({ refreshRunner: makeRefreshRunner(), shellHandler });
  const { baseUrl, close } = await startServer(app);

  try {
    for (const pathname of ['/shell', '/shell/deep', '/shell/missing', '/', '/brief', '/latest/world/1']) {
      const response = await fetch(`${baseUrl}${pathname}`);
      assert.equal(response.status, 200, pathname);
      assert.equal(await response.text(), 'shell-page', pathname);
    }

    for (const pathname of ['/topics', '/transparency', '/map', '/signals']) {
      const response = await fetch(`${baseUrl}${pathname}`);
      assert.equal(response.status, 404, pathname);
      await response.arrayBuffer();
    }

    const healthz = await fetch(`${baseUrl}/healthz`);
    assert.equal(healthz.status, 200);
    assert.equal(((await healthz.json()) as { status: string }).status, 'ok');

    const fetchResp = await fetch(`${baseUrl}/api/fetch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(fetchResp.status, 401);
    assert.equal(fetchRequestCount, 0, 'the shell does not see /api/fetch; Express answered');

    assert.deepEqual(shellSeen, ['/shell', '/shell/deep', '/shell/missing', '/', '/brief', '/latest/world/1']);
  } finally {
    await close();
  }
});

test('with a shell handler GET / and GET /shell are the shell; without one GET / is the JSON message', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  let shellRequestCount = 0;
  const shellHandler: RequestHandler = (_req, res) => {
    shellRequestCount += 1;
    res.status(200).send('shell-page');
  };

  const app = createApp({ refreshRunner: makeRefreshRunner(), shellHandler });
  const { baseUrl, close } = await startServer(app);

  try {
    const root = await fetch(`${baseUrl}/`);
    assert.equal(root.status, 200);
    assert.equal(await root.text(), 'shell-page');
    assert.equal(shellRequestCount, 1);

    const shell = await fetch(`${baseUrl}/shell`);
    assert.equal(shell.status, 200);
    assert.equal(await shell.text(), 'shell-page');
    assert.equal(shellRequestCount, 2);
  } finally {
    await close();
  }

  const bare = await startServer(createApp({ refreshRunner: makeRefreshRunner() }));
  try {
    const root = await fetch(`${bare.baseUrl}/`);
    assert.equal(root.status, 200);
    assert.deepEqual(await root.json(), { message: 'Informed News MVP server' });
  } finally {
    await bare.close();
  }
});

test('shell next() with no error on /shell/missing is 404', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const shellHandler: RequestHandler = (req, res, next) => {
    if (req.path === '/shell/missing') {
      next();
      return;
    }
    res.status(200).send('shell-page');
  };
  const app = createApp({ refreshRunner: makeRefreshRunner(), shellHandler });
  const { baseUrl, close } = await startServer(app);

  try {
    const missing = await fetch(`${baseUrl}/shell/missing`);
    assert.equal(missing.status, 404);
  } finally {
    await close();
  }
});

test('the shell fonts are cached for a year; shell pages are not (NEWS-403)', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  const shellHandler: RequestHandler = (_req, res) => {
    res.status(200).send('shell');
  };
  const { baseUrl, close } = await startServer(createApp({ refreshRunner: makeRefreshRunner(), shellHandler }));
  try {
    const font = await fetch(`${baseUrl}/shell/fonts/Geist-Variable.woff2`);
    assert.equal(font.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    await font.text();
    const versioned = await fetch(`${baseUrl}/shell/fonts/GeistMono-Variable.woff2?v=1`);
    assert.equal(versioned.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    await versioned.text();
    const stray = await fetch(`${baseUrl}/shell/fonts/Missing.woff2`);
    assert.equal(stray.headers.get('cache-control'), null);
    await stray.text();
    const page = await fetch(`${baseUrl}/shell`);
    assert.equal(page.headers.get('cache-control'), null);
    await page.text();
  } finally {
    await close();
  }
});

test('a shell font the build lacks gets no year-long cache on its 404 (NEWS-403)', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;
  const shellHandler: RequestHandler = (_req, _res, next) => next();
  const { baseUrl, close } = await startServer(createApp({ refreshRunner: makeRefreshRunner(), shellHandler }));
  try {
    const font = await fetch(`${baseUrl}/shell/fonts/Geist-Variable.woff2?v=1`);
    assert.equal(font.status, 404);
    assert.equal(font.headers.get('cache-control'), null);
    await font.text();
  } finally {
    await close();
  }
});
