import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT, runFeeder } from '../lib/run.mjs';
import { MODEL, pack, unpack } from './embed.mjs';
import { groupByMeaning } from './group.mjs';
import { asText, printList } from './list.mjs';
import { OUTLETS, toPost } from './outlets.mjs';
import { LIMITS, newEvents, storyOf, watchSpec, whyNot } from './watch.mjs';
import { WATCH_WORDS, wordTest } from './words.mjs';

const NOW = '2027-01-02T17:00:00Z'; // noon ET
const at = (minutesAgo, now = NOW) => new Date(Date.parse(now) - minutesAgo * 60_000).toISOString();
const CUBA = 'storydesk:story:cuba';
const FED = 'storydesk:story:fed-interest-rates';

/** A feed entry as Bluesky's getAuthorFeed gives it (checked Dec 31, 2026). */
const entry = (handle, key, minutesAgo, text, { title = '', now = NOW, ...over } = {}) => ({
	post: {
		uri: `at://did:plc:${handle}/app.bsky.feed.post/${key}`,
		author: { handle, verification: { verifiedStatus: 'valid' } },
		record: { createdAt: at(minutesAgo, now), text },
		embed: { $type: 'app.bsky.embed.external#view', external: { uri: `https://${handle}/${key}`, title, description: '' } }
	},
	...over
});
const STRIKE = [entry('reuters.com', 'r1', 50, 'US jets strike a port in Cuba'), entry('apnews.com', 'a1', 20, 'Strike on Cuban port by US jets')];
const NOISE = Object.keys(OUTLETS).map((handle, i) => entry(handle, `n${i}`, 200 + i, `only${i}`));
const story = (id, over = {}) => ({ id, title: `Title of ${id}`, status: 'active', lastCheckedAt: at(300), nextCheckAt: at(-600), removed: false, latestEntry: { id: `${id}:e1`, headline: 'x' }, ...over });

/** A vector in one of three directions, by what the text is about. */
const vectorOf = (text) => {
	const v = Array(768).fill(0);
	v[/cuba|strike/i.test(text) ? 0 : /fed-|rates/i.test(text) ? 1 : 2 + (Number(/only(\d+)/.exec(text)?.[1] ?? 100) % 200)] = 1;
	return v;
};

/** Run the watcher. State carries over with `dir`. */
async function run({ feed = [...STRIKE, ...NOISE], stories = [story(CUBA), story(FED)], deleted = [], down = () => false, embed = vectorOf, argv = [], env = 'WATCH_FEEDER_TOKEN=tok-1234', dir = mkdtempSync(join(tmpdir(), 'watch-')), now = NOW } = {}) {
	const file = join(dir, 'env');
	writeFileSync(file, `INGEST_BASE_URL=https://site.example\nFEEDERS_STATE_DIR=${dir}\nTELEGRAM_BOT_TOKEN=bot-1234\nTELEGRAM_CHAT_ID=5678\n${env}\n`);
	const r = { reports: [], telegram: [], writes: [], reads: [], out: '', dir };
	const json = (body) => new Response(JSON.stringify(body));
	const fetch = async (url, init) => {
		if (down(url)) return new Response('', { status: 503 });
		const { hostname, pathname, searchParams } = new URL(url);
		if (hostname === 'api.telegram.org') return r.telegram.push(JSON.parse(init.body).text), json({});
		if (pathname === '/api/ingest/feed-report') return r.reports.push(JSON.parse(init.body)), json({});
		if (hostname === 'site.example') {
			if (init.method && init.method !== 'GET') r.writes.push(url);
			r.reads.push(decodeURIComponent(pathname));
			if (pathname === '/api/ingest/story') return json({ items: stories, nextCursor: null });
			const id = decodeURIComponent(pathname.split('/')[4]);
			return pathname.endsWith('/entries') ? json({ storyId: id, items: [{ id: `${id}:e1`, headline: `News of ${id}` }] }) : json({ kind: 'story', item: { id, now: `Now ${id}` } });
		}
		if (pathname.endsWith('getAuthorFeed')) return json({ feed: feed.filter((e) => e.post.author.handle === searchParams.get('actor')) });
		if (pathname.endsWith('getPosts')) return json({ posts: searchParams.getAll('uris').filter((u) => !deleted.includes(u.split('/').at(-1))).map((uri) => ({ uri })) });
		assert.equal(hostname, '172.20.0.2', `unexpected address ${url}`);
		if (pathname === '/v1/models') return json({ data: [{ id: MODEL }] });
		return json({ data: JSON.parse(init.body).input.map((text, index) => ({ index, embedding: embed(text.replace(/^.*query: /, '')) })) });
	};
	const print = (s) => (r.out += `${s}\n`);
	r.code = await runFeeder(watchSpec, { argv, processEnv: { FEEDERS_ENV_FILE: file, EMBED_URL: 'http://172.20.0.2:8080' }, fetch, now: () => new Date(now), sleep: async () => {}, stdout: print, stderr: print });
	const list = join(dir, 'watch-list.jsonl');
	r.picks = existsSync(list) ? readFileSync(list, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
	return r;
}

test('an event two outlets report goes on the list, and nothing is written to the site', async () => {
	const r = await run();
	assert.equal(r.code, EXIT.OK, r.out);
	assert.deepEqual(r.picks, [
		{
			at: new Date(NOW).toISOString(), story: CUBA, title: `Title of ${CUBA}`, moved: true, nextCheckAt: at(-600), near: 1, share: 1,
			reports: [
				{ outlet: 'Reuters', at: at(50), headline: 'US jets strike a port in Cuba', url: 'https://reuters.com/r1' },
				{ outlet: 'AP', at: at(20), headline: 'Strike on Cuban port by US jets', url: 'https://apnews.com/a1' }
			]
		}
	]);
	assert.deepEqual(r.writes, []);
	assert.deepEqual(r.reports, [{ feed: 'watch', outcome: 'worked', rows: 18, atLeast: 12, coversTo: '2027-01-02' }]);
	assert.match(r.out, /1 about a story, 1 would move a check up/);
});

test('an event is listed once, and one outlet alone never counts', async () => {
	const first = await run({ feed: [STRIKE[0], ...NOISE] });
	assert.deepEqual(first.picks, []);
	const second = await run({ dir: first.dir, now: at(-5) });
	assert.equal(second.picks.length, 1, 'the second outlet came later');
	const third = await run({ dir: first.dir, now: at(-10), feed: [...STRIKE, ...NOISE, entry('npr.org', 'p1', 1, 'More on the strike in Cuba', { now: at(-10) })] });
	assert.equal(third.picks.length, 1, 'one more report of it is not a new event');
});

test('a later event of the same story is listed, with why its check would stay', async () => {
	const { dir } = await run();
	const now = at(-60);
	const more = [entry('npr.org', 'p2', 3, 'Second strike hits Cuba', { now }), entry('wsj.com', 'w2', 2, 'Cuba struck again, a second strike', { now })];
	const { picks } = await run({ dir, now, feed: [...STRIKE, ...more, ...NOISE] });
	assert.deepEqual(picks.map((p) => [p.moved, p.why]), [[true, undefined], [false, 'it was moved up less than 4 hours ago']]);
});

test('of two events of a story in one run, the one more outlets report gets the check', async () => {
	const wide = ['npr.org', 'wsj.com', 'cnn.com'].map((handle, i) => entry(handle, `q${i}`, 5, 'Blackout: rates of outage across Cuba'));
	const embed = (text) => (/Blackout/.test(text) ? vectorOf('').map((_, i) => (i === 0 ? 0.86 : i === 250 ? 0.51 : 0)) : vectorOf(text));
	const { picks } = await run({ feed: [...STRIKE, ...wide, ...NOISE], embed });
	assert.deepEqual(picks.map((p) => [p.reports.length, p.moved]), [[3, true], [2, false]]);
});

test('deleted posts are not used', async () => {
	assert.deepEqual((await run({ deleted: ['a1'] })).picks, []);
});

test('closed and removed stories are not watched, and one without watch words is named in the log', async () => {
	const r = await run({ stories: [story(CUBA, { status: 'closed' }), story(FED, { removed: true }), story('storydesk:story:new')] });
	assert.deepEqual([r.code, r.picks], [EXIT.OK, []]);
	assert.match(r.out, /no watch words, so not watched: storydesk:story:new/);
});

test('a story is read again only when it changed', async () => {
	const { dir } = await run();
	const same = await run({ dir, now: at(-5) });
	assert.deepEqual(same.reads, ['/api/ingest/story']);
	const changed = await run({ dir, now: at(-10), stories: [story(CUBA), story(FED, { lastCheckedAt: at(1) })] });
	assert.deepEqual(changed.reads, ['/api/ingest/story', `/api/ingest/story/${FED}`, `/api/ingest/story/${FED}/entries`]);
});

test('a dry run lists what half a day would give and keeps nothing', async () => {
	const { dir } = await run();
	const r = await run({ dir, argv: ['--dry-run'], now: at(-180) });
	assert.match(r.out, /would stay \(it was moved up less than 4 hours ago\)/);
	assert.deepEqual([r.picks.length, r.reports.length], [1, 0]);
});

test('Bluesky, the model or the site failing stops the run with its reason, and one Telegram line in a row', async () => {
	const bluesky = await run({ down: (url) => url.includes('getAuthorFeed') && !url.includes('reuters') });
	assert.equal(bluesky.code, EXIT.DATA);
	assert.match(bluesky.reports[0].reason, /gave 1 rows, and at least 12/);
	const model = await run({ down: (url) => url.includes('172.20.0.2') });
	assert.equal(model.code, EXIT.DATA);
	assert.match(model.reports[0].reason, /the local model can't be used/);
	const again = await run({ dir: model.dir, down: (url) => url.includes('172.20.0.2') });
	assert.deepEqual([model.telegram.length, again.telegram.length], [1, 0]);
	assert.equal((await run({ down: (url) => url.endsWith('/api/ingest/story?limit=200') })).code, EXIT.UNAVAILABLE);
	assert.equal((await run({ env: '' })).code, EXIT.CONFIG);
});

test('the limits: 4 hours apart, 2 a story and 6 in all in an ET day, and none within an hour of the next check', () => {
	const now = new Date(NOW);
	const one = { id: 'a', nextCheckAt: at(-600) };
	const moved = (id, hours) => ({ story: id, at: at(hours * 60) });
	assert.equal(whyNot(one, [], now), null);
	assert.equal(whyNot({ ...one, nextCheckAt: null }, [], now), null, 'a story with no set check');
	assert.match(whyNot({ ...one, nextCheckAt: at(5) }, [], now), /already due/);
	assert.match(whyNot({ ...one, nextCheckAt: at(-60) }, [], now), /within an hour/);
	assert.equal(whyNot({ ...one, nextCheckAt: at(-61) }, [], now), null);
	assert.match(whyNot(one, [moved('a', 3.9)], now), /less than 4 hours/);
	assert.equal(whyNot(one, [moved('a', 4)], now), null);
	assert.match(whyNot(one, [moved('a', 5), moved('a', 11)], now), /2 times today/);
	assert.equal(whyNot(one, [moved('a', 5), moved('a', 13)], now), null, '11 PM ET the day before is another day');
	const others = Array.from({ length: LIMITS.day }, (_, i) => moved(`b${i}`, 1 + i));
	assert.match(whyNot(one, others, now), /6 checks were moved up today/);
	assert.equal(whyNot(one, others.slice(1), now), null);
});

test('a story needs both: close in meaning, and a watch word in half the posts', () => {
	const vec = (x, y) => pack([x, y, ...Array(254).fill(0)]);
	const post = (text, x = 1, y = 0) => ({ title: '', text, vec: vec(x, y) });
	const cuba = { id: 'cuba', holds: wordTest(['cuba']), vecs: [unpack(vec(1, 0))] };
	assert.equal(storyOf([post('Cuba'), post('the island')], [cuba]).share, 0.5);
	assert.equal(storyOf([post('Cuba'), post('the island'), post('the port')], [cuba]), null);
	assert.equal(storyOf([post('Cuba', 0, 1), post('Cuba', 0, 1)], [cuba]), null, 'far in meaning');
	const nearer = { ...cuba, id: 'havana', vecs: [unpack(vec(1, 0.3)), unpack(vec(0, 1))] };
	assert.equal(storyOf([post('Cuba', 1, 0.3), post('Cuba', 1, 0.3)], [cuba, nearer]).story.id, 'havana', 'the closest story wins');
});

test('posts group by average closeness, and an old event is left alone', () => {
	const post = (outlet, key, minutesAgo, x, y) => ({ uri: key, outlet, at: at(minutesAgo), vec: pack([x, y, ...Array(254).fill(0)]) });
	const posts = [post('a', '1', 10, 1, 0), post('b', '2', 10, 1, 0.1), post('a', '3', 10, 0, 1), post('a', '4', 10, 0, 1)];
	assert.deepEqual(groupByMeaning(posts, 0.9).map((g) => g.map((p) => p.uri).sort()), [['1', '2']], 'two posts of one outlet are no event');
	const old = [post('a', '5', 121, 1, 0), post('b', '6', 130, 1, 0)];
	assert.deepEqual(newEvents(old, new Date(NOW)), []);
});

test('a watch word matches whole, in any case and accent, and * takes any ending', () => {
	const hit = (words, text) => wordTest(words)(text);
	assert.equal(hit(['diaz-canel'], 'Díaz-Canel speaks'), true);
	assert.equal(hit(['cuba'], 'Cuba’s grid'), true);
	assert.equal(hit(['cair'], 'Cairo talks'), false);
	assert.equal(hit(['hack*'], 'Hackers hit Gemini'), true);
	assert.equal(hit(['hacks'], 'shacks'), false);
	assert.equal(hit(['interest rate*'], 'Interest  rates rise'), true);
	assert.equal(hit(['cuba'], 'See https://example.com/cuba'), false, 'not in a link');
	assert.equal(wordTest([]), null);
	for (const [id, words] of Object.entries(WATCH_WORDS)) assert.ok(words.length && words.every((w) => w.replace('*', '').trim().length > 2), id);
});

test('only an outlet’s own verified posts are read', () => {
	const good = entry('reuters.com', 'k', 5, 'Text');
	assert.equal(toPost(good, 'reuters.com').url, 'https://reuters.com/k');
	assert.equal(toPost({ ...good, reason: {} }, 'reuters.com'), null, 'a repost');
	assert.equal(toPost(good, 'apnews.com'), null, 'another account');
	assert.equal(toPost({ post: { ...good.post, author: { handle: 'reuters.com' } } }, 'reuters.com'), null, 'not verified');
});

test('--list prints the last days by ET day', async () => {
	const { dir } = await run();
	const out = [];
	const how = { processEnv: { FEEDERS_ENV_FILE: join(dir, 'env') }, now: () => new Date(NOW), stdout: (s) => out.push(s), stderr: (s) => out.push(s) };
	assert.equal(await printList({ ...how, argv: ['--list'] }), 0);
	assert.match(out[0], /^2027-01-02 ET: 1 would move, 0 would not\n12:00 MOVE {2}Title of storydesk:story:cuba\n {4}Reuters: US jets/);
	assert.equal(await printList({ ...how, argv: ['--list', 'x'] }), 2);
	assert.equal(asText([]), 'The list is empty.');
});
