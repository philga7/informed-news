// CFP plain-list feeder (NEWS-416).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
	parseFeed,
	itemId,
	toCfpItems,
	newItems,
	cfpSpec,
	validateCfp,
	parseHomeLinks,
	parsePostLink,
	titleKey,
	sourceLabel,
	tagWords,
	matchText,
	matchStory,
	FEED_URL,
	HOME_URL,
	FIRST_RUN_HOURS,
	MAX_POST_PAGES
} from './feed.mjs';
import { runFeeder, EXIT } from '../lib/run.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FEED = readFileSync(join(here, 'fixtures', 'feed.xml'), 'utf8');
const HOME = readFileSync(join(here, 'fixtures', 'home.html'), 'utf8');
const POST = readFileSync(join(here, 'fixtures', 'post.html'), 'utf8');
const BUFFETT_POST = 'https://citizenfreepress.com/breaking/warren-buffett-last-will-and-testament/';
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

function fakeFetch({
	feed = FEED,
	feedStatus = 200,
	home = HOME,
	homeStatus = 200,
	posts = { [BUFFETT_POST]: POST },
	stories = [],
	pageSize = 200,
	listStatus = 200,
	readStatus = {},
	answer = () => ({ status: 201, outcome: 'created' })
} = {}) {
	const calls = { feed: 0, home: 0, posts: [], ingest: [], telegram: [], storyList: [], storyRead: [], auth: [] };
	const fn = async (url, init = {}) => {
		const u = String(url);
		if (u === FEED_URL) {
			calls.feed += 1;
			calls.ua = init.headers?.['user-agent'];
			return new Response(feed, { status: feedStatus });
		}
		if (u === HOME_URL) {
			calls.home += 1;
			calls.homeUa = init.headers?.['user-agent'];
			return new Response(home, { status: homeStatus });
		}
		if (u.startsWith('https://citizenfreepress.com/')) {
			calls.posts.push(u);
			const page = u in posts ? posts[u] : 404;
			return typeof page === 'number' ? new Response('error', { status: page }) : new Response(page, { status: 200 });
		}
		if (u.startsWith('https://site.example/api/ingest/story')) {
			calls.auth.push(init.headers?.authorization);
			const url = new URL(u);
			if (url.pathname === '/api/ingest/story') {
				calls.storyList.push(u);
				if (listStatus !== 200) return new Response('{}', { status: listStatus });
				const start = Number(url.searchParams.get('cursor') ?? 0);
				const page = stories.slice(start, start + pageSize);
				const next = start + pageSize < stories.length ? String(start + pageSize) : null;
				const items = page.map((st) => ({ id: st.id, status: st.status ?? 'active', removed: st.removed ?? false, title: st.id }));
				return new Response(JSON.stringify({ items, nextCursor: next }), { status: 200 });
			}
			const id = decodeURIComponent(url.pathname.split('/').pop());
			calls.storyRead.push(id);
			if (readStatus[id]) return new Response('{}', { status: readStatus[id] });
			const st = stories.find((x) => x.id === id);
			const item = { id, status: st.status ?? 'active', ownerUserId: st.ownerUserId ?? null, removedAt: st.removed ? '2026-12-01T00:00:00Z' : null, tags: (st.tags ?? []).map((name) => ({ slug: name.replace(/\W+/g, '-'), name })) };
			return new Response(JSON.stringify({ kind: 'story', item }), { status: 200 });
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

// ---- source links (NEWS-436) ----

test('parses a saved homepage fixture into headline → href', () => {
	const links = parseHomeLinks(HOME);
	assert.equal(links.size, 8);
	assert.equal(
		links.get(titleKey('Criminal charges dismissed against James Comey.')),
		'https://www.nbcnews.com/politics/justice-department/judge-tosses-another-trump-administration-effort-charge-james-comey-rcna614601'
	);
	// Plain links (the About link) are not headlines.
	assert.ok(![...links.values()].some((href) => href.includes('/about/')));
});

test('homepage links: & in an href is decoded, CFP\'s own links and non-http links are left out, the first of a repeated headline wins', () => {
	const html = `<a href="https://x.example/a?b=1&amp;c=2" class="headline-link">One</a>
		<a target="_blank" class="headline-link big" href="https://y.example/b">Two</a>
		<a href="https://citizenfreepress.com/breaking/three/" class="headline-link">Three</a>
		<a href="javascript:alert(1)" class="headline-link">Four</a>
		<a href="https://z.example/first" class="headline-link">Five</a>
		<a href="https://z.example/second" class="headline-link">Five</a>
		<a href='https://q.example/six' class='headline-link'>Six</a>
		<a href=https://u.example/seven class=headline-link>Seven</a>`;
	const links = parseHomeLinks(html);
	assert.equal(links.get(titleKey('One')), 'https://x.example/a?b=1&c=2');
	assert.equal(links.get(titleKey('Two')), 'https://y.example/b');
	assert.equal(links.has(titleKey('Three')), false);
	assert.equal(links.has(titleKey('Four')), false);
	assert.equal(links.get(titleKey('Five')), 'https://z.example/first');
	assert.equal(links.get(titleKey('Six')), 'https://q.example/six');
	assert.equal(links.get(titleKey('Seven')), 'https://u.example/seven');
});

test('title matching ignores entities, extra spaces, tags and case', () => {
	assert.equal(titleKey('Comey still faces charges in &#8217;86 47&#8242; seashell case.'), titleKey('comey  still faces charges in ’86 47′ seashell case.'));
	assert.equal(titleKey('Most Influential. &#124; Top 25.'), titleKey('MOST INFLUENTIAL. | <em>Top</em> 25.'));
});

test('domain label drops www. and adds (CFP)', () => {
	assert.equal(sourceLabel('https://www.nbcnews.com/politics/x'), 'nbcnews.com (CFP)');
	assert.equal(sourceLabel('https://finance.yahoo.com/a'), 'finance.yahoo.com (CFP)');
	assert.equal(sourceLabel('https://x.com/i/broadcasts/1'), 'x.com (CFP)');
});

test('post page: the "Go To Article" link; none, or only CFP links, gives null', () => {
	assert.equal(parsePostLink(POST), 'https://finance.yahoo.com/markets/stocks/articles/warren-buffett-160-billion-fortune-164243120.html');
	assert.equal(parsePostLink('<a href="https://citizenfreepress.com/">Go To Article -- citizenfreepress.com</a>'), null);
	assert.equal(parsePostLink('<html><body>video only</body></html>'), null);
});

test('a run posts each item with its source link and "<domain> (CFP)"; an item missing from the homepage uses its post page', async () => {
	const s = setup();
	const f = fakeFetch();
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.home, 1);
	assert.match(f.calls.homeUa, /informed-news-feeders/);
	// Only the Buffett item is missing from the homepage fixture.
	assert.deepEqual(f.calls.posts, [BUFFETT_POST]);
	const byId = Object.fromEntries(f.calls.ingest[0].items.map((i) => [i.id, i]));
	assert.deepEqual(byId['cfp:825603'], {
		kind: 'cfp_item',
		id: 'cfp:825603',
		roundupAt: '2026-12-14T17:24:01-05:00',
		title: 'Criminal charges dismissed against James Comey.',
		url: 'https://www.nbcnews.com/politics/justice-department/judge-tosses-another-trump-administration-effort-charge-james-comey-rcna614601',
		sourceName: 'nbcnews.com (CFP)'
	});
	assert.equal(byId['cfp:825605'].sourceName, 'lite.cnn.com (CFP)');
	assert.equal(byId['cfp:825595'].url, 'https://www.mediaite.com/media/news/mediaites-most-influential-in-news-media-2026/6/');
	assert.equal(byId['cfp:825601'].url, 'https://finance.yahoo.com/markets/stocks/articles/warren-buffett-160-billion-fortune-164243120.html');
	assert.equal(byId['cfp:825601'].sourceName, 'finance.yahoo.com (CFP)');
	assert.equal(f.calls.telegram.length, 0);
});

test('a failed post page keeps CFP\'s own link and "Citizen Free Press"', async () => {
	const s = setup();
	const f = fakeFetch({ posts: {} });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	const buffett = f.calls.ingest[0].items.find((i) => i.id === 'cfp:825601');
	assert.equal(buffett.url, BUFFETT_POST);
	assert.equal(buffett.sourceName, 'Citizen Free Press');
	assert.equal(f.calls.telegram.length, 0);
});

test('a homepage that fails: one log line, no Telegram line, items still post through the fallbacks', async () => {
	const s = setup();
	// CFP is down: the post pages answer 503 too.
	const down = Object.fromEntries(parseFeed(FEED).map((i) => [i.link, 503]));
	const f = fakeFetch({ homeStatus: 503, posts: down });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest[0].items.length, 6);
	assert.ok(f.calls.ingest[0].items.every((i) => i.sourceName === 'Citizen Free Press'));
	assert.equal(f.calls.telegram.length, 0);
	assert.equal(r.out.filter((l) => /homepage/.test(l)).length, 1);
	// After the first post page fails, the run stops trying the others.
	assert.deepEqual(f.calls.posts, [f.calls.ingest[0].items[0].url]);
});

test('a homepage with no headline links: one log line, no Telegram line, items still post', async () => {
	const s = setup();
	const f = fakeFetch({ home: '<html><body>Just a moment...</body></html>' });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest[0].items.length, 6);
	assert.equal(f.calls.telegram.length, 0);
	assert.equal(r.out.filter((l) => /homepage/.test(l)).length, 1);
	// A missing post page (404) only skips that item: the Buffett post page still gives its link.
	assert.equal(f.calls.posts.length, 6);
	assert.equal(f.calls.ingest[0].items.find((i) => i.id === 'cfp:825601').sourceName, 'finance.yahoo.com (CFP)');
});

test('nothing new: the homepage is not fetched', async () => {
	const s = setup();
	await runCfp(s, fakeFetch());
	const f = fakeFetch();
	await runCfp(s, f);
	assert.equal(f.calls.home, 0);
	assert.equal(f.calls.posts.length, 0);
});

test('dry run shows the source links and posts nothing', async () => {
	const s = setup();
	const f = fakeFetch();
	const r = await runCfp(s, f, ['--dry-run']);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 0);
	assert.match(r.out.join('\n'), /nbcnews\.com \(CFP\)/);
});

test('post pages: a 4xx skips only that item, a later 5xx stops the lookups for the rest', async () => {
	const s = setup();
	const links = parseFeed(FEED).map((i) => i.link);
	// No homepage links, so every item would try its post page: 404, then 503, then the rest are not opened.
	const f = fakeFetch({ home: '<html></html>', posts: { [links[0]]: 404, [links[1]]: 503 } });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.deepEqual(f.calls.posts, [links[0], links[1]]);
	assert.ok(f.calls.ingest[0].items.every((i) => i.sourceName === 'Citizen Free Press'));
	assert.equal(f.calls.telegram.length, 0);
});

test('a post page whose body fails to read is a source failure, never a failed run', async () => {
	const s = setup();
	const base = fakeFetch({ home: '<html></html>' });
	const f = async (url, init) => {
		if (String(url) === BUFFETT_POST) {
			base.calls.posts.push(String(url));
			return { ok: true, status: 200, text: async () => { throw new TypeError('terminated'); } };
		}
		return base(url, init);
	};
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(base.calls.telegram.length, 0);
	assert.equal(base.calls.ingest[0].items.find((i) => i.id === 'cfp:825601').sourceName, 'Citizen Free Press');
});

for (const status of [403, 429]) {
	test(`post pages: a ${status} stops the lookups like a 5xx`, async () => {
		const s = setup();
		const links = parseFeed(FEED).map((i) => i.link);
		const f = fakeFetch({ home: '<html></html>', posts: Object.fromEntries(links.map((l) => [l, status])) });
		const r = await runCfp(s, f);
		assert.equal(r.code, EXIT.OK);
		assert.deepEqual(f.calls.posts, [links[0]]);
		assert.equal(f.calls.telegram.length, 0);
	});
}

test('post pages: a feed link off CFP is never opened', async () => {
	const s = setup();
	const feed = FEED.replace(BUFFETT_POST, 'https://elsewhere.example/buffett');
	const f = fakeFetch({ feed, home: '<html></html>' });
	const seen = [];
	const r = await runCfp(s, async (url, init) => {
		seen.push(String(url));
		return f(url, init);
	});
	assert.equal(r.code, EXIT.OK);
	assert.ok(!seen.includes('https://elsewhere.example/buffett'));
	assert.equal(f.calls.ingest[0].items.find((i) => i.id === 'cfp:825601').url, 'https://elsewhere.example/buffett');
});

test(`post pages: at most ${MAX_POST_PAGES} per run, then one log line and CFP links for the rest`, async () => {
	const many = Array.from({ length: 40 }, (_, i) => {
		const t = new Date(NOW.getTime() - (i + 1) * 60_000).toUTCString().replace('GMT', '+0000');
		return `<item><title>Item ${i}</title><link>https://citizenfreepress.com/breaking/i-${i}/</link><pubDate>${t}</pubDate><guid isPermaLink="false">https://citizenfreepress.com/?p=${900000 + i}</guid></item>`;
	});
	const s = setup();
	const f = fakeFetch({ feed: `<rss><channel>${many.join('')}</channel></rss>`, home: '<html></html>' });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.posts.length, MAX_POST_PAGES);
	assert.equal(f.calls.ingest[0].items.length, 40);
	assert.equal(r.out.filter((l) => /opened 25 CFP post pages/.test(l)).length, 1);
	assert.equal(f.calls.telegram.length, 0);
});

test('homepage links are normalized: a padded or upper-case href still posts as the source', async () => {
	const links = parseHomeLinks(`<a href=" https://x.example/a\n" class="headline-link">Padded</a><a href="HTTPS://Y.example/b" class="headline-link">Upper</a>`);
	assert.equal(links.get(titleKey('Padded')), 'https://x.example/a');
	assert.equal(links.get(titleKey('Upper')), 'https://y.example/b');
	for (const href of links.values()) {
		assert.equal(validateCfp({ kind: 'cfp_item', id: 'cfp:1', roundupAt: '2026-12-14T10:00:00-05:00', title: 'x', url: href }), null);
	}
	assert.equal(parsePostLink('<a href=" HTTPS://z.example/c">Go To Article -- z.example</a>'), 'https://z.example/c');
});

// ---- story link (NEWS-490) ----

const COMEY_URL = 'https://www.nbcnews.com/politics/justice-department/judge-tosses-another-trump-administration-effort-charge-james-comey-rcna614601';
const comey = { title: 'Criminal charges dismissed against James Comey.', url: COMEY_URL };
const story = (id, tags, extra = {}) => ({ id, tags, ...extra });
const linked = (f) => Object.fromEntries(f.calls.ingest.flatMap((b) => b.items).map((i) => [i.id, i.storyId]));

test('a tag\'s words: no leading #, lowercase, runs of non-letters and non-digits become one space', () => {
	assert.equal(tagWords('#strait-of-hormuz'), 'strait of hormuz');
	assert.equal(tagWords('Comey'), 'comey');
	assert.equal(tagWords('##U.S.--Iran  talks!'), 'u s iran talks');
	assert.equal(tagWords('#-- '), '');
});

test('the text to match: the headline plus the words of the URL path, with no host or query', () => {
	assert.equal(matchText({ title: 'Criminal charges DISMISSED, again.', url: 'https://www.nbcnews.com/politics/Judge-Tosses_Case-rcna1?utm=comey&x=2#frag' }), 'criminal charges dismissed again politics judge tosses case rcna1');
	// The host never counts: a tag named like the host does not hit.
	assert.ok(!` ${matchText({ title: 'x', url: 'https://iran.example/a' })} `.includes(' iran '));
	assert.equal(matchText({ title: 'A', url: 'not a url' }), 'a');
});

test('two tags in the headline link', () => {
	assert.equal(matchStory(comey, [story('s:comey', ['#comey', '#charges dismissed'])]), 's:comey');
});

test('one tag in the headline plus one in the URL words link', () => {
	assert.equal(matchStory(comey, [story('s:comey', ['#comey', '#trump administration'])]), 's:comey');
});

test('a single hit links nothing', () => {
	assert.equal(matchStory(comey, [story('s:comey', ['#comey', '#iran', '#hormuz'])]), null);
});

test('a tag inside a longer tag that also hit counts once (only the longest match)', () => {
	const hormuz = { title: 'Ships halted in the Strait of Hormuz', url: 'https://example.com/world/shipping' };
	assert.equal(matchStory(hormuz, [story('s:h', ['#hormuz', '#strait-of-hormuz'])]), null);
	// A nested tag still counts when the longer one does not hit.
	assert.equal(matchStory({ title: 'Hormuz traffic and Iran talks', url: 'https://example.com/x' }, [story('s:h', ['#hormuz', '#strait-of-hormuz', '#iran'])]), 's:h');
	// Two separate phrases still count twice.
	assert.equal(matchStory({ title: 'Strait of Hormuz: Iran warns', url: 'https://example.com/x' }, [story('s:h', ['#hormuz', '#strait-of-hormuz', '#iran'])]), 's:h');
});

test('a tie for the most hits links nothing; the higher count wins', () => {
	const a = story('s:a', ['#comey', '#charges']);
	const b = story('s:b', ['#james', '#dismissed']);
	assert.equal(matchStory(comey, [a, b]), null);
	const c = story('s:c', ['#james', '#dismissed', '#comey']);
	assert.equal(matchStory(comey, [a, b, c]), 's:c');
	assert.equal(matchStory(comey, [c, a, b]), 's:c');
});

test('whole words only: iran does not hit iranian', () => {
	const item = { title: 'Iranian missiles hit Iranians near Tehran.', url: 'https://x.example/iranians-fire' };
	assert.equal(matchStory(item, [story('s:iran', ['#iran', '#tehran'])]), null);
	assert.equal(matchStory({ ...item, title: 'Iran fires on Tehran.' }, [story('s:iran', ['#iran', '#tehran'])]), 's:iran');
});

test('multi-word and #-prefixed tags work; a tag counts once; a repeated tag does not double', () => {
	const item = { title: 'Ships halted in the Strait of Hormuz', url: 'https://x.example/world/oil-prices-surge' };
	assert.equal(matchStory(item, [story('s:h', ['#strait-of-hormuz', 'oil prices'])]), 's:h');
	assert.equal(matchStory(item, [story('s:h', ['#strait-of-hormuz', '#Strait of Hormuz', 'strait of hormuz'])]), null);
	// A tag with no words never hits.
	assert.equal(matchStory(item, [story('s:h', ['#strait-of-hormuz', '#', '--'])]), null);
});

test('a run links an item to the winning story, sends the story read with the feeder token, and leaves the others without storyId', async () => {
	const s = setup();
	const f = fakeFetch({ stories: [story('s:comey', ['#comey', '#charges dismissed']), story('s:other', ['#iran', '#hormuz'])] });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	const byId = linked(f);
	assert.equal(byId['cfp:825603'], 's:comey');
	assert.equal(byId['cfp:825605'], undefined);
	assert.equal(f.calls.ingest[0].items.filter((i) => 'storyId' in i).length, 1);
	assert.ok(f.calls.auth.length > 0 && f.calls.auth.every((a) => a === 'Bearer tok-cfp1'));
	// One list, then one read-back per candidate, once for the run.
	assert.equal(f.calls.storyList.length, 1);
	assert.deepEqual(f.calls.storyRead.sort(), ['s:comey', 's:other']);
	assert.equal(f.calls.telegram.length, 0);
});

test('closed, removed and private stories are never matched or read back as candidates', async () => {
	const s = setup();
	const tags = ['#comey', '#charges dismissed'];
	const f = fakeFetch({
		stories: [
			story('s:closed', tags, { status: 'closed' }),
			story('s:removed', tags, { removed: true }),
			story('s:private', tags, { ownerUserId: 'user:1' }),
			story('s:open', ['#comey', '#charges'])
		]
	});
	await runCfp(s, f);
	assert.equal(linked(f)['cfp:825603'], 's:open');
	// The list says closed/removed, so those are not read back at all.
	assert.ok(!f.calls.storyRead.includes('s:closed') && !f.calls.storyRead.includes('s:removed'));
	// A read-back that disagrees with the list (closed, removed or private by then) is skipped too.
	const f2 = fakeFetch({
		stories: [
			story('s:private', tags, { ownerUserId: 'user:1' }),
			story('s:late', tags, { status: 'closed' }),
			story('s:gone', tags, { removed: true })
		]
	});
	// The list still says open and unremoved; only the read-back knows better.
	const f3 = async (url, init) => {
		const res = await f2(url, init);
		if (new URL(String(url)).pathname === '/api/ingest/story') {
			const body = await res.json();
			return new Response(JSON.stringify({ ...body, items: body.items.map((i) => ({ ...i, status: 'active', removed: false })) }), { status: 200 });
		}
		return res;
	};
	f3.calls = f2.calls;
	await runCfp(setup(), f3);
	// All three were read back, so the skip happened at the read-back, not the list.
	assert.deepEqual([...f2.calls.storyRead].sort(), ['s:gone', 's:late', 's:private']);
	assert.equal(linked(f2)['cfp:825603'], undefined);
});

test('the story list is paged until nextCursor is null', async () => {
	const s = setup();
	const f = fakeFetch({ stories: [story('s:a', ['#x1', '#x2']), story('s:b', ['#x3', '#x4']), story('s:c', ['#comey', '#charges'])], pageSize: 1 });
	await runCfp(s, f);
	assert.equal(f.calls.storyList.length, 3);
	assert.match(f.calls.storyList[0], /limit=200/);
	assert.match(f.calls.storyList[1], /cursor=1/);
	assert.equal(linked(f)['cfp:825603'], 's:c');
});

test('a failed story list posts every item without storyId, writes one log line and no Telegram line', async () => {
	const s = setup();
	const f = fakeFetch({ stories: [story('s:comey', ['#comey', '#charges'])], listStatus: 503 });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest[0].items.length, 6);
	assert.ok(f.calls.ingest[0].items.every((i) => !('storyId' in i)));
	assert.equal(r.out.filter((l) => /story/i.test(l) && /without a story link/.test(l)).length, 1);
	assert.equal(f.calls.telegram.length, 0);
});

test('a failed read-back posts every item without storyId and logs one line', async () => {
	const s = setup();
	const f = fakeFetch({ stories: [story('s:a', ['#comey', '#charges']), story('s:b', ['#comey', '#charges dismissed'])], readStatus: { 's:b': 500 } });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.ok(f.calls.ingest[0].items.every((i) => !('storyId' in i)));
	assert.equal(r.out.filter((l) => /without a story link/.test(l)).length, 1);
	assert.equal(f.calls.telegram.length, 0);
});

test('a 404 on one read-back skips that story and still links the others', async () => {
	const s = setup();
	const f = fakeFetch({ stories: [story('s:a', ['#comey', '#charges']), story('s:gone', ['#iran', '#hormuz'])], readStatus: { 's:gone': 404 } });
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(linked(f)['cfp:825603'], 's:a');
	assert.equal(r.out.filter((l) => /without a story link/.test(l)).length, 0);
	assert.equal(f.calls.telegram.length, 0);
});

test('a network error or an unreadable answer on the story read is a log line, never a failed run', async () => {
	const s = setup();
	const base = fakeFetch();
	const f = async (url, init) => {
		if (String(url).includes('/api/ingest/story')) throw new TypeError('fetch failed');
		return base(url, init);
	};
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(base.calls.ingest[0].items.length, 6);
	assert.equal(r.out.filter((l) => /without a story link/.test(l)).length, 1);
	const g = async (url, init) => (String(url).includes('/api/ingest/story') ? new Response('<html>', { status: 200 }) : base(url, init));
	const r2 = await runCfp(setup(), g);
	assert.equal(r2.code, EXIT.OK);
	assert.equal(r2.out.filter((l) => /without a story link/.test(l)).length, 1);
});

test('a run with nothing new reads no stories', async () => {
	const s = setup();
	await runCfp(s, fakeFetch());
	const f = fakeFetch({ stories: [story('s:comey', ['#comey', '#charges'])] });
	await runCfp(s, f);
	assert.equal(f.calls.storyList.length, 0);
	assert.equal(f.calls.storyRead.length, 0);
});

test('a dry run reads no stories and posts nothing', async () => {
	const s = setup();
	const f = fakeFetch({ stories: [story('s:comey', ['#comey', '#charges'])] });
	const r = await runCfp(s, f, ['--dry-run']);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.storyList.length, 0);
});

test('with no candidate stories, no read-back is made', async () => {
	const s = setup();
	const f = fakeFetch({ stories: [story('s:closed', ['#comey', '#charges'], { status: 'closed' })] });
	await runCfp(s, f);
	assert.equal(f.calls.storyRead.length, 0);
	assert.ok(f.calls.ingest[0].items.every((i) => !('storyId' in i)));
});

test('validateCfp accepts an optional storyId that follows the id rules, and nothing else extra', () => {
	const base = { kind: 'cfp_item', id: 'cfp:1', roundupAt: '2026-12-14T10:00:00-05:00', title: 'x', url: 'https://x.example/a' };
	assert.equal(validateCfp({ ...base, storyId: 'grok:story:iran' }), null);
	assert.match(validateCfp({ ...base, storyId: 'bad id!' }), /storyId/);
	assert.match(validateCfp({ ...base, other: 1 }), /unexpected field other/);
});

test('a story removed between the read and the post: the item posts again without storyId, the run succeeds', async () => {
	const s = setup();
	const f = fakeFetch({
		stories: [story('s:comey', ['#comey', '#charges dismissed'])],
		answer: (item) => (item.storyId ? { status: 422, outcome: 'invalid', error: `storyId ${item.storyId} is removed` } : { status: 201, outcome: 'created' })
	});
	const r = await runCfp(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.telegram.length, 0);
	const posted = f.calls.ingest.flatMap((b) => b.items).filter((i) => i.id === 'cfp:825603');
	assert.deepEqual(posted.map((i) => i.storyId), ['s:comey', undefined]);
	assert.ok(r.state().seen.includes('cfp:825603'));
});

test('a 422 about storyId that does not exist also posts unlinked; a 422 about anything else still fails the run', async () => {
	const s = setup();
	const f = fakeFetch({
		stories: [story('s:comey', ['#comey', '#charges dismissed'])],
		answer: (item) => (item.storyId ? { status: 422, outcome: 'invalid', error: `storyId ${item.storyId} does not exist` } : { status: 201, outcome: 'created' })
	});
	assert.equal((await runCfp(s, f)).code, EXIT.OK);
	const s2 = setup();
	const g = fakeFetch({
		stories: [story('s:comey', ['#comey', '#charges dismissed'])],
		answer: () => ({ status: 422, outcome: 'invalid', error: 'title is required' })
	});
	assert.notEqual((await runCfp(s2, g)).code, EXIT.OK);
});

test('fix: drops storyId only when the item has one and the error is about storyId', () => {
	const item = { id: 'cfp:1', title: 'x', storyId: 's:a' };
	assert.deepEqual(cfpSpec.fix(item, 'storyId s:a is removed'), { id: 'cfp:1', title: 'x' });
	assert.equal(cfpSpec.fix(item, 'title is required'), null);
	assert.equal(cfpSpec.fix({ id: 'cfp:1', title: 'x' }, 'storyId s:a is removed'), null);
});

test('words are NFKC-normalized: a tag in NFD form matches an NFD headline, and the other forms match each other', () => {
	const item = { title: 'Mayor visits Zu\u0308rich after vote', url: 'https://x.example/a' };
	const tags = story('s:z', ['#z\u00fcrich', '#mayor']);
	assert.equal(matchStory(item, [tags]), 's:z');
	assert.equal(matchStory({ ...item, title: 'Mayor visits Z\u00fcrich after vote' }, [story('s:z', ['#zu\u0308rich', '#mayor'])]), 's:z');
});

test('a percent-encoded URL path gives words that match a tag', () => {
	const item = { title: 'Ships halted', url: 'https://x.example/world/iran%E2%80%99s-strait-of-hormuz' };
	assert.ok(` ${matchText(item)} `.includes(' strait of hormuz '));
	assert.equal(matchStory(item, [story('s:h', ['#strait-of-hormuz', '#ships'])]), 's:h');
});
