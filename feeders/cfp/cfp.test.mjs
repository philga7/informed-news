// CFP plain-list feeder (NEWS-416).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseFeed, itemId, toCfpItems, newItems, cfpSpec, validateCfp, FEED_URL, FIRST_RUN_HOURS } from './feed.mjs';
import { runFeeder, EXIT } from '../lib/run.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FEED = readFileSync(join(here, 'fixtures', 'feed.xml'), 'utf8');
// 7 PM ET on Dec 14, 2026
const NOW = new Date('2026-12-15T00:00:00Z');

test('parses a saved CFP RSS fixture into items with title, link, publish time and guid', () => {
	const items = parseFeed(FEED);
	assert.equal(items.length, 6);
	assert.deepEqual(items[0], {
		title: 'Criminal charges dismissed against James Comey.',
		link: 'https://citizenfreepress.com/breaking/criminal-charges-dismissed-against-james-comey/',
		pubDate: new Date('2026-12-14T22:24:01Z'),
		guid: 'https://citizenfreepress.com/?p=825603'
	});
	// Entities are decoded.
	assert.equal(items[1].title, 'Comey still faces charges in ’86 47′ seashell case.');
	assert.equal(items[2].title, 'Most Influential in News Media 2026. New list is out. | Citizen Free Press makes top 25.');
	assert.equal(items[4].title, 'Rosie O’Donnell — I’m back and I’m staying.');
});

test('CDATA titles and & entities parse too; an item with no title, link or date is skipped', () => {
	const xml = `<rss><channel>
		<item><title><![CDATA[A & B <ok>]]></title><link>https://x.example/a?b=1&amp;c=2</link><pubDate>Mon, 14 Dec 2026 10:00:00 +0000</pubDate><guid>https://citizenfreepress.com/?p=1</guid></item>
		<item><title>No date</title><link>https://x.example/b</link><guid>https://citizenfreepress.com/?p=2</guid></item>
		<item><link>https://x.example/c</link><pubDate>Mon, 14 Dec 2026 10:00:00 +0000</pubDate></item>
	</channel></rss>`;
	const items = parseFeed(xml);
	assert.equal(items.length, 1);
	assert.equal(items[0].title, 'A & B <ok>');
	assert.equal(items[0].link, 'https://x.example/a?b=1&c=2');
});

test('a page that is not RSS is a data error', () => {
	assert.throws(() => parseFeed('<html><body>Just a moment...</body></html>'), /not an RSS feed/);
});

test('builds the stable id from the guid', () => {
	assert.equal(itemId({ guid: 'https://citizenfreepress.com/?p=825603', link: 'x' }), 'cfp:825603');
	// No post number: a stable hash of the guid (or the link), within the id rules.
	const id = itemId({ guid: 'tag:other', link: 'x' });
	assert.match(id, /^cfp:g-[0-9a-f]{16}$/);
	assert.equal(itemId({ guid: 'tag:other', link: 'y' }), id);
	assert.match(itemId({ guid: '', link: 'https://x.example/a' }), /^cfp:g-[0-9a-f]{16}$/);
});

test('items carry title, link, roundupAt and sourceName only: no topic, status or footer', () => {
	const items = toCfpItems(parseFeed(FEED));
	assert.equal(items.length, 6);
	assert.deepEqual(items[0], {
		kind: 'cfp_item',
		id: 'cfp:825603',
		roundupAt: '2026-12-14T17:24:01-05:00',
		title: 'Criminal charges dismissed against James Comey.',
		url: 'https://citizenfreepress.com/breaking/criminal-charges-dismissed-against-james-comey/',
		sourceName: 'Citizen Free Press'
	});
	for (const item of items) {
		assert.deepEqual(Object.keys(item).sort(), ['id', 'kind', 'roundupAt', 'sourceName', 'title', 'url']);
		assert.equal(item.kind, 'cfp_item');
	}
});

test('skips items already seen', () => {
	const items = toCfpItems(parseFeed(FEED));
	const { post, seenOnly } = newItems(items, { seen: ['cfp:825603', 'cfp:825605'] }, NOW);
	assert.deepEqual(post.map((i) => i.id), ['cfp:825595', 'cfp:825594', 'cfp:825599', 'cfp:825601']);
	assert.deepEqual(seenOnly, []);
});

test(`first run: only the last ${FIRST_RUN_HOURS} hours post; older items are marked seen`, () => {
	const items = toCfpItems(parseFeed(FEED));
	// 6:30 PM UTC Dec 15: 24 hours back is 6:30 PM UTC Dec 14, so the 18:25:58 item is the only one too old.
	const { post, seenOnly } = newItems(items, {}, new Date('2026-12-15T18:30:00Z'));
	assert.deepEqual(post.map((i) => i.id), ['cfp:825603', 'cfp:825605', 'cfp:825595', 'cfp:825594', 'cfp:825599']);
	assert.deepEqual(seenOnly, ['cfp:825601']);
});

// ---- the whole feeder ----

function setup() {
	const dir = mkdtempSync(join(tmpdir(), 'cfp-'));
	const file = join(dir, 'env');
	writeFileSync(file, `INGEST_BASE_URL=https://site.example\nCFP_FEEDER_TOKEN=tok-cfp1\nTELEGRAM_BOT_TOKEN=1:abcd\nTELEGRAM_CHAT_ID=-1009\nFEEDERS_STATE_DIR=${dir}/state\n`);
	return { dir, file };
}

function fakeFetch({ feed = FEED, feedStatus = 200, answer = () => ({ status: 201, outcome: 'created' }) } = {}) {
	const calls = { feed: 0, ingest: [], telegram: [] };
	const fn = async (url, init = {}) => {
		const u = String(url);
		if (u === FEED_URL) {
			calls.feed += 1;
			calls.ua = init.headers?.['user-agent'];
			return new Response(feed, { status: feedStatus });
		}
		if (u === 'https://site.example/api/ingest') {
			const body = JSON.parse(init.body);
			calls.ingest.push(body);
			return new Response(JSON.stringify({ results: body.items.map((item, index) => ({ index, ...answer(item) })) }), { status: 200 });
		}
		if (u.startsWith('https://api.telegram.org/')) {
			calls.telegram.push(JSON.parse(init.body));
			return new Response('{"ok":true}', { status: 200 });
		}
		throw new Error(`unexpected ${u}`);
	};
	fn.calls = calls;
	return fn;
}

async function runCfp(s, fetch, argv = []) {
	const out = [];
	const code = await runFeeder(cfpSpec, {
		argv,
		processEnv: { FEEDERS_ENV_FILE: s.file },
		fetch,
		now: () => NOW,
		sleep: async () => {},
		stdout: (x) => out.push(x),
		stderr: (x) => out.push(x)
	});
	return { code, out, state: () => JSON.parse(readFileSync(join(s.dir, 'state', 'cfp.json'), 'utf8')) };
}

test('a normal run posts only new items; running again posts nothing new', async () => {
	const s = setup();
	const f1 = fakeFetch();
	const r1 = await runCfp(s, f1);
	assert.equal(r1.code, EXIT.OK);
	assert.match(f1.calls.ua, /informed-news-feeders/);
	assert.equal(f1.calls.ingest.length, 1);
	assert.equal(f1.calls.ingest[0].items.length, 6);
	assert.equal(r1.state().seen.length, 6);

	const f2 = fakeFetch();
	const r2 = await runCfp(s, f2);
	assert.equal(r2.code, EXIT.OK);
	assert.equal(f2.calls.ingest.length, 0);
	assert.match(r2.out.join('\n'), /nothing new/);
});

test('200 unchanged counts as seen', async () => {
	const s = setup();
	const f = fakeFetch({ answer: () => ({ status: 200, outcome: 'unchanged' }) });
	await runCfp(s, f);
	const f2 = fakeFetch();
	const r2 = await runCfp(s, f2);
	assert.equal(f2.calls.ingest.length, 0);
	assert.equal(r2.state().seen.length, 6);
});

test('splits more than 100 new items into batches', async () => {
	const many = Array.from({ length: 150 }, (_, i) => {
		const t = new Date(NOW.getTime() - (i + 1) * 60_000).toUTCString().replace('GMT', '+0000');
		return `<item><title>Item ${i}</title><link>https://citizenfreepress.com/breaking/i-${i}/</link><pubDate>${t}</pubDate><guid isPermaLink="false">https://citizenfreepress.com/?p=${900000 + i}</guid></item>`;
	});
	const s = setup();
	const f = fakeFetch({ feed: `<rss><channel>${many.join('')}</channel></rss>` });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.deepEqual(f.calls.ingest.map((b) => b.items.length), [100, 50]);
});

test('feed failure sends one Telegram line and exits non-zero', async () => {
	const s = setup();
	const f = fakeFetch({ feedStatus: 503 });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.DATA);
	assert.equal(f.calls.feed, 2);
	assert.equal(f.calls.ingest.length, 0);
	assert.equal(f.calls.telegram.length, 1);
	assert.match(f.calls.telegram[0].text, /CFP feed/);
});

test('a refused post sends one Telegram line and exits non-zero', async () => {
	const s = setup();
	const f = fakeFetch({ answer: () => ({ status: 422, outcome: 'invalid', error: 'title is required' }) });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.INVALID);
	assert.equal(f.calls.telegram.length, 1);
});

test('dry run prints the new items and posts nothing', async () => {
	const s = setup();
	const f = fakeFetch();
	const r = await runCfp(s, f, ['--dry-run']);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 0);
	assert.match(r.out.join('\n'), /"kind": "cfp_item"/);
});

test('first run with every item too old: nothing posts, all are marked seen, next run still posts nothing', async () => {
	const s = setup();
	const later = new Date('2026-12-20T00:00:00Z');
	const run = async (fetch) =>
		runFeeder(cfpSpec, { argv: [], processEnv: { FEEDERS_ENV_FILE: s.file }, fetch, now: () => later, sleep: async () => {}, stdout: () => {}, stderr: () => {} });
	const f1 = fakeFetch();
	assert.equal(await run(f1), EXIT.OK);
	assert.equal(f1.calls.ingest.length, 0);
	assert.equal(JSON.parse(readFileSync(join(s.dir, 'state', 'cfp.json'), 'utf8')).seen.length, 6);
	const f2 = fakeFetch();
	assert.equal(await run(f2), EXIT.OK);
	assert.equal(f2.calls.ingest.length, 0);
});

test('an empty feed or one with no readable items is a data error, never "nothing new"', () => {
	assert.throws(() => parseFeed('<rss><channel><title>x</title></channel></rss>'), /no items/);
	assert.throws(() => parseFeed('<rss><channel><item><title>t</title></item></channel></rss>'), /no items/);
});

test('a challenge page with status 200: data exit, one Telegram line, no state written', async () => {
	const s = setup();
	const f = fakeFetch({ feed: '<html><body>Just a moment...</body></html>' });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.DATA);
	assert.equal(f.calls.telegram.length, 1);
	assert.throws(() => r.state());
});

test('a failed run marks nothing seen: the next run posts the same items again', async () => {
	const s = setup();
	await runCfp(s, fakeFetch({ answer: () => ({ status: 422, outcome: 'invalid', error: 'x' }) }));
	assert.throws(() => JSON.parse(readFileSync(join(s.dir, 'state', 'cfp.json'), 'utf8')));
	const f = fakeFetch();
	await runCfp(s, f);
	assert.equal(f.calls.ingest[0].items.length, 6);
});

test('409 counts as seen', async () => {
	const s = setup();
	await runCfp(s, fakeFetch({ answer: () => ({ status: 409, outcome: 'conflict', error: 'different' }) }));
	const f = fakeFetch();
	await runCfp(s, f);
	assert.equal(f.calls.ingest.length, 0);
});

test('a dry run writes no state file', async () => {
	const s = setup();
	await runCfp(s, fakeFetch(), ['--dry-run']);
	assert.throws(() => JSON.parse(readFileSync(join(s.dir, 'state', 'cfp.json'), 'utf8')));
});

test('an item with a bad link is dropped, the others post; validateCfp checks the ingest rules', async () => {
	const s = setup();
	const feed = FEED.replace('https://citizenfreepress.com/breaking/criminal-charges-dismissed-against-james-comey/', 'javascript:alert(1)');
	const f = fakeFetch({ feed });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest[0].items.length, 5);
	assert.equal(validateCfp({ kind: 'cfp_item', id: 'cfp:1', roundupAt: '2026-12-14T10:00:00-05:00', title: 'x', url: 'ftp://x' }), 'url must be a link');
	assert.match(validateCfp({ kind: 'cfp_item', id: 'cfp:1', roundupAt: '2026-12-14T10:00:00', title: 'x', url: 'https://x' }), /roundupAt/);
	assert.match(validateCfp({ kind: 'cfp_item', id: 'cfp:1', roundupAt: '2026-12-14T10:00:00-05:00', title: 'x', url: 'https://x', topic: 't' }), /topic/);
});

test('a short feed, then the full one again, never brings back the archive', async () => {
	const s = setup();
	const later = new Date('2026-12-15T18:30:00Z'); // 24 h back is 18:30 UTC Dec 14: one fixture item is older
	const go = (fetch) => runFeeder(cfpSpec, { argv: [], processEnv: { FEEDERS_ENV_FILE: s.file }, fetch, now: () => later, sleep: async () => {}, stdout: () => {}, stderr: () => {} });
	const f1 = fakeFetch();
	await go(f1);
	assert.equal(f1.calls.ingest[0].items.length, 5);
	const short = FEED.replace(/<item>[\s\S]*?<\/item>/g, (m, off) => (off === FEED.indexOf('<item>') ? m : ''));
	await go(fakeFetch({ feed: short }));
	const f3 = fakeFetch();
	await go(f3);
	assert.equal(f3.calls.ingest.length, 0);
	const st = JSON.parse(readFileSync(join(s.dir, 'state', 'cfp.json'), 'utf8'));
	assert.equal(st.since, '2026-12-14T18:30:00.000Z');
});

test('a body cut off partway is a data error', () => {
	assert.throws(() => parseFeed(FEED.slice(0, FEED.lastIndexOf('</item>') + 7)), /cut off/);
});

test('no FEEDERS_STATE_DIR: settings exit, nothing posted', async () => {
	const s = setup();
	writeFileSync(s.file, readFileSync(s.file, 'utf8').replace(/^FEEDERS_STATE_DIR=.*$/m, ''));
	const f = fakeFetch();
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.CONFIG);
	assert.equal(f.calls.ingest.length, 0);
});
