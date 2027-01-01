import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { before, test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import type { Worker } from 'node:worker_threads';
import { resolveGoogleNewsUrl } from './googleNewsResolve.js';
import { MAX_PARSE_HTML_CHARS } from './htmlParseGuard.js';
import {
  createPageParser,
  PAGE_PARSE_MAX_HANDOVER_CHARS,
  PageParseError,
  pageParser,
  type PageParserOptions,
} from './pageParse.js';
import { extractPublisherBodyFromHtml, scrapePublisherBody } from './publisherBodyScrape.js';
import { scrapePublisherUrl } from './publisherScrape.js';

/**
 * NEWS-561. The hostile pages are smaller than an attacker could send. They still take far longer
 * than SHORT_LIMIT_MS to parse, but a version that parses on the main thread fails in seconds.
 */
const SHORT_LIMIT_MS = 500;
/** Docker's health check allows 5 s. */
const HOLD_UP_BUDGET_MS = 1_000;
const PAGE_URL = 'https://publisher.example.com/story';

const SENTENCE = 'The committee voted after a long debate about the measure. ';
const ORDINARY = `<html><head><title>Ordinary</title></head><body><article><p>${SENTENCE.repeat(8)}</p><a href="https://origin.example.org/a">Source</a></article></body></html>`;
const deep = (chars: number) => '<div>'.repeat(chars / 5);
const wide = (chars: number) => `<article>${'<p>a</p>'.repeat(chars / 8)}</article>`;
const openScripts = () => '<script>'.repeat(150_000);

const UNREADABLE = {
  bodyText: null,
  bodyStatus: 'unavailable',
  publisherTitle: null,
  imageUrl: null,
  imageCaption: null,
  imageCredit: null,
  publishedAt: null,
};

/** Every fetch answers with this page. */
function servePage(t: TestContext, html: string, status = 200): void {
  t.mock.method(globalThis, 'fetch', async () => new Response(html, { status }));
}

/** Reads the pages with these limits. Call the result to go back to the server's own. */
function useParser(t: TestContext, options: PageParserOptions): () => void {
  const mock = t.mock.method(pageParser, 'parse', createPageParser(options).parse);
  return () => mock.mock.restore();
}

function catchWarnings(t: TestContext): () => unknown[][] {
  const warn = t.mock.method(console, 'warn', () => {});
  return () => warn.mock.calls.map((call) => call.arguments);
}

// tsx starts a thread of its own with the first worker. Get that out of the way of the counts below.
before(async () => {
  await createPageParser({ limitMs: 30_000 }).parse({ kind: 'googleSignature', html: '' });
});

/** The workers started while the test runs that have not ended yet. */
function trackWorkers(t: TestContext): { started: () => number; allEnded: () => Promise<void> } {
  const ends: Promise<void>[] = [];
  const onWorker = (worker: Worker) => {
    ends.push(new Promise((resolve) => worker.once('exit', () => resolve())));
  };
  process.on('worker', onWorker);
  t.after(() => process.off('worker', onWorker));
  return { started: () => ends.length, allEnded: async () => void (await Promise.all(ends)) };
}

/** Longest time the main thread was held up while `work` ran. */
async function longestHoldUp(work: () => Promise<void>): Promise<number> {
  let longest = 0;
  let last = performance.now();
  const tick = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  };
  const timer = setInterval(tick, 10);
  try {
    await work();
  } finally {
    clearInterval(timer);
    tick();
  }
  return longest;
}

function resolveGoogle(): Promise<string | null> {
  const cachePath = path.join(mkdtempSync(path.join(tmpdir(), 'page-parse-')), 'cache.json');
  return resolveGoogleNewsUrl('https://news.google.com/rss/articles/CBMiAbc?oc=5', { cachePath });
}

const readBody = async () => assert.deepEqual(await scrapePublisherBody(PAGE_URL), UNREADABLE);
const readLink = async () => assert.equal(await scrapePublisherUrl(PAGE_URL), null);
const readGoogle = async () => assert.equal(await resolveGoogle(), null);

const HOSTILE: Array<[name: string, html: () => string, read: () => Promise<void>, address: string]> = [
  ['body, deeply nested', () => deep(150_000), readBody, PAGE_URL],
  ['body, scripts that never close', openScripts, readBody, PAGE_URL],
  ['link, deeply nested', () => deep(250_000), readLink, PAGE_URL],
  ['link, very wide', () => wide(400_000), readLink, PAGE_URL],
  ['link, scripts that never close', openScripts, readLink, PAGE_URL],
  ['Google News, deeply nested', () => deep(800_000), readGoogle, 'https://news.google.com/articles/CBMiAbc'],
  ['Google News, scripts that never close', openScripts, readGoogle, 'https://news.google.com/articles/CBMiAbc'],
];

for (const [name, html, read, address] of HOSTILE) {
  test(`a hostile page does not hold up the main thread: ${name}`, async (t) => {
    const useServerLimits = useParser(t, { limitMs: SHORT_LIMIT_MS });
    const warnings = catchWarnings(t);
    const workers = trackWorkers(t);
    servePage(t, html());

    const holdUp = await longestHoldUp(read);

    assert.ok(holdUp < HOLD_UP_BUDGET_MS, `main thread held up for ${Math.round(holdUp)} ms`);
    assert.equal(workers.started(), 1, 'one worker, no retry');
    assert.equal(warnings().length, 1);
    const line = String(warnings()[0]![0]);
    assert.ok(line.includes(address), line);
    assert.match(line, /page parse stopped after 500 ms/);

    // The next ordinary page is read as usual, and nothing is left running.
    useServerLimits();
    servePage(t, ORDINARY);
    assert.equal((await scrapePublisherBody(PAGE_URL)).bodyStatus, 'ok');
    await workers.allEnded();
  });
}

test('the server itself allows 3 seconds per page, and reads the next page after giving one up', async (t) => {
  const warnings = catchWarnings(t);
  servePage(t, deep(MAX_PARSE_HTML_CHARS));
  const started = performance.now();
  await readBody();
  const elapsed = performance.now() - started;
  assert.ok(elapsed >= 2_990 && elapsed < 5_000, `gave up after ${Math.round(elapsed)} ms`);
  assert.match(String(warnings()[0]![0]), /stopped after 3000 ms/);

  servePage(t, ORDINARY);
  assert.equal(await scrapePublisherUrl(PAGE_URL), 'https://origin.example.org/a');
});

test('a hostile page behind a blocked status stays blocked, with one warning', async (t) => {
  useParser(t, { limitMs: SHORT_LIMIT_MS });
  const warnings = catchWarnings(t);
  servePage(t, deep(150_000), 403);
  assert.deepEqual(await scrapePublisherBody(PAGE_URL), { ...UNREADABLE, bodyStatus: 'blocked' });
  assert.equal(warnings().length, 1);
  assert.match(String(warnings()[0]![0]), /publisher\.example\.com\/story: page parse stopped/);
});

test('an ordinary article of 1,000,000 characters is read in full, same as without the worker', async (t) => {
  const paragraph = `<p>${SENTENCE.repeat(12)}<a href="https://origin.example.org/a">Source</a></p>\n`;
  const head =
    '<html><head><title>Long</title><meta property="og:image" content="/hero.jpg"><meta name="date" content="2026-09-27T07:00:00Z"></head><body><article>';
  const html = (head + paragraph.repeat(2_000)).slice(0, MAX_PARSE_HTML_CHARS);
  assert.equal(html.length, MAX_PARSE_HTML_CHARS);
  // A slow machine must not decide whether the two results are equal.
  useParser(t, { limitMs: 30_000 });
  servePage(t, html);

  const result = await scrapePublisherBody(PAGE_URL);
  assert.equal(result.bodyStatus, 'ok');
  assert.equal(result.imageUrl, 'https://publisher.example.com/hero.jpg');
  assert.deepEqual(result, extractPublisherBodyFromHtml(html, PAGE_URL));
  assert.equal(await scrapePublisherUrl(PAGE_URL), 'https://origin.example.org/a');
});

test('the Google News parser has the same size cap as the other two', async () => {
  const signature = '<div data-n-a-sg="SIG" data-n-a-ts="17"></div>';
  const parse = (html: string) => createPageParser({ limitMs: 30_000 }).parse({ kind: 'googleSignature', html });
  // Scripts do not count against the cap, other markup does.
  const script = `<script>${'x'.repeat(MAX_PARSE_HTML_CHARS)}</script>`;
  assert.deepEqual(await parse(script + signature), { sig: 'SIG', ts: 17 });
  assert.equal(await parse(`<p>${'x'.repeat(MAX_PARSE_HTML_CHARS)}</p>${signature}`), null);
  const fits = `<p>${'x'.repeat(MAX_PARSE_HTML_CHARS - signature.length - 7)}</p>${signature}`;
  assert.equal(fits.length, MAX_PARSE_HTML_CHARS);
  assert.deepEqual(await parse(fits), { sig: 'SIG', ts: 17 });
});

test('a page cannot hand back a huge title, caption or address', async (t) => {
  const huge = 900_000;
  const page = (head: string) => `<html><head>${head}</head><body><article><p>${SENTENCE.repeat(8)}</p>
    <a href="https://origin.example.org/${'a'.repeat(3_000)}">Long</a>
    <a href="https://origin.example.org/${'é'.repeat(1_000)}">Long once encoded</a><a href="https://origin.example.org/a">Short</a></article></body></html>`;

  // The emoji sits across the cut and must not be halved.
  servePage(t, page(`<title>${'t'.repeat(499)}\u{1f600}${'word '.repeat(huge / 5)}</title>
    <meta property="og:image" content="/hero.jpg"><meta property="og:image:alt" content="${'c'.repeat(10_000)}">`));
  const result = await scrapePublisherBody(PAGE_URL);
  assert.equal(result.bodyStatus, 'ok');
  assert.equal(result.publisherTitle, 't'.repeat(499));
  assert.equal(result.imageCaption, 'c'.repeat(500));
  assert.equal(result.imageUrl, 'https://publisher.example.com/hero.jpg');

  for (const title of [
    `<meta property="og:title" content="${'t'.repeat(huge)}">`,
    `<title></title><h1>${'t'.repeat(huge)}</h1>`,
  ]) {
    servePage(t, page(`${title}<meta property="og:image" content="/${'i'.repeat(3_000)}.jpg">`));
    const long = await scrapePublisherBody(PAGE_URL);
    assert.equal(long.publisherTitle, 't'.repeat(500));
    assert.equal(long.imageUrl, null);
  }
  assert.equal(await scrapePublisherUrl(PAGE_URL), 'https://origin.example.org/a');
});

test('a hostile address cannot forge a log line', async (t) => {
  useParser(t, { workerUrl: FAKE_WORKER });
  const warnings = catchWarnings(t);
  servePage(t, 'throws');
  const address = 'https://publisher.example.com/a\r\n[auth] signed in %s\u001b[2K\u2028\u202e';
  await scrapePublisherBody(address);
  await scrapePublisherUrl(address);
  servePage(t, 'gone', 500);
  await scrapePublisherBody(address);
  await scrapePublisherUrl(address);

  assert.equal(warnings().length, 4);
  for (const args of warnings()) {
    // One argument only: with more, console.warn fills in the %s.
    assert.equal(args.length, 1);
    assert.doesNotMatch(String(args[0]), /[\p{C}\p{Zl}\p{Zp}]/u);
    assert.match(String(args[0]), /publisher\.example\.com\/a\?\?\[auth\] signed in %s/);
  }
});

/** Does what the page's text says, to stand in for a parser that goes wrong. */
const FAKE_WORKER = new URL(
  `data:text/javascript,${encodeURIComponent(`
    import { parentPort, resourceLimits, workerData } from 'node:worker_threads';
    const startedAt = Date.now();
    switch (workerData.html) {
      case 'throws': throw new Error('parser broke');
      case 'exits': process.exit(0);
      case 'ends': break;
      case 'loops': for (;;) {}
      case 'idles': setInterval(() => {}, 1000); break;
      case 'eats memory': { const kept = []; for (;;) kept.push(new Array(1000).fill(0.5)); }
      case 'rejects': Promise.reject(new Error('late failure')); break;
      case 'answers and stays': parentPort.postMessage('done'); setInterval(() => {}, 1000); break;
      case 'answers twice, then throws':
        parentPort.postMessage('done'); parentPort.postMessage('again'); throw new Error('too late');
      case 'takes a while':
        setTimeout(() => parentPort.postMessage([startedAt, Date.now()]), 250); break;
      case 'says its memory limit': parentPort.postMessage(resourceLimits.maxOldGenerationSizeMb); break;
      default: parentPort.postMessage('done');
    }
  `)}`,
);
const fakeJob = (html: string) => ({ kind: 'body', html, pageUrl: PAGE_URL }) as const;

test('a worker that fails in any way gives the page up and frees its turn', async (t) => {
  const workers = trackWorkers(t);
  // One turn in all: if one is not given back, the next page waits for ever.
  const { parse } = createPageParser({ workerUrl: FAKE_WORKER, maxWorkers: 1, maxHeapMb: 32, limitMs: 10_000 });
  const fails = (html: string, reason: RegExp) =>
    assert.rejects(parse(fakeJob(html)), (err: unknown) => {
      assert.ok(err instanceof PageParseError);
      assert.match(err.message, reason);
      return true;
    });

  await fails('throws', /parser broke/);
  await fails('rejects', /late failure/);
  await fails('exits', /exited with code 0 and no result/);
  await fails('ends', /exited with code 0 and no result/);
  assert.equal(await parse(fakeJob('ordinary')), 'done');
  assert.equal(await parse(fakeJob('answers twice, then throws')), 'done');
  assert.equal(await parse(fakeJob('answers and stays')), 'done');
  assert.equal(await parse(fakeJob('ordinary')), 'done');
  await workers.allEnded();
});

test('a crash that is told before the result it followed does not lose the result', async () => {
  const { parse } = createPageParser({ workerUrl: FAKE_WORKER, maxWorkers: 1, limitMs: 10_000 });
  // The order is up to Node and rare, so the test plays both events itself.
  process.once('worker', (worker: Worker) => {
    setImmediate(() => {
      worker.emit('error', new Error('told too early'));
      worker.emit('message', 'done');
    });
  });
  assert.equal(await parse(fakeJob('idles')), 'done');
});

test('a worker that never answers is stopped at the limit', async (t) => {
  const workers = trackWorkers(t);
  const { parse } = createPageParser({ workerUrl: FAKE_WORKER, maxWorkers: 1, limitMs: 300 });
  await assert.rejects(parse(fakeJob('loops')), /stopped after 300 ms/);
  await assert.rejects(parse(fakeJob('idles')), /stopped after 300 ms/);
  await workers.allEnded();
});

test('a worker that cannot be started gives the page up and frees its turn', async () => {
  const missing = createPageParser({ workerUrl: new URL('./noSuchWorker.js', import.meta.url), maxWorkers: 1 });
  await assert.rejects(missing.parse(fakeJob('ordinary')), PageParseError);
  await assert.rejects(missing.parse(fakeJob('ordinary')), PageParseError);

  const refused = createPageParser({ workerUrl: new URL('https://example.com/worker.js'), maxWorkers: 1 });
  await assert.rejects(refused.parse(fakeJob('ordinary')), /page parser did not start/);
  await assert.rejects(refused.parse(fakeJob('ordinary')), /page parser did not start/);
});

test('a worker gets 256 MB of memory', async () => {
  const { parse } = createPageParser({ workerUrl: FAKE_WORKER, limitMs: 10_000 });
  assert.equal(await parse(fakeJob('says its memory limit')), 256);
});

test('no more than 2 workers run at once', async () => {
  const { parse } = createPageParser({ workerUrl: FAKE_WORKER, limitMs: 10_000 });
  const spans = (await Promise.all(
    Array.from({ length: 6 }, () => parse(fakeJob('takes a while'))),
  )) as unknown as Array<[number, number]>;
  const atOnce = spans.map(([start]) => spans.filter(([from, to]) => from <= start && start < to).length);
  assert.equal(Math.max(...atOnce), 2);
});

test('waiting for a turn does not count against the limit', async () => {
  const limitMs = 1_500;
  const { parse } = createPageParser({ workerUrl: FAKE_WORKER, maxWorkers: 1, limitMs });
  const started = performance.now();
  const first = assert.rejects(parse(fakeJob('loops')), /stopped after/);
  assert.equal(await parse(fakeJob('ordinary')), 'done');
  assert.ok(performance.now() - started >= limitMs, 'the second page had to wait out the first');
  await first;
});

test('a result that is already here counts, even when the main thread was busy past the limit', async () => {
  const { parse } = createPageParser({ workerUrl: FAKE_WORKER, limitMs: 1_500 });
  const result = parse(fakeJob('ordinary'));
  await new Promise((resolve) => setImmediate(resolve));
  const until = performance.now() + 2_000;
  while (performance.now() < until);
  assert.equal(await result, 'done');
});

/** Runs a script in its own process, with createPageParser, FAKE_WORKER and `read` at hand. */
async function runApart(script: string): Promise<string> {
  const source = `(async () => {
    const { createPageParser } = await import(${JSON.stringify(new URL('./pageParse.ts', import.meta.url).href)});
    const FAKE_WORKER = new URL(process.argv[1]);
    const read = (parser, html) => parser.parse({ kind: 'body', html, pageUrl: 'https://a.example/' })
      .then((result) => console.log(result.bodyStatus ?? 'done'), (err) => console.log(err.message));
    ${script}
  })()`;
  // A --max-old-space-size in NODE_OPTIONS would override the worker's own memory limit.
  const { NODE_OPTIONS: _options, NODE_TEST_CONTEXT: _context, ...env } = process.env;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--import', 'tsx', '-e', source, FAKE_WORKER.href],
    { timeout: 20_000, env },
  );
  return stdout;
}

test('a worker keeps the process alive until its page is done, and no longer', async () => {
  // Killed, and so rejected, if a worker or its 60 s timer keeps the process alive.
  const out = await runApart(`
    const parser = createPageParser({ workerUrl: FAKE_WORKER, maxWorkers: 1, limitMs: 60_000 });
    read(parser, 'takes a while');
    read(parser, 'answers and stays');
  `);
  assert.equal(out, 'done\ndone\n');
});

test('a worker that runs out of memory gives the page up, and the process lives on', async () => {
  const out = await runApart(`
    const parser = createPageParser({ workerUrl: FAKE_WORKER, maxWorkers: 1, maxHeapMb: 32, limitMs: 15_000 });
    await read(parser, 'eats memory');
    await read(parser, 'ordinary');
  `);
  assert.match(out, /^page parse failed: .*memory.*\ndone\n$/);
});

test('a page larger than the memory limit does not take the process down', async () => {
  // Handed over whole, this page aborts the process ("Reached heap limit").
  assert.equal(PAGE_PARSE_MAX_HANDOVER_CHARS, 10_000_000);
  const out = await runApart(`
    const parser = createPageParser({ maxHeapMb: 64, limitMs: 15_000 });
    await read(parser, 'x'.repeat(150_000_000));
    await read(parser, '<article>' + 'word '.repeat(100));
  `);
  assert.equal(out, 'unavailable\nok\n');
});
