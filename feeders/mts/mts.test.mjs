import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT, runFeeder } from '../lib/run.mjs';
import { labelAndSource, mtsSpec, RETRY_MS } from './events.mjs';

const KEY = 'mts-SECRET-key';
const NOW = '2026-12-30T12:00:00Z';
const report = (publisher, over = {}) => ({ url: `https://${publisher.toLowerCase()}.example/a`, publisher, type: 'news', published_at: '2026-12-30T11:00:00Z', ...over });
/** An event shaped as in their documentation (checked Dec 30, 2026). */
const event = (id, over = {}) => ({
	id, title: `Event ${id}`, summary: 'S', category: 'conflict', subtype: 'airstrike', severity: 4, confidence: 70,
	lat: 1, lng: 2, location_name: 'X', country: 'Y', region: 'Z', report_count: 2, source_types: ['news'], sources: [report('Reuters'), report('AP')],
	is_live: true, created_at: '2026-12-30T11:30:00Z', updated_at: '2026-12-30T11:40:00Z', url: `https://monitor-the-situation.com/event/${id}`, ...over
});

/** Run the feeder. `answers` are MTS's, in turn: a list of events, a Response or an Error. State carries over with `dir`. */
async function run(answers, { argv = [], env = '', dir = mkdtempSync(join(tmpdir(), 'mts-')), now = NOW, noState = false } = {}) {
	const file = join(dir, 'env');
	writeFileSync(file, `INGEST_BASE_URL=https://site.example\nMTS_FEEDER_TOKEN=tok-1234\nMTS_API_KEY=${KEY}\nTELEGRAM_BOT_TOKEN=bot-1234\nTELEGRAM_CHAT_ID=5678\n${noState ? '' : `FEEDERS_STATE_DIR=${dir}\n`}${env}\n`);
	const r = { posted: [], reports: [], telegram: [], sleeps: [], asked: [], out: '', dir };
	const print = (s) => (r.out += `${s}\n`);
	const queue = [...answers];
	const fetch = async (url, init) => {
		if (url.startsWith('https://api.telegram.org/')) return r.telegram.push(JSON.parse(init.body).text), new Response('{}');
		if (url.endsWith('/feed-report')) return r.reports.push(JSON.parse(init.body)), new Response('{}');
		if (url === 'https://site.example/api/ingest') {
			const { items } = JSON.parse(init.body);
			r.posted.push(...items);
			return new Response(JSON.stringify({ results: items.map((i, index) => ({ index, id: i.id, status: 201, outcome: 'created' })) }));
		}
		r.asked.push([url, init.headers.authorization]);
		const next = queue.shift();
		if (next instanceof Error) throw next;
		return next instanceof Response ? next : new Response(JSON.stringify({ count: next.length, events: next }));
	};
	r.code = await runFeeder(mtsSpec, { argv, processEnv: { FEEDERS_ENV_FILE: file }, fetch, now: () => new Date(now), sleep: async (ms) => void r.sleeps.push(ms), stdout: print, stderr: print });
	assert.ok(!r.out.includes(KEY) && !JSON.stringify([r.reports, r.telegram]).includes(KEY), 'the key is never printed or sent on');
	return r;
}
const ids = (r) => r.posted.map((i) => i.id);

test('an event becomes one admin-only Breaking item, linked to its report and credited to them', async () => {
	const r = await run([[event('a1')]]);
	assert.equal(r.code, EXIT.OK);
	assert.deepEqual(r.asked, [['https://monitor-the-situation.com/v1/events', `Bearer ${KEY}`]]);
	assert.deepEqual(r.posted, [
		{
			kind: 'breaking', id: 'mts:a1', occurredAt: '2026-12-30T06:30:00-05:00', headline: 'Event a1', label: 'working', sourceName: 'Reuters', url: 'https://reuters.example/a',
			via: 'Events by Monitor the Situation', viaUrl: 'https://monitor-the-situation.com/event/a1', adminOnly: true
		}
	]);
	assert.deepEqual(r.reports, [{ feed: 'mts', outcome: 'worked', rows: 1, atLeast: 1, coversTo: '2026-12-30' }]);
});

test('only live incidents at severity 3 and confidence 56 or more are posted', async () => {
	const r = await run([[
		event('edge', { severity: 3, confidence: 56 }), event('small', { severity: 2 }), event('weak', { confidence: 55 }),
		event('reaction', { is_live: false }), event('unknown', { is_live: null }), event('noscore', { severity: null, confidence: null })
	]]);
	assert.deepEqual(ids(r), ['mts:edge']);
	assert.equal(r.reports[0].rows, 6);
});

test('the two limits can be set in the env file, and a wrong one stops the run', async () => {
	assert.deepEqual(ids(await run([[event('four'), event('five', { severity: 5, confidence: 95 })]], { env: 'MTS_MIN_SEVERITY=5\nMTS_MIN_CONFIDENCE=90' })), ['mts:five']);
	const bad = await run([[event('a')]], { env: 'MTS_MIN_SEVERITY=high' });
	assert.deepEqual([bad.code, bad.posted.length], [EXIT.CONFIG, 0]);
});

test('the label comes from who reported it: an agency, one publisher, or several', () => {
	const of = (...sources) => labelAndSource({ sources });
	const quake = report('USGS', { type: 'usgs' });
	assert.deepEqual(of(report('Reuters'), quake), { label: 'official', source: quake });
	assert.equal(of(report('Reuters'), report('reuters ')).label, 'single_outlet');
	assert.equal(of(report('Reuters'), report('AP')).label, 'working');
	const tweet = report('someone', { type: 'twitter', published_at: '2026-12-30T01:00:00Z' });
	assert.equal(of(tweet, report('AP')).source.publisher, 'AP', 'a news report is linked before a post');
	const first = report('AP', { published_at: '2026-12-30T02:00:00Z' });
	assert.equal(of(report('Reuters'), first).source, first, 'the earliest report is linked');
	assert.equal(of(report('AP', { url: 'javascript:alert(1)' }), report('')), null);
	assert.equal(labelAndSource({ source_types: ['usgs'], sources: null }), null, 'an agency with no report to link is not official');
});

test('an event posts once, and one that grows past the limits posts then', async () => {
	const first = await run([[event('a'), event('b', { severity: 2 })]]);
	const second = await run([[event('a', { title: 'Reworded' }), event('b')]], { dir: first.dir, now: '2026-12-30T12:05:00Z' });
	assert.deepEqual([ids(first), ids(second)], [['mts:a'], ['mts:b']]);
	const third = await run([[event('a'), event('b')]], { dir: first.dir, now: '2026-12-30T12:10:00Z' });
	assert.deepEqual([third.posted.length, third.reports[0].outcome], [0, 'worked']);
});

test('the first run posts the last hour only, and never goes back for older events', async () => {
	const old = event('old', { created_at: '2026-12-30T10:00:00Z' });
	const first = await run([[old, event('new')]]);
	assert.deepEqual(ids(first), ['mts:new']);
	assert.deepEqual(ids(await run([[old]], { dir: first.dir, now: '2026-12-30T12:05:00Z' })), []);
});

test('an event dated ahead, or with no report to link, waits; a bad one is passed over', async () => {
	const r = await run([[
		event('ahead', { created_at: '2026-12-30T13:00:00Z' }), event('bare', { sources: [] }), event('elsewhere', { url: 'https://evil.example/x' }),
		event('bad id'), event('blank', { title: ' ' }), event('undated', { created_at: null }), event('long', { title: 'x'.repeat(300) })
	]]);
	assert.deepEqual(ids(r), ['mts:long']);
	assert.equal(r.posted[0].headline.length, 200);
	assert.match(r.out, /skipped mts:elsewhere: the credit must link to the event page/);
	const state = JSON.parse(readFileSync(join(r.dir, 'mts.json'), 'utf8'));
	assert.ok(!state.seen.includes('mts:bare') && !state.seen.includes('mts:ahead'));
});

test('a failed request is tried once more, a minute later; a wait past two minutes is left to the next run', async () => {
	const busy = (after) => new Response('{}', { status: 429, headers: { 'retry-after': after } });
	const r = await run([busy('5'), [event('a')]]);
	assert.deepEqual([r.sleeps, ids(r)], [[RETRY_MS], ['mts:a']]);
	assert.deepEqual((await run([busy('90'), [event('a')]])).sleeps, [90_000]);
	const long = await run([busy('600')]);
	assert.deepEqual([long.code, long.asked.length], [EXIT.DATA, 1]);
	const html = await run([new Response('<html>'), new Error('down')]);
	assert.deepEqual([html.code, html.asked.length], [EXIT.DATA, 2]);
});

test('a refused key is not tried again', async () => {
	const r = await run([new Response('{}', { status: 401 })]);
	assert.deepEqual([r.code, r.asked.length, r.reports[0].reason], [EXIT.DATA, 1, 'Monitor the Situation refused the key (HTTP 401)']);
});

test('an empty answer, or one with no list, is a failure and never a calm day', async () => {
	assert.equal((await run([[]])).code, EXIT.DATA);
	assert.equal((await run([new Response('{"error":"x"}')])).code, EXIT.DATA);
});

test('failures in a row send one Telegram line, and the next failure after a good run sends another', async () => {
	const down = () => [new Error('x'), new Error('x')];
	const first = await run(down());
	const { dir } = first;
	const second = await run(down(), { dir });
	const good = await run([[event('a')]], { dir });
	const again = await run(down(), { dir });
	assert.deepEqual([first, second, good, again].map((r) => r.telegram.length), [1, 0, 0, 1]);
	assert.deepEqual([first, second].map((r) => r.reports[0].outcome), ['failed', 'failed']);
	assert.deepEqual(ids(await run([[event('a')]], { dir })), [], 'a failure keeps the list of posted events');
});

test('a missing token sends one Telegram line, not one every five minutes', async () => {
	const { dir } = await run([[event('a')]]);
	const [first, second] = [await run([], { dir, env: 'MTS_FEEDER_TOKEN=' }), await run([], { dir, env: 'MTS_FEEDER_TOKEN=' })];
	assert.deepEqual([first, second].map((r) => [r.code, r.telegram.length]), [[EXIT.CONFIG, 1], [EXIT.CONFIG, 0]]);
});

test('control characters never reach the site', async () => {
	const r = await run([[event('a', { title: 'Strike\u0000 near\nport', sources: [report('AP', { publisher: 'A\u0000P' })] })]]);
	assert.deepEqual([r.posted[0].headline, r.posted[0].sourceName], ['Strike near port', 'A P']);
});

test('a dry run shows the whole day at these limits, and posts and saves nothing', async () => {
	const { dir } = await run([[event('a')]]);
	const before = readFileSync(join(dir, 'mts.json'), 'utf8');
	const r = await run([[event('a'), event('old', { created_at: '2026-12-29T13:00:00Z' }), event('small', { severity: 1 })]], { dir, argv: ['--dry-run'] });
	assert.deepEqual([r.code, r.posted.length, r.reports.length], [EXIT.OK, 0, 0]);
	assert.match(r.out, /3 events, 2 at severity 3\+ and confidence 56\+/);
	assert.match(r.out, /mts:old/);
	assert.equal(readFileSync(join(dir, 'mts.json'), 'utf8'), before);
});

test('no key or no state folder is a setup error', async () => {
	assert.equal((await run([], { env: 'MTS_API_KEY=' })).code, EXIT.CONFIG);
	assert.equal((await run([], { noState: true })).code, EXIT.CONFIG);
});
