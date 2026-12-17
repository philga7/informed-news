import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Server } from 'node:http';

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

const invalidJson = {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{',
} as const;

test('JSON bodies are parsed only for /api', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  let runCalls = 0;

  globalThis.fetch = (async (..._args: Parameters<typeof fetch>) => {
    fetchCalls += 1;
    throw new Error('unexpected fetch');
  }) as typeof fetch;

  const refreshRunner: RefreshRunner = {
    isRunning: () => false,
    runningSince: () => null,
    run: async (): Promise<never> => {
      runCalls += 1;
      throw new Error('unexpected refresh');
    },
  };

  const app = createApp({ refreshRunner });
  const { baseUrl, close } = await startServer(app);

  try {
    const healthzPost = await realFetch(`${baseUrl}/healthz`, invalidJson);
    assert.equal(healthzPost.status, 404);

    const shellPost = await realFetch(`${baseUrl}/shell`, invalidJson);
    assert.equal(shellPost.status, 404);

    const fetchInvalid = await realFetch(`${baseUrl}/api/fetch`, invalidJson);
    assert.equal(fetchInvalid.status, 400);

    const fetchEmpty = await realFetch(`${baseUrl}/api/fetch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(fetchEmpty.status, 401);

    const healthz = await realFetch(`${baseUrl}/healthz`);
    assert.equal(healthz.status, 200);
    assert.equal(((await healthz.json()) as { status: string }).status, 'ok');

    assert.equal(fetchCalls, 0);
    assert.equal(runCalls, 0);
  } finally {
    globalThis.fetch = realFetch;
    await close();
  }
});
