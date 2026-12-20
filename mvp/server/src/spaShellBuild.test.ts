import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { RequestHandler } from 'express';

import { createApp } from './app.js';
import type { RefreshRunner } from './services/refreshRunner.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const handlerPath = path.join(repoRoot, 'apps/web/build/handler.js');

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

function titles(html: string): string[] {
  return [...html.matchAll(/<title>([\s\S]*?)<\/title>/gi)].map((match) => match[1].trim());
}

function anchors(html: string): { href: string; text: string }[] {
  const found: { href: string; text: string }[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = match[1] ?? '';
    const hrefMatch = /\bhref\s*=\s*"([^"]*)"/i.exec(attrs);
    const text = (match[2] ?? '').replace(/<[^>]+>/g, '').trim();
    found.push({ href: hrefMatch?.[1] ?? '', text });
  }
  return found;
}

test('built shell serves /shell and /shell/deep; GET / is the shell', async () => {
  if (!existsSync(handlerPath)) {
    throw new Error('apps/web build is missing; run `bun run build` in apps/web');
  }

  const mod = (await import(pathToFileURL(handlerPath).href)) as { handler: RequestHandler };
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const app = createApp({
    refreshRunner: makeRefreshRunner(),
    shellHandler: mod.handler,
  });
  const { baseUrl, close } = await startServer(app);

  try {
    const root = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(root.status, 200);
    const rootHtml = await root.text();
    // The address stays /. The shell is served here; it is not a redirect to /shell. NEWS-457: the page
    // draws in the browser (Home or the landing page, once the session check ends), so the server
    // renders no heading for it.
    assert.ok(rootHtml.includes('/shell/_app/'), 'expected the shell at /');
    assert.equal(rootHtml.includes('Add story'), false, '/ is the dashboard, not the Brief');

    // NEWS-457: the how-it-works page is open without a session.
    const how = await fetch(`${baseUrl}/how-it-works`, { redirect: 'manual' });
    assert.equal(how.status, 200);
    const howHtml = await how.text();
    assert.ok(howHtml.includes('/shell/_app/'), 'expected the shell at /how-it-works');
    assert.ok(howHtml.includes('How this works'), 'expected the how-it-works heading');
    assert.ok(howHtml.includes('id="label-official_ruling"'), 'expected the label rows');

    // NEWS-312: the old Brief address goes to All topics, which carries the topic Brief.
    const brief = await fetch(`${baseUrl}/brief`, { redirect: 'manual' });
    assert.equal(brief.status, 307);
    assert.equal(brief.headers.get('location'), '/shell/topics');
    const topics = await fetch(`${baseUrl}/shell/topics`, { redirect: 'manual' });
    assert.equal(topics.status, 200);
    const topicsHtml = await topics.text();
    assert.ok(topicsHtml.includes('All topics'), 'expected All topics at /shell/topics');
    // The Brief and its tools draw in the browser once the reader's topic states load.
    assert.ok(topicsHtml.includes('/shell/_app/'), 'expected the shell on All topics');
    const topicPage = await fetch(`${baseUrl}/shell/topics/some-topic`, { redirect: 'manual' });
    assert.equal(topicPage.status, 200);
    const edit = await fetch(`${baseUrl}/shell/topics/edit`, { redirect: 'manual' });
    assert.equal(edit.status, 200);
    // NEWS-341, NEWS-342, NEWS-343, NEWS-368: the Stories, Sources, private story and Morning pages draw in the
    // browser, so assert the shell.
    for (const pathname of ['/shell/stories', '/shell/sources', '/shell/stories/new', '/shell/story/some-id/write', '/shell/morning/osint/2026-11-12']) {
      const page = await fetch(`${baseUrl}${pathname}`, { redirect: 'manual' });
      assert.equal(page.status, 200, pathname);
      assert.ok((await page.text()).includes('/shell/_app/'), `expected the shell at ${pathname}`);
    }

    const shell = await fetch(`${baseUrl}/shell`);
    assert.equal(shell.status, 200);
    const shellHtml = await shell.text();
    // CI's container check greps the served page for this exact heading, so it must stay bare.
    assert.ok(shellHtml.includes('<h1>Informed News</h1>'), 'expected the Informed News heading');
    assert.ok(shellHtml.includes('informed-news'), 'expected the informed-news brand');
    const shellLinks = anchors(shellHtml);
    assert.ok(
      shellLinks.some((link) => link.href === '/shell' && link.text === 'Home'),
      'expected a Home link to /shell',
    );
    assert.ok(
      shellLinks.some((link) => link.href === '/shell/topics' && link.text === 'Topics'),
      'expected a Topics link to /shell/topics',
    );
    // The mockup's nav order (NEWS-341, NEWS-342).
    const nav = shellLinks.filter((link) => ['Home', 'Stories', 'Topics', 'Sources'].includes(link.text));
    assert.deepEqual(
      nav.map((link) => [link.text, link.href]),
      [
        ['Home', '/shell'],
        ['Stories', '/shell/stories'],
        ['Topics', '/shell/topics'],
        ['Sources', '/shell/sources'],
      ],
    );
    assert.equal(
      shellLinks.some((link) => link.text === 'Brief'),
      false,
      'built /shell has no Brief link',
    );
    assert.equal(
      shellLinks.some((link) => link.href === '/shell/deep' || link.text === 'Deep link'),
      false,
      'built /shell has no /shell/deep link',
    );
    assert.equal(shellHtml.includes('Developing stories'), false);
    assert.equal(shellHtml.includes('>Breaking<'), false);
    assert.deepEqual(titles(shellHtml), ['Informed News']);

    const deep = await fetch(`${baseUrl}/shell/deep`);
    assert.equal(deep.status, 200);
    const deepHtml = await deep.text();
    assert.ok(deepHtml.includes('<h1>Shell deep link</h1>'));
    assert.deepEqual(titles(deepHtml), ['Shell deep link']);

    const missing = await fetch(`${baseUrl}/shell/missing`);
    assert.equal(missing.status, 404);
    await missing.arrayBuffer();

    const scriptSrc = [
      ...shellHtml.matchAll(/<script\b[^>]*\bsrc\s*=\s*"([^"]+)"/gi),
      ...shellHtml.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g),
    ]
      .map((match) => match[1])
      .find((src) => src.includes('/shell/_app/'));
    assert.ok(scriptSrc, 'expected a script URL under /shell/_app/');
    const assetUrl = new URL(scriptSrc, `${baseUrl}/shell`);
    const asset = await fetch(assetUrl);
    assert.equal(asset.status, 200);
    const contentType = asset.headers.get('content-type') ?? '';
    assert.match(contentType, /javascript/i);
    await asset.arrayBuffer();

    // NEWS-403: the shell fonts are cached for a year, so a reload paints in Geist without
    // re-checking them first (a late swap reflowed the header).
    for (const file of ['Geist-Variable.woff2', 'GeistMono-Variable.woff2']) {
      const font = await fetch(`${baseUrl}/shell/fonts/${file}?v=1`);
      assert.equal(font.status, 200, file);
      assert.equal(font.headers.get('cache-control'), 'public, max-age=31536000, immutable', file);
      await font.arrayBuffer();
    }
  } finally {
    await close();
  }

  // The JSON home page is registered only when no shell handler is mounted.
  const jsonApp = createApp({
    refreshRunner: makeRefreshRunner(),
  });
  const jsonServer = await startServer(jsonApp);
  try {
    const root = await fetch(`${jsonServer.baseUrl}/`);
    assert.equal(root.status, 200);
    assert.deepEqual(await root.json(), { message: 'Informed News MVP server' });
  } finally {
    await jsonServer.close();
  }
});

test('built shell redirects /latest and /latest/world, and serves /latest/world/1 to redirect in the browser', async () => {
  if (!existsSync(handlerPath)) {
    throw new Error('apps/web build is missing; run `bun run build` in apps/web');
  }

  const mod = (await import(pathToFileURL(handlerPath).href)) as { handler: RequestHandler };
  process.env.SESSION_SECRET = 'test-secret';
  process.env.MVP_PASSWORD = 'pw';
  delete process.env.MVP_PASSWORD_HASH;

  const app = createApp({
    refreshRunner: makeRefreshRunner(),
    shellHandler: mod.handler,
  });
  const { baseUrl, close } = await startServer(app);

  try {
    for (const pathname of ['/latest', '/latest/world']) {
      const resp = await fetch(`${baseUrl}${pathname}`, { redirect: 'manual' });
      assert.equal(resp.status, 307, pathname);
      assert.equal(resp.headers.get('location'), '/shell/topics', pathname);
    }
    // A shared story link needs the Brief to find its topic, so the browser redirects it.
    const resp = await fetch(`${baseUrl}/latest/world/1`, { redirect: 'manual' });
    assert.equal(resp.status, 200);
    assert.ok((await resp.text()).includes('/shell/_app/'), '/latest/world/1 should be the shell');
  } finally {
    await close();
  }
});
