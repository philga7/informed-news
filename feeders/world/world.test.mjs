import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT, runFeeder } from '../lib/run.mjs';
import { quakeItems, stormItems } from './agencies.mjs';
import { MODEL } from './embed.mjs';
import { ALIKE, KNOWN, openGroups, worldSpec } from './events.mjs';
import { closestEvent, groupByMeaning, groupPosts } from './group.mjs';
import { checkReply, headlineProblem } from './judge.mjs';
import { OUTLETS, toPost } from './outlets.mjs';

const NOW = '2026-12-30T17:00:00Z';
const KEY = 'sk-SECRET-key';
const at = (minutesAgo, now = NOW) => new Date(Date.parse(now) - minutesAgo * 60_000).toISOString();

/** A feed entry as Bluesky's getAuthorFeed gives it (checked Dec 31, 2026). */
const entry = (handle, key, minutesAgo, text, { url = `https://${handle}/${key}`, title = '', now = NOW, ...over } = {}) => ({
	post: {
		uri: `at://did:plc:${handle}/app.bsky.feed.post/${key}`,
		author: { handle, verification: { verifiedStatus: 'valid' } },
		record: { createdAt: at(minutesAgo, now), text },
		...(url ? { embed: { $type: 'app.bsky.embed.external#view', external: { uri: url, title, description: '' } } } : {})
	},
	...over
});
const TRUCE = [
	entry('reuters.com', 'r1', 50, 'Ukraine and Russia exchange 350 prisoners of war each before New Year ceasefire'),
	entry('apnews.com', 'a1', 30, 'Russia, Ukraine swap prisoners of war, 350 from each side, hours before ceasefire'),
	entry('cnn.com', 'c1', 20, 'Hundreds of prisoners freed as Ukraine and Russia hold exchange ahead of ceasefire')
];
const TRUCE_HEADLINE = 'Russia and Ukraine free 350 captured soldiers each hours before a truce';
/** Unrelated posts, so shared words are rare ones, as on a real day. */
const NOISE = Object.keys(OUTLETS).flatMap((handle, i) =>
	Array.from({ length: 4 }, (_, j) => entry(handle, `n${i}-${j}`, 200 + i * 5 + j, `${'abcdefghijklmnopqr'[i].repeat(4 + j)} ${'rqponmlkjihgfedcba'[i].repeat(5 + j)}zz only`))
);
const quake = (id, over = {}) => ({ id, properties: { type: 'earthquake', status: 'reviewed', mag: 7.1, place: 'East of Hokkaido, Japan', time: Date.parse(at(40)), url: `https://earthquake.usgs.gov/earthquakes/eventpage/${id}`, ...over } });
const storm = (over = {}) => ({ id: 'al062027', name: 'Gert', classification: 'TS', lastUpdate: at(60), publicAdvisory: { url: 'https://www.nhc.noaa.gov/text/MIATCPAT1.shtml' }, ...over });

/** What Claude answers: a function of the posts it was sent, by outlet. */
const reply = (events, over = {}) => ({ content: [{ type: 'text', text: JSON.stringify({ events }) }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 200 }, ...over });
const refs = (body, ...handles) => JSON.parse(/The groups of posts:\n```json\n([\s\S]*?)\n```/.exec(body.messages[0].content)[1]).flat().filter((p) => handles.length === 0 || handles.map((h) => OUTLETS[h]).includes(p.outlet)).map((p) => p.ref);
const truce = (body) => reply([{ posts: refs(body), verdict: 'new', headline: TRUCE_HEADLINE }]);

/** Run the feeder. State carries over with `dir`. */
async function run({ feed = [...TRUCE, ...NOISE], claude = truce, embed, quakes = [], storms = [], deleted = [], down = () => false, site = 201, argv = [], env = '', dir = mkdtempSync(join(tmpdir(), 'world-')), now = NOW } = {}) {
	const file = join(dir, 'env');
	writeFileSync(
		file,
		`INGEST_BASE_URL=https://site.example\nWORLD_FEEDER_TOKEN=tok-1234\nANTHROPIC_API_KEY=${KEY}\nRUNNER_MODEL=claude-sonnet-5-5\nRUNNER_DAILY_CAP_USD=5\nWORLD_DAILY_LIMIT_USD=1\nWORLD_WAIT_MINUTES=0\nRUNNER_PRICE_INPUT_PER_MTOK=2\nRUNNER_PRICE_CACHE_READ_PER_MTOK=0.10\nRUNNER_PRICE_OUTPUT_PER_MTOK=10\nRUNNER_PRICE_SEARCH_PER_1K=10\nTELEGRAM_BOT_TOKEN=bot-1234\nTELEGRAM_CHAT_ID=5678\nFEEDERS_STATE_DIR=${dir}\n${env}\n`
	);
	const r = { posted: [], reports: [], telegram: [], asked: [], embedded: [], out: '', dir };
	const print = (s) => (r.out += `${s}\n`);
	const json = (body) => new Response(JSON.stringify(body));
	const fetch = async (url, init) => {
		if (down(url)) return new Response('', { status: 503 });
		const { hostname, pathname, searchParams } = new URL(url);
		if (hostname === 'api.telegram.org') return r.telegram.push(JSON.parse(init.body).text), json({});
		if (pathname === '/api/ingest/feed-report') return r.reports.push(JSON.parse(init.body)), json({});
		if (pathname === '/api/ingest') {
			if (site >= 500) return new Response('', { status: site });
			const { items } = JSON.parse(init.body);
			r.posted.push(...items);
			return json({ results: items.map((i, index) => ({ index, id: i.id, status: site, outcome: 'created' })) });
		}
		if (pathname.endsWith('getAuthorFeed')) return json({ feed: feed.filter((e) => e.post.author.handle === searchParams.get('actor') || e.on === searchParams.get('actor')) });
		if (pathname.endsWith('getPosts')) return json({ posts: searchParams.getAll('uris').filter((u) => !deleted.includes(u.split('/').at(-1))).map((uri) => ({ uri })) });
		if (hostname === 'earthquake.usgs.gov') return json({ features: quakes });
		if (hostname === 'www.nhc.noaa.gov') return json({ activeStorms: storms });
		if (hostname === '172.20.0.2') {
			if (pathname === '/v1/models') return json({ data: [{ id: MODEL }] });
			const { input } = JSON.parse(init.body);
			r.embedded.push(...input);
			const data = input.map((text, index) => ({ index, embedding: embed(text) }));
			return data.every((d) => d.embedding) ? json({ data }) : new Response('', { status: 500 });
		}
		assert.equal(url, 'https://api.anthropic.com/v1/messages');
		const body = JSON.parse(init.body);
		r.asked.push(body);
		const answer = claude(body, r.asked.length);
		return answer instanceof Response ? answer : json(answer);
	};
	r.code = await runFeeder(worldSpec, { argv, processEnv: { FEEDERS_ENV_FILE: file, EMBED_URL: embed ? 'http://172.20.0.2:8080' : '' }, fetch, now: () => new Date(now), sleep: async () => {}, stdout: print, stderr: print });
	assert.ok(!r.out.includes(KEY) && !JSON.stringify([r.reports, r.telegram]).includes(KEY), 'the key is never printed or sent on');
	return r;
}
const ids = (r) => r.posted.map((i) => i.id);

test('an event several outlets report becomes one Breaking item for the admin, with two reports linked', async () => {
	const r = await run();
	assert.equal(r.code, EXIT.OK, r.out);
	assert.deepEqual(r.posted, [
		{
			kind: 'breaking', id: 'world:reuters.com:r1', occurredAt: '2026-12-30T11:10:00-05:00', headline: TRUCE_HEADLINE, label: 'working',
			sourceName: 'Reuters', url: 'https://reuters.com/r1', via: 'Also reported by AP and 1 more', viaUrl: 'https://apnews.com/a1', adminOnly: true
		}
	]);
	assert.deepEqual(r.reports, [{ feed: 'world', outcome: 'worked', rows: 18, atLeast: 12, coversTo: '2026-12-30' }]);
	const [body] = r.asked;
	assert.equal(body.model, 'claude-sonnet-5-5');
	assert.equal(body.tools, undefined, 'Claude reads only the posts');
	assert.equal(refs(body).length, 3, 'only the matched posts are sent');
	assert.match(readFileSync(join(r.dir, 'spend.log'), 'utf8'), /^2026-12-30 0\.004000 world$/m);
});

test('one setting opens the items to every reader, and a wrong value stops the run', async () => {
	assert.equal('adminOnly' in (await run({ env: 'WORLD_AUDIENCE=all' })).posted[0], false);
	const bad = await run({ env: 'WORLD_AUDIENCE=everyone' });
	assert.deepEqual([bad.code, bad.posted.length, bad.asked.length], [EXIT.CONFIG, 0, 0]);
});

test('an event waits for a second outlet, and is posted once', async () => {
	const first = await run({ feed: [TRUCE[0], ...NOISE] });
	assert.deepEqual([first.code, first.asked.length, first.posted.length], [EXIT.OK, 0, 0]);
	const second = await run({ dir: first.dir, now: at(-5), feed: [...TRUCE.slice(0, 2), ...NOISE] });
	assert.deepEqual(ids(second), ['world:reuters.com:r1']);
	assert.equal(second.posted[0].via, 'Also reported by AP');
	const third = await run({ dir: first.dir, now: at(-10) });
	assert.deepEqual([third.code, third.asked.length, third.posted.length], [EXIT.OK, 0, 0], 'a later report of a posted event, alone, asks nothing');
	assert.equal(third.reports[0].outcome, 'worked');
});

test('a later stage two outlets report is asked about, with the posted headlines', async () => {
	const { dir } = await run();
	const later = [
		entry('npr.org', 'x1', 2, 'Ukraine ceasefire with Russia collapses after prisoners exchange as missiles hit Kharkiv', { now: at(-60) }),
		entry('wsj.com', 'x2', 1, 'Russia missiles hit Kharkiv, ending ceasefire with Ukraine hours after prisoners exchange', { now: at(-60) })
	];
	const next = await run({ dir, now: at(-60), feed: [...TRUCE, ...later, ...NOISE], claude: (body) => reply([{ posts: refs(body), verdict: 'new', headline: 'Truce in Ukraine breaks down as Russia strikes Kharkiv' }]) });
	assert.deepEqual(ids(next), ['world:npr.org:x1']);
	assert.equal(refs(next.asked[0]).length, 2, 'the posts of the posted event are not sent again');
	assert.ok(next.asked[0].messages[0].content.includes(TRUCE_HEADLINE));
});

test('a known or minor event is not posted, and one Claude ties to a single outlet is left out', async () => {
	for (const verdict of ['known', 'minor']) assert.deepEqual((await run({ claude: (body) => reply([{ posts: refs(body), verdict, headline: '' }]) })).posted, []);
	const r = await run({ claude: (body) => reply([{ posts: refs(body, 'cnn.com'), verdict: 'new', headline: TRUCE_HEADLINE }]) });
	assert.deepEqual([r.code, r.posted.length, r.asked.length], [EXIT.OK, 0, 1]);
	const again = await run({ dir: r.dir, now: at(-5) });
	assert.equal(again.asked.length, 0, 'the same posts are not asked about twice');
});

test('a refused headline is asked for once more, then dropped', async () => {
	const copy = (body) => reply([{ posts: refs(body), verdict: 'new', headline: 'Ukraine and Russia exchange 350 prisoners of war each before New Year' }]);
	const fixed = await run({ claude: (body, n) => (n === 1 ? copy(body) : truce(body)) });
	assert.deepEqual([fixed.asked.length, fixed.posted.length], [2, 1]);
	assert.match(fixed.asked[1].messages[0].content, /refused: event 1 has a headline that copies a post's wording/);
	const twice = await run({ claude: copy });
	assert.deepEqual([twice.code, twice.asked.length, twice.posted.length], [EXIT.OK, 2, 0]);
	assert.match(twice.out, /refused: event 1/);
});

test('at the daily limit, or the shared cap, news stops and the agencies go on', async () => {
	for (const line of ['2026-12-30 1.000000 world\n', '2026-12-30 5.000000 checks\n']) {
		const dir = mkdtempSync(join(tmpdir(), 'world-'));
		appendFileSync(join(dir, 'spend.log'), line);
		const r = await run({ dir, quakes: [quake('us1')] });
		assert.deepEqual([r.code, r.asked.length, ids(r)], [EXIT.OK, 0, ['world:usgs:us1']], r.out);
		assert.match(r.out, /1 waiting, 0 sent to Claude/);
	}
});

test('a deleted post is not used', async () => {
	const r = await run({ feed: [...TRUCE.slice(0, 2), ...NOISE], deleted: ['a1'] });
	assert.deepEqual([r.code, r.asked.length, r.posted.length], [EXIT.OK, 0, 0]);
	const three = await run({ deleted: ['a1'] });
	assert.equal(three.posted[0].via, 'Also reported by CNN');
});

test('one source failing holds back nothing the others gave, and the run says so', async () => {
	const usgs = await run({ down: (url) => url.includes('earthquake.usgs.gov') });
	assert.deepEqual([usgs.code, usgs.posted.length, usgs.reports[0].outcome], [EXIT.DATA, 1, 'failed']);
	assert.match(usgs.telegram[0], /USGS earthquakes could not be fetched/);
	const again = await run({ dir: usgs.dir, now: at(-5), down: (url) => url.includes('earthquake.usgs.gov') });
	assert.deepEqual([again.posted.length, again.asked.length, again.telegram.length], [0, 0, 0], 'the state was kept, and Telegram hears once');
	const back = await run({ dir: usgs.dir, now: at(-10) });
	assert.equal(back.code, EXIT.OK);
	assert.equal((await run({ dir: usgs.dir, now: at(-15), down: (url) => url.includes('earthquake.usgs.gov') })).telegram.length, 1, 'a new failure is told again');

	const bluesky = await run({ quakes: [quake('us1')], down: (url) => url.includes('bsky.app') });
	assert.deepEqual([bluesky.code, ids(bluesky)], [EXIT.DATA, ['world:usgs:us1']]);
	const oneOutlet = await run({ down: (url) => url.includes('actor=politico.com') });
	assert.deepEqual([oneOutlet.code, oneOutlet.posted.length, oneOutlet.reports[0].rows], [EXIT.OK, 1, 17]);
});

test('Claude failing leaves the posts for the next run', async () => {
	const r = await run({ quakes: [quake('us1')], claude: () => new Response('{}', { status: 400 }) });
	assert.deepEqual([r.code, ids(r)], [EXIT.CLAUDE, ['world:usgs:us1']]);
	const next = await run({ dir: r.dir, now: at(-5) });
	assert.deepEqual([next.code, ids(next)], [EXIT.OK, ['world:reuters.com:r1']]);
});

/** A second event beside the truce, so one reply can hold a good one and a bad one. */
const OUTAGE = [
	entry('bloomberg.com', 'b1', 15, 'Massive blackout leaves Portugal airports and hospitals without electricity'),
	entry('npr.org', 'p1', 10, 'Portugal blackout: hospitals and airports lose electricity, grid operator says')
];
const both = (truceHeadline, outageHeadline) => (body) =>
	reply([
		{ posts: refs(body, 'reuters.com', 'apnews.com', 'cnn.com'), verdict: 'new', headline: truceHeadline },
		{ posts: refs(body, 'bloomberg.com', 'npr.org'), verdict: 'new', headline: outageHeadline }
	]);

test("a second ask that fails, or does worse, never costs the first one's good events", async () => {
	const feed = [...TRUCE, ...OUTAGE, ...NOISE];
	const first = both(TRUCE_HEADLINE, 'Power cut hits 99 Portuguese cities');
	const down = await run({ feed, claude: (body, n) => (n === 1 ? first(body) : new Response('{}', { status: 400 })) });
	assert.deepEqual([down.code, ids(down)], [EXIT.CLAUDE, ['world:reuters.com:r1']]);
	assert.equal((await run({ feed, dir: down.dir, now: at(-5) })).asked.length, 0, 'and is not paid for again');
	const worse = await run({ feed, claude: (body, n) => (n === 1 ? first : both('Truce frees 9999', 'Power fails across Portugal'))(body) });
	assert.deepEqual([worse.code, ids(worse)], [EXIT.OK, ['world:reuters.com:r1', 'world:bloomberg.com:b1']]);
});

test('with a ledger that cannot be written, Claude is not asked and the agencies go on', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'world-'));
	mkdirSync(join(dir, 'spend.log'));
	const r = await run({ dir, quakes: [quake('us1')] });
	assert.deepEqual([r.code, r.asked.length, ids(r)], [EXIT.ERROR, 0, ['world:usgs:us1']]);
});

test('an outlet taken off the list goes with the posts kept from it', async () => {
	const { dir } = await run({ feed: [TRUCE[0], ...NOISE] });
	const file = join(dir, 'world.json');
	writeFileSync(file, readFileSync(file, 'utf8').replaceAll('"outlet": "reuters.com"', '"outlet": "gone.example"'));
	const r = await run({ dir, now: at(-5), feed: [TRUCE[1], ...NOISE] });
	assert.deepEqual([r.code, r.asked.length, r.posted.length], [EXIT.OK, 0, 0]);
});

test('a group too large for one call is asked about once', async () => {
	const many = Array.from({ length: 50 }, (_, i) => entry(Object.keys(OUTLETS)[i % 3], `m${i}`, 5 + i, `Ukraine Russia prisoners exchange ceasefire Belgorod convoy`));
	const noise = Object.keys(OUTLETS).flatMap((h, i) => Array.from({ length: 26 }, (_, j) => entry(h, `q${i}-${j}`, 200 + j, `${'abcdefghijklmnopqr'[i].repeat(4)}${'abcdefghijklmnopqrstuvwxyz'[j].repeat(4)}`)));
	const r = await run({ feed: [...many, ...noise], claude: () => reply([]) });
	assert.deepEqual([r.asked.length, refs(r.asked[0]).length], [1, 40]);
	assert.equal((await run({ dir: r.dir, now: at(-5), feed: [...many, ...noise] })).asked.length, 0);
});

test('an answer already paid for is posted once the site is back', async () => {
	const r = await run({ site: 503 });
	assert.deepEqual([r.code, r.asked.length], [EXIT.UNAVAILABLE, 1]);
	const next = await run({ dir: r.dir, now: at(-5) });
	assert.deepEqual([next.code, next.asked.length, ids(next)], [EXIT.OK, 0, ['world:reuters.com:r1']]);
	assert.deepEqual((await run({ dir: r.dir, now: at(-10) })).posted, []);
});

test('a first run leaves out what is more than two hours old', async () => {
	const old = TRUCE.map((e, i) => entry(e.post.author.handle, `o${i}`, 130 + i, e.post.record.text));
	const r = await run({ feed: [...old, ...NOISE] });
	assert.deepEqual([r.code, r.asked.length], [EXIT.OK, 0]);
	const dry = await run({ feed: [...old, ...NOISE], argv: ['--dry-run'] });
	assert.deepEqual([dry.code, dry.asked.length, dry.posted.length, dry.reports.length], [EXIT.OK, 1, 0, 0], 'a dry run shows half a day');
	assert.match(dry.out, new RegExp(TRUCE_HEADLINE));
});

test('only an outlet’s own, verified posts are read', () => {
	const own = entry('cnn.com', 'k', 1, 'Text\n with\u0000 breaks');
	assert.deepEqual(toPost(own, 'cnn.com'), { uri: own.post.uri, outlet: 'cnn.com', at: at(1), text: 'Text with breaks', title: '', about: '', url: 'https://cnn.com/k' });
	assert.equal(toPost({ ...own, reason: { $type: 'app.bsky.feed.defs#reasonRepost' } }, 'cnn.com'), null);
	assert.equal(toPost(own, 'npr.org'), null);
	assert.equal(toPost({ post: { ...own.post, author: { handle: 'cnn.com' } } }, 'cnn.com'), null);
	const bare = entry('cnn.com', 'k', 1, 'x', { url: null });
	assert.equal(toPost(bare, 'cnn.com').url, 'https://bsky.app/profile/cnn.com/post/k');
	bare.post.record.facets = [{ features: [{ uri: 'javascript:alert(1)' }, { uri: 'https://cnn.it/a' }] }];
	assert.equal(toPost(bare, 'cnn.com').url, 'https://cnn.it/a');
});

test('one outlet repeating itself is not a group', () => {
	const posts = [...TRUCE, ...NOISE].map((e) => toPost(e, e.post.author.handle));
	assert.equal(groupPosts(posts).length, 1);
	assert.equal(groupPosts(posts.map((p) => ({ ...p, outlet: 'cnn.com' }))).length, 0);
});

test('a headline is refused for a copied run of words, a number its posts lack, a link or its length', () => {
	const posts = TRUCE.map((e) => toPost(e, e.post.author.handle));
	assert.equal(headlineProblem(TRUCE_HEADLINE, posts), null);
	assert.match(headlineProblem('Russia, Ukraine swap prisoners of war, 350 from each side', posts), /copies/);
	assert.match(headlineProblem('Hundreds of prisoners freed', posts), /copies/, 'a short copy too');
	assert.match(headlineProblem('Moscow and Kyiv free 700 captives', posts), /number 700/);
	assert.match(headlineProblem('Moscow and Kyiv free thousands of captives', posts), /says "thousands"/);
	assert.match(headlineProblem('Moscow and Kyiv free captives https://x.example', posts), /link/);
	assert.match(headlineProblem('Moscow and Kyiv free captives, see x.example/a', posts), /link/);
	assert.match(headlineProblem('Kyiv '.repeat(40), posts), /characters/);
	assert.match(headlineProblem('', posts), /empty/);
});

test('a post’s wording with small words added is still a copy', () => {
	// Two headlines of the first dry run on real posts, Dec 30, 2026.
	const sudan = [{ text: 'Al Jazeera says its cameraman killed in drone attack on hotel in eastern Sudan' }];
	assert.match(headlineProblem('Al Jazeera says its cameraman was killed in a drone attack on a hotel in Gadarif, eastern Sudan', sudan), /copies/);
	const spies = [{ text: '', title: 'Chinese Intelligence Used WilmerHale Lawyer to Target U.S. Diplomats With Sex' }];
	assert.match(headlineProblem('Justice Department investigates how Chinese intelligence used a WilmerHale lawyer to target US diplomats in Beijing', spies), /copies/);
	assert.match(headlineProblem('Cameraman was killed in a drone attack', sudan), /copies/, 'a short one too');
	assert.equal(headlineProblem('Drone strike on a hotel in Gadarif, Sudan, kills an Al Jazeera cameraman, the network says', sudan), null);
});

test('a reply that names unknown posts, or one post twice, keeps only what holds', () => {
	const posts = new Map(TRUCE.map((e, i) => [`p${i + 1}`, toPost(e, e.post.author.handle)]));
	const event = (named, over = {}) => ({ posts: named, verdict: 'minor', headline: '', ...over });
	const check = (...events) => checkReply(JSON.stringify({ events }), posts);
	assert.deepEqual([check(event(['p1', 'p2'])).events.length, check(event(['p1', 'p2'])).problem], [1, null]);
	assert.match(check(event(['p1', 'p9'])).problem, /not given/);
	const twice = check(event(['p1', 'p2']), event(['p2', 'p3']));
	assert.deepEqual([twice.events.length, /another event/.test(twice.problem)], [1, true]);
	assert.match(checkReply('nope', posts).problem, /not JSON/);
	assert.match(checkReply('{}', posts).problem, /no list/);
});

test('a significant earthquake of the last day posts once, as official', async () => {
	const now = Date.parse(NOW);
	assert.deepEqual(quakeItems({ features: [quake('us1')] }, now, new Set()), [
		{ kind: 'breaking', id: 'world:usgs:us1', occurredAt: '2026-12-30T11:20:00-05:00', headline: 'Magnitude 7.1 earthquake, East of Hokkaido, Japan', label: 'official', sourceName: 'USGS', url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us1' }
	]);
	assert.deepEqual(quakeItems({ features: [quake('old', { time: now - 25 * 3600_000 }), quake('blast', { type: 'quarry blast' }), quake('gone', { status: 'deleted' }), quake('none', { mag: null })] }, now, new Set()), []);
	assert.deepEqual(quakeItems({ features: [quake('ak9', { ids: ',us1,ak9,' })] }, now, new Set(['world:usgs:us1'])), [], 'the same quake under a new main id');
	const r = await run({ feed: NOISE, quakes: [quake('us1')] });
	assert.deepEqual([ids(r), r.posted[0].adminOnly], [['world:usgs:us1'], true]);
	assert.deepEqual((await run({ dir: r.dir, feed: NOISE, quakes: [quake('us1', { mag: 7.2 })], now: at(-5) })).posted, []);
});

test('a storm posts when it is named and when it becomes a hurricane, and not as it weakens', () => {
	const now = Date.parse(NOW);
	const headlines = (s, seen = []) => stormItems({ activeStorms: [s] }, now, new Set(seen)).map((i) => [i.id, i.headline]);
	assert.deepEqual(headlines(storm()), [['world:nhc:al062027:storm', 'Tropical Storm Gert is active in the Atlantic']]);
	assert.deepEqual(headlines(storm({ classification: 'HU' }), ['world:nhc:al062027:storm']), [['world:nhc:al062027:hurricane', 'Hurricane Gert is active in the Atlantic']]);
	assert.deepEqual(headlines(storm(), ['world:nhc:al062027:hurricane']), []);
	assert.deepEqual(headlines(storm({ classification: 'TD' })), []);
	assert.deepEqual(headlines(storm({ lastUpdate: at(25 * 60) })), []);
});

test('an earthquake the outlets had first gets no second row from USGS', async () => {
	const feed = [
		...NOISE,
		entry('reuters.com', 'q1', 30, 'Strong earthquake rattles northern Japan, tsunami advisory issued for Hokkaido'),
		entry('apnews.com', 'q2', 25, 'Tsunami advisory issued after strong earthquake off northern Japan near Hokkaido')
	];
	const claude = (body) => reply([{ posts: refs(body, 'reuters.com', 'apnews.com'), verdict: 'new', headline: 'Japanese officials warn of a tsunami after a quake off Hokkaido' }]);
	const first = await run({ feed, claude });
	assert.deepEqual(ids(first), ['world:reuters.com:q1'], first.out);
	const next = (quakes, minutes) => run({ dir: first.dir, feed, claude, quakes, now: at(-minutes) });
	assert.deepEqual(ids(await next([quake('us1')], 5)), [], 'the same quake');
	assert.deepEqual(ids(await next([quake('ak9', { ids: ',us1,ak9,', time: Date.parse(at(41)) })], 10)), [], 'and under a new main id');
	assert.deepEqual(ids(await next([quake('us1'), quake('us2', { time: Date.parse(at(60)) })], 15)), ['world:usgs:us2'], 'a row stands for one quake');
});

test('USGS’s quake is left out only for a row of the outlets that names its place, soon after it struck', () => {
	const now = Date.parse(NOW);
	const row = (over) => [{ headline: 'A strong earthquake shakes northern Japan', first: at(30), at: at(20), ...over }];
	const left = (rows, ...quakes) => quakeItems({ features: quakes }, now, new Set(), rows).map((i) => i.id.split(':').at(-1));
	assert.deepEqual(left(row(), quake('us1')), []);
	assert.deepEqual(left(row(), quake('early', { time: Date.parse(at(55)) }), quake('late')), ['early'], 'the nearer one is the one reported');
	assert.deepEqual(left(row(), quake('us1', { place: '34 km ESE of Erciş, Turkey' })), ['us1'], 'another country');
	assert.deepEqual(left(row({ headline: 'Türkiye earthquake kills several people in Ercis' }), quake('us1', { place: '34 km ESE of Erciş, Turkey' })), []);
	assert.deepEqual(left(row({ headline: 'Earthquake jolts the Los Angeles area in California' }), quake('us1', { place: '9 km WSW of Hermosa Beach, CA' })), []);
	for (const [headline, place] of [['Chinese', 'southern Sichuan, China'], ['Mexican', '12 km S of Oaxaca, Mexico'], ['Greek', '20 km N of Fry, Greece'], ['Turkish', '34 km ESE of Erciş, Turkey'], ['Philippine', '9 km E of Baculin, Philippines'], ['Filipino', '9 km E of Baculin, Philippines']]) {
		assert.deepEqual(left(row({ headline: `${headline} officials count the damage after a strong quake` }), quake('us1', { place })), [], headline);
	}
	assert.deepEqual(left(row({ headline: 'Japan votes in a snap election' }), quake('us1')), ['us1'], 'no quake in the headline');
	assert.deepEqual(left(row({ first: undefined, headline: 'Magnitude 7.1 earthquake, East of Hokkaido, Japan' }), quake('us2')), ['us2'], 'a row of USGS’s own');
	assert.deepEqual(left(row(), quake('us1', { time: Date.parse(at(29)) })), ['us1'], 'it struck after the report');
	assert.deepEqual(left(row(), quake('us1', { time: Date.parse(at(30 + 121)) })), ['us1'], 'too long before the report');
	assert.deepEqual(left(row({ headline: 'Strong earthquake off the northern coast of Chile' }), quake('us1', { place: 'near the north coast of Papua' })), ['us1'], 'words such as coast name no place');
	assert.deepEqual(left(row({ headline: 'Death toll rises after a quake, with mounting losses' }), quake('us1', { place: 'southern East Pacific Rise' }), quake('us2', { place: '5 km N of Mount Isa' })), ['us1', 'us2'], 'nor do rises and mounting');
});

/** A fake model: a text's vector points at the first of `topics` it names, or at a place of its own. */
const fakeModel = (...topics) => {
	const own = new Map();
	return (text) => {
		const topic = topics.findIndex((re) => re.test(text));
		if (topic < 0 && !own.has(text)) own.set(text, topics.length + own.size);
		const vector = Array(768).fill(0);
		vector[topic < 0 ? own.get(text) : topic] = 1;
		return vector;
	};
};
const QUAKE = [
	entry('reuters.com', 'q1', 50, 'Strong tremor shakes Hokkaido, homes damaged'),
	entry('france24.com', 'q2', 30, 'Un puissant séisme frappe le nord du Japon')
];
const quakeModel = fakeModel(/Hokkaido|séisme|northern Japan/);
const quakeNews = (body) => reply([{ posts: refs(body), verdict: 'new', headline: 'Homes damaged as a quake hits northern Japan' }]);

test('two outlets that word one event differently are one group, and a shared common word is not enough (NEWS-554)', async () => {
	const other = entry('cnn.com', 'q3', 20, 'Strong homes market lifts Hokkaido resorts, survey shows');
	const model = fakeModel(/tremor|séisme/);
	const r = await run({ feed: [...QUAKE, other, ...NOISE], embed: model, claude: quakeNews });
	assert.deepEqual(ids(r), ['world:reuters.com:q1'], r.out);
	assert.deepEqual(refs(r.asked[0]).length, 2, 'the post that only shares words is not sent');
	assert.equal(r.embedded.length, 75, 'each post is embedded once');
	const next = await run({ dir: r.dir, now: at(-5), feed: [...QUAKE, other, ...NOISE], embed: model });
	assert.deepEqual([next.asked.length, next.embedded.length], [0, 1], 'only the new headline is left to embed');
});

test('a group about a posted headline is known without asking Claude (NEWS-554)', async () => {
	const { dir } = await run({ feed: [...QUAKE, ...NOISE], embed: quakeModel, claude: quakeNews });
	const later = [entry('apnews.com', 'q4', 2, 'Hokkaido counts the damage', { now: at(-30) }), entry('cnn.com', 'q5', 1, 'Rescuers reach Hokkaido villages', { now: at(-30) })];
	const next = await run({ dir, now: at(-30), feed: [...QUAKE, ...later, ...NOISE], embed: quakeModel });
	assert.deepEqual([next.code, next.asked.length, next.posted.length], [EXIT.OK, 0, 0], next.out);
	assert.match(next.out, /known \(local\): Rescuers reach Hokkaido villages \(CNN, AP\), as "Homes damaged as a quake hits northern Japan"/);
	assert.match(next.out, /1 group\(s\) formed by meaning, 1 known and 0 minor \(local\), 0 waiting, 0 sent to Claude \(0 posts\), Claude cost \$0\.0000/);
});

test('vectors of another model are made again (NEWS-554)', async () => {
	const { dir } = await run({ feed: [...QUAKE, ...NOISE], embed: quakeModel, claude: quakeNews });
	const file = join(dir, 'world.json');
	const state = JSON.parse(readFileSync(file, 'utf8'));
	writeFileSync(file, JSON.stringify(state).replace(MODEL, 'an-older-model'));
	const next = await run({ dir, now: at(-5), feed: [...QUAKE, ...NOISE], embed: quakeModel });
	assert.equal(next.embedded.length, 73, 'every post still open, and the headline');
});

/** Two more outlets on the quake, each with its own words. */
const more = (minutesBefore, text, ...handles) => handles.map((h, i) => entry(h, `n${i}${h[0]}`, minutesBefore, `${text} ${i}`, { now: at(-60) }));

test('an event Claude called minor or known is not asked about again until twice the outlets have it, or it changes (NEWS-557)', async () => {
	for (const verdict of ['minor', 'known']) {
		const judged = (body) => reply([{ posts: refs(body), verdict, headline: '' }]);
		const { dir } = await run({ feed: [...QUAKE, ...NOISE], embed: quakeModel, claude: judged });
		const pair = more(2, 'Hokkaido shops shut', 'apnews.com', 'cnn.com');
		const repeat = await run({ dir, now: at(-60), feed: [...QUAKE, ...pair, ...NOISE], embed: quakeModel });
		assert.deepEqual([repeat.code, repeat.asked.length, repeat.posted.length], [EXIT.OK, 0, 0], repeat.out);
		assert.match(repeat.out, new RegExp(`${verdict} \\(local\\): Hokkaido shops shut`));
		assert.match(repeat.out, verdict === 'minor' ? /0 known and 1 minor \(local\), 0 waiting, 0 sent/ : /1 known and 0 minor \(local\), 0 waiting, 0 sent/);
		const wide = await run({ dir, now: at(-60), feed: [...QUAKE, ...pair, ...more(1, 'Hokkaido toll mounts', 'npr.org', 'wsj.com'), ...NOISE], embed: quakeModel, claude: quakeNews });
		assert.deepEqual([wide.asked.length, wide.posted.length], [1, 1], 'four outlets, where two had it');
	}
	const { dir } = await run({ feed: [...QUAKE, ...NOISE], embed: quakeModel, claude: (body) => reply([{ posts: refs(body), verdict: 'minor', headline: '' }]) });
	const turn = more(2, 'Hokkaido reactor leaks', 'apnews.com', 'cnn.com');
	const serious = await run({ dir, now: at(-60), feed: [...QUAKE, ...turn, ...NOISE], embed: fakeModel(/no post has this/, /reactor/), claude: quakeNews });
	assert.equal(serious.asked.length, 1, 'a development reads differently');
});

test('an event waits up to 15 minutes, so one call covers several, unless four outlets have it (NEWS-557)', async () => {
	const env = 'WORLD_WAIT_MINUTES=15';
	const first = await run({ env, feed: [...TRUCE, ...NOISE] });
	assert.deepEqual([first.code, first.asked.length], [EXIT.OK, 0]);
	assert.match(first.out, /1 group\(s\) formed by shared words, 0 known and 0 minor \(local\), 1 waiting, 0 sent/);
	const feed = [...TRUCE, ...OUTAGE, ...NOISE];
	assert.equal((await run({ env, feed, dir: first.dir, now: at(-10) })).asked.length, 0);
	// Cron is never exact to the second.
	const due = await run({ env, feed, dir: first.dir, now: at(-14.8), claude: both(TRUCE_HEADLINE, 'Power fails across Portugal') });
	assert.deepEqual([due.asked.length, ids(due)], [1, ['world:reuters.com:r1', 'world:bloomberg.com:b1']], 'the one still waiting goes with it');

	const fourth = entry('npr.org', 'r4', 1, 'Ukraine and Russia exchange 350 prisoners of war each, NPR confirms in Belgorod');
	assert.equal((await run({ env, feed: [...TRUCE, fourth, ...NOISE] })).asked.length, 1, 'four outlets do not wait');
	assert.equal((await run({ env, argv: ['--dry-run'] })).asked.length, 1, 'nor does a dry run');
	const aging = TRUCE.map((e, i) => entry(e.post.author.handle, `g${i}`, 110 + i, e.post.record.text));
	const old = await run({ env, feed: [...aging, ...NOISE] });
	assert.equal((await run({ env, dir: old.dir, now: at(-15), feed: [...aging, ...NOISE] })).asked.length, 1, 'the wait does not make a report too old');
	for (const wrong of ['soon', '61']) assert.equal((await run({ env: `WORLD_WAIT_MINUTES=${wrong}` })).code, EXIT.CONFIG);
});

test('without the local model, posts are matched by words and the run finishes (NEWS-554)', async () => {
	for (const broken of [{ embed: () => null }, { embed: quakeModel, down: (url) => url.includes('172.20.0.2') }, {}]) {
		const r = await run(broken);
		assert.deepEqual([r.code, ids(r)], [EXIT.OK, ['world:reuters.com:r1']], r.out);
		assert.equal(r.out.match(/posts are matched by shared words/g).length, 1);
		assert.match(r.out, /1 group\(s\) formed by shared words, 0 known and 0 minor \(local\), 0 waiting, 1 sent to Claude \(3 posts\), Claude cost \$0\.0040/);
	}
});

test('the first dry run’s posts: fewer go to Claude, and none about an event already posted (NEWS-554)', () => {
	const { now, posts: saved, events } = JSON.parse(readFileSync(new URL('./fixtures/dry-run-2026-12-30.json', import.meta.url), 'utf8'));
	const posts = saved.map(({ words, ...p }) => ({ ...p, text: words, title: '' }));
	const day = 12 * 3600_000;
	const byWords = openGroups(posts, new Date(now), day);
	assert.deepEqual([byWords.length, byWords.flat().length], [21, 67], 'what v0.156.0 sent');
	const groups = openGroups(posts, new Date(now), day, (list) => groupByMeaning(list, ALIKE));
	assert.deepEqual([groups.length, groups.flat().length], [21, 60]);
	const held = events.filter((e) => groups.some((g) => new Set(e.posts.map((i) => posts[i]).filter((p) => g.includes(p)).map((p) => p.outlet)).size > 1));
	assert.equal(held.length, 10, 'all but one of the events are still found');

	// Each event's own posts match its headline, and no other event's.
	for (const event of events) {
		const own = event.posts.map((i) => posts[i]);
		assert.equal(closestEvent(own, events, KNOWN), event, event.headline);
		assert.equal(closestEvent(own, events.filter((e) => e !== event), KNOWN), undefined, event.headline);
	}
	const left = groups.filter((g) => !closestEvent(g, events, KNOWN));
	assert.ok(left.flat().length <= 35, `${left.flat().length} posts left once the events are posted`);
});
