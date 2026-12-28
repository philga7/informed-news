import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createEmbedder,
  EMBED_DIMS,
  EmbedRefusedError,
  EmbedUnavailableError,
  readEmbedUrl,
  SERVED_MODEL,
} from './embedClient.js';

const full = (first: number): number[] => [first, 4, ...Array<number>(766).fill(0.5)];

function answering(status: number, body: unknown): { fetchFn: typeof fetch; calls: { url: string; init?: RequestInit }[] } {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

test('EMBED_URL unset or blank is off', () => {
  assert.equal(readEmbedUrl({}), null);
  assert.equal(readEmbedUrl({ EMBED_URL: '  ' }), null);
});

test('EMBED_URL takes a Docker service name or this machine, and nothing else', () => {
  assert.equal(readEmbedUrl({ EMBED_URL: 'http://embed:8080/' }), 'http://embed:8080');
  assert.equal(readEmbedUrl({ EMBED_URL: 'http://127.0.0.1:8080' }), 'http://127.0.0.1:8080');
  assert.equal(readEmbedUrl({ EMBED_URL: 'http://localhost:8080' }), 'http://localhost:8080');
  for (const bad of ['http://api.example.com', 'https://embed:8080', 'http://8.8.8.8', 'http://[2001:db8::1]', 'http://u:p@embed', 'embed:8080', 'nope']) {
    assert.throws(() => readEmbedUrl({ EMBED_URL: bad }), /EMBED_URL must be/, bad);
  }
});

test('vectors come back in the order of the texts, shortened and of length 1', async () => {
  const { fetchFn, calls } = answering(200, {
    data: [
      { index: 1, embedding: full(9) },
      { index: 0, embedding: full(3) },
    ],
  });
  const [a, b] = await createEmbedder('http://embed:8080', fetchFn).embed(['one', 'two']);
  assert.equal(a!.length, EMBED_DIMS);
  assert.ok(Math.abs(Math.hypot(...a!) - 1) < 1e-9);
  assert.ok(Math.abs(a![0]! / a![1]! - 3 / 4) < 1e-9);
  assert.ok(Math.abs(b![0]! / b![1]! - 9 / 4) < 1e-9);
  assert.equal(calls[0]!.url, 'http://embed:8080/v1/embeddings');
  assert.equal(calls[0]!.init?.redirect, 'error');
  assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), { model: SERVED_MODEL, input: ['one', 'two'] });
});

test('a bad answer is refused, not stored, and a text in it may be the cause', async () => {
  const bad: unknown[] = [
    { data: [] },
    { data: [{ index: 0, embedding: [1, 2] }] },
    { data: [{ index: 0, embedding: Array(768).fill(0) }] },
    { data: [{ index: 0, embedding: [null, ...Array(767).fill(1)] }] },
    { data: [{ index: 1, embedding: full(1) }] },
  ];
  for (const body of bad) {
    await assert.rejects(createEmbedder('http://embed', answering(200, body).fetchFn).embed(['x']), EmbedRefusedError);
  }
  await assert.rejects(createEmbedder('http://embed', answering(200, 'not json').fetchFn).embed(['x']), EmbedUnavailableError);
});

test('a refusal, a server still loading and no answer are told apart, and no text is repeated', async () => {
  const refused = createEmbedder('http://embed', answering(400, { error: 'secret words too long' }).fetchFn);
  await assert.rejects(refused.embed(['secret words']), (error: Error) => {
    assert.ok(error instanceof EmbedRefusedError);
    assert.doesNotMatch(error.message, /secret/);
    return true;
  });
  await assert.rejects(createEmbedder('http://embed', answering(503, '').fetchFn).embed(['x']), EmbedUnavailableError);
  const down = (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch;
  await assert.rejects(createEmbedder('http://embed', down).embed(['x']), EmbedUnavailableError);
});

test('a timeout may be the text on embed, and is the server on check', async () => {
  const slow = (async () => {
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  }) as unknown as typeof fetch;
  await assert.rejects(createEmbedder('http://embed', slow).embed(['x']), EmbedRefusedError);
  await assert.rejects(createEmbedder('http://embed', slow).check(), EmbedUnavailableError);
});

test('check passes only for the expected model', async () => {
  await createEmbedder('http://embed', answering(200, { data: [{ id: SERVED_MODEL }] }).fetchFn).check();
  for (const [status, body] of [[200, { data: [{ id: 'other' }] }], [200, {}], [404, '']] as const) {
    await assert.rejects(createEmbedder('http://embed', answering(status, body).fetchFn).check(), EmbedUnavailableError);
  }
});
