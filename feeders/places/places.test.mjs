// Places feeder: earthquakes on a story (NEWS-556). Rules: docs/feeders/places.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SOURCE_URL, panelFor, placesFeeder, readQuakes } from './quakes.mjs';
import { AREAS } from './areas.mjs';
import { EXIT, runFeeder } from '../lib/run.mjs';

const NOW = new Date('2026-12-31T02:30:00Z');
const [IRAN] = AREAS;
const PANEL_ID = `${IRAN.storyId}:p-quakes`;

/** A record as USGS sends it, with the fields the feeder doesn't read left out. */
const quake = (id, mag, place, time, lon, lat, more = {}) => ({
	type: 'Feature',
	id,
	properties: { mag, place, time, updated: time + 1000, url: `https://earthquake.usgs.gov/earthquakes/eventpage/${id}`, status: 'reviewed', ids: `,${id},`, type: 'earthquake', ...more },
	geometry: { type: 'Point', coordinates: [lon, lat, 10] }
});
// Real records from USGS's list of late December 2026.
const KUH_SEFID = quake('us7000u7fl', 4.6, '117 km SSE of Kūh Sefīd, Iran', 1797777423001, 57.2327, 28.2863);
const SHUSH = quake('us7000u7d7', 4.5, '15 km SSE of Shūsh, Iran', 1797738891634, 48.2911, 32.0558);
const ERCIS = quake('us7000u7bn', 5.8, '34 km ESE of Erciş, Turkey', 1797700000000, 43.7259, 38.91);
const GUISA = quake('us7000u7cg', 4.8, '43 km S of Guisa, Cuba', 1797710000000, -76.5, 19.87);
/** The rest of the world, so the list is as long as a whole one. */
const REST = Array.from({ length: 300 }, (_, i) => quake(`us6000r${i}`, 4.7, 'south of the Fiji Islands', 1797000000000 + i, -178.1, -23.5));
const list = (...features) => {
	const all = [SHUSH, ERCIS, KUH_SEFID, GUISA, ...REST, ...features];
	return { type: 'FeatureCollection', metadata: { generated: NOW.getTime() - 60_000, count: all.length }, features: all };
};

const row = (q, more = {}) => ({ ids: [q.id], magnitude: q.properties.mag, place: q.properties.place, at: new Date(q.properties.time).toISOString(), url: q.properties.url, reviewed: true, ...more });
const PANEL = { id: PANEL_ID, kind: 'quakes', title: 'Earthquakes · Iran and the Strait of Hormuz', payload: { minMagnitude: 4.5, days: 30, total: 2, rows: [row(KUH_SEFID), row(SHUSH)] }, sort: 4 };
const FIGURES = { id: 'iran:p-figures', kind: 'figures', title: 'Costs', sort: 4, payload: { rows: [] } };
const STORY = (more = {}) => ({ id: IRAN.storyId, role: 'hub', hubId: null, title: 'Iran', status: 'active', nowSummary: 'Talks stall.', cadence: 'daily', ownerUserId: null, sources: [], tags: [], links: [], panels: [structuredClone(FIGURES)], removedAt: null, ...more });

/** Run the feeder against a site holding `story`. */
async function run({ answer = list(), story = STORY(), argv = [], settings = {}, post, areas = AREAS } = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'places-'));
	const file = join(dir, 'env');
	const env = { INGEST_BASE_URL: 'https://site.example', PLACES_FEEDER_TOKEN: 'tok', TELEGRAM_BOT_TOKEN: 'b', TELEGRAM_CHAT_ID: '-1', FEEDERS_STATE_DIR: join(dir, 'state'), ...settings };
	writeFileSync(file, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n'));
	const posts = [];
	const reports = [];
	const out = [];
	const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
	const fetch = async (url, init = {}) => {
		if (String(url) === SOURCE_URL) return answer instanceof Function ? answer() : json(answer);
		if (String(url).includes('api.telegram.org')) return json({ ok: true });
		if (String(url).endsWith('/api/ingest/feed-report')) {
			reports.push(JSON.parse(init.body));
			return json({ ok: true });
		}
		if (init.method === 'POST') {
			const { items } = JSON.parse(init.body);
			posts.push(...items);
			const answerFor = (item) => (post instanceof Function ? post(item) : post) ?? { status: 200, outcome: 'updated' };
			return json({ results: items.map((item, index) => ({ index, ...answerFor(item) })) });
		}
		const held = story instanceof Function ? story(decodeURIComponent(String(url).split('/').at(-1))) : story;
		return held ? json({ kind: 'story', item: held }) : json({ error: 'not found' }, 404);
	};
	const code = await runFeeder(placesFeeder(areas), { argv, processEnv: { FEEDERS_ENV_FILE: file }, fetch, now: () => NOW, sleep: async () => {}, stdout: (s) => out.push(s), stderr: (s) => out.push(s) });
	return { code, posts, reports, out: out.join('\n') };
}

const READING = { rows: 304, atLeast: 200, coversTo: '2026-12-20' };
const WORKED = { feed: 'places', outcome: 'worked', ...READING, stories: [IRAN.storyId] };

test("posts the area's earthquakes, newest first, as one card of its own", async () => {
	const { code, posts, reports, out } = await run();
	assert.equal(code, EXIT.OK, out);
	assert.equal(posts.length, 1);
	assert.deepEqual(posts[0].panels, [PANEL]);
	assert.equal(posts[0].nowSummary, 'Talks stall.');
	assert.deepEqual(reports, [WORKED]);
});

test('posts nothing when the card already shows the list, and still reports the check', async () => {
	const { code, posts, reports } = await run({ story: STORY({ panels: [FIGURES, structuredClone(PANEL)] }) });
	assert.equal(code, EXIT.OK);
	assert.equal(posts.length, 0);
	assert.deepEqual(reports, [WORKED]);
});

test('a revised size and a withdrawn earthquake reach the card at the next check', async () => {
	const answer = list();
	answer.features = answer.features.filter((f) => f !== SHUSH).map((f) => (f === KUH_SEFID ? quake('us7000u7fl', 4.84, '117 km SSE of Kūh Sefīd, Iran', 1797777423001, 57.2327, 28.2863) : f));
	answer.metadata.count = answer.features.length;
	const { posts } = await run({ answer, story: STORY({ panels: [structuredClone(PANEL)] }) });
	assert.deepEqual(posts[0].panels[0].payload, { minMagnitude: 4.5, days: 30, total: 1, rows: [row(KUH_SEFID, { magnitude: 4.8 })] });
});

test('a month with none in the area is an empty card, not a missing one', async () => {
	const area = { ...IRAN, south: -80, north: -79 };
	const { code, posts } = await run({ areas: [area] });
	assert.equal(code, EXIT.OK);
	assert.deepEqual(posts[0].panels[0].payload, { minMagnitude: 4.5, days: 30, total: 0, rows: [] });
});

test("the row keeps every USGS id, and USGS's own words", () => {
	const at = NOW.getTime() - 1000;
	const odd = quake('us1', 4.9, null, at, 51, 35, { ids: ',us1,ir22,', status: 'automatic', type: 'explosion' });
	const small = quake('us2', 4.49, 'Iran', at, 51, 35);
	const gone = quake('us3', 6, 'Iran', at, 51, 35, { status: 'deleted' });
	const { rows } = panelFor(IRAN, readQuakes(list(odd, small, gone), NOW.getTime())).payload;
	assert.deepEqual(rows[0], { ids: ['us1', 'ir22'], magnitude: 4.9, place: 'Place not named by USGS', at: new Date(at).toISOString(), url: odd.properties.url, reviewed: false, type: 'explosion' });
	assert.equal(rows.length, 3);
});

test('past 100 the card keeps the newest and counts them all', async () => {
	const many = Array.from({ length: 150 }, (_, i) => quake(`us9${i}`, 5, 'x'.repeat(60), 1797780000000 + i, 51, 35));
	const { code, posts } = await run({ answer: list(...many) });
	assert.equal(code, EXIT.OK);
	const { total, rows } = posts[0].panels[0].payload;
	assert.equal(total, 152);
	assert.equal(rows.length, 100);
	assert.deepEqual(rows[0].ids, ['us9149']);
});

test('an odd, cut, stale or blocked answer is a failure, never a quiet month', async () => {
	const short = { metadata: { generated: NOW.getTime(), count: 2 }, features: [KUH_SEFID, SHUSH] };
	const bad = {
		'no list': {},
		'too few': short,
		'a cut list': { ...list(), metadata: { generated: NOW.getTime(), count: 999 } },
		'an old copy': { ...list(), metadata: { ...list().metadata, generated: NOW.getTime() - 61 * 60_000 } },
		'no time made': { ...list(), metadata: { count: 304 } },
		'no magnitude': list(quake('us4', null, 'Iran', 1, 51, 35)),
		'no position': list({ ...KUH_SEFID, geometry: null }),
		'another link': list(quake('us5', 5, 'Iran', 1, 51, 35, { url: 'https://example.com/' })),
		blocked: () => new Response('no', { status: 403 })
	};
	for (const [what, answer] of Object.entries(bad)) {
		const { code, posts, reports } = await run({ answer });
		assert.equal(code, EXIT.DATA, what);
		assert.equal(posts.length, 0, what);
		assert.equal(reports[0].outcome, 'failed', what);
		assert.equal(reports[0].rows, undefined, what);
	}
});

test("a list that did not reach the page is not reported as read, so the card can't say it was checked", async () => {
	const refused = await run({ post: { status: 409, error: 'another agent owns it' } });
	assert.equal(refused.code, EXIT.ERROR);
	assert.deepEqual(Object.keys(refused.reports[0]).sort(), ['feed', 'outcome', 'reason']);
	const missing = await run({ story: null });
	assert.equal(missing.code, EXIT.CONFIG);
	assert.equal(missing.reports[0].rows, undefined);
});

test("a closed story's card is kept up, so an old list can't read as just checked if it reopens", async () => {
	const { code, posts, reports } = await run({ story: STORY({ status: 'closed' }) });
	assert.equal(code, EXIT.OK);
	assert.equal(posts[0].status, 'closed');
	assert.deepEqual(posts[0].panels, [PANEL]);
	assert.deepEqual(reports, [WORKED]);
});

test('a list too large for a panel is refused before it is sent', async () => {
	const { code, posts } = await run({ answer: list(...Array.from({ length: 100 }, (_, i) => quake(`us9${i}`, 5, 'x'.repeat(400), 1797780000000 + i, 51, 35))) });
	assert.equal(code, EXIT.INVALID);
	assert.equal(posts.length, 0);
});

test('a missing token stops the run, and a dry run posts nothing', async () => {
	assert.equal((await run({ settings: { PLACES_FEEDER_TOKEN: '' }, argv: ['--dry-run'] })).code, EXIT.CONFIG);
	const dry = await run({ argv: ['--dry-run'] });
	assert.equal(dry.code, EXIT.OK);
	assert.equal(dry.posts.length + dry.reports.length, 0);
	assert.match(dry.out, /Kūh Sefīd/);
});

// Two made-up stories, one area each (NEWS-562).
const ONE = { ...IRAN, storyId: 'test:story:one' };
const TWO = { ...IRAN, storyId: 'test:story:two' };
const THREE = { ...IRAN, storyId: 'test:story:three' };
const PAIR = [ONE, TWO];
const held = (area, more = {}) => STORY({ id: area.storyId, ...more });
const current = (area) => held(area, { panels: [{ ...structuredClone(PANEL), id: `${area.storyId}:p-quakes` }] });
const REFUSED = { status: 409, error: 'another agent owns it' };
/** The ways one story can drop out: what the site answers for it. */
const LOSSES = {
	missing: { read: () => null, code: EXIT.CONFIG },
	removed: { read: (area) => held(area, { removedAt: '2026-12-30T00:00:00Z' }), code: EXIT.CONFIG },
	refused: { read: held, post: REFUSED, code: EXIT.ERROR }
};
const without = (lost, how, others = held) => ({
	story: (id) => {
		const area = [ONE, TWO, THREE].find((a) => a.storyId === id);
		return area === lost ? how.read(area) : others(area);
	},
	post: (item) => (item.id === lost.storyId ? how.post : undefined)
});

test('one story dropping out does not stop the other card, wherever it comes in the list', async () => {
	for (const [what, how] of Object.entries(LOSSES)) {
		for (const [lost, other] of [[ONE, TWO], [TWO, ONE]]) {
			const { code, posts, reports, out } = await run({ areas: PAIR, ...without(lost, how) });
			const label = `${what} ${lost.storyId}`;
			assert.equal(code, how.code, `${label}: ${out}`);
			assert.ok(posts.some((p) => p.id === other.storyId), label);
			assert.equal(reports.length, 1, label);
			const { reason, ...report } = reports[0];
			assert.deepEqual(report, { feed: 'places', outcome: 'failed', ...READING, stories: [other.storyId] }, label);
			assert.ok(reason.includes(lost.storyId) && !reason.includes(other.storyId), `${label}: ${reason}`);
			assert.equal(out.match(/feeder failed:/g).length, 1, label);
		}
	}
});

test('with two set aside the one failure line names both, and the third card goes on', async () => {
	const { code, reports, out } = await run({
		areas: [ONE, TWO, THREE],
		story: (id) => (id === ONE.storyId ? null : held([TWO, THREE].find((a) => a.storyId === id))),
		post: (item) => (item.id === TWO.storyId ? REFUSED : undefined)
	});
	assert.equal(code, EXIT.CONFIG);
	assert.deepEqual(reports[0].stories, [THREE.storyId]);
	const lines = out.split('\n').filter((line) => line.includes('feeder failed:'));
	assert.equal(lines.length, 1);
	for (const text of [lines[0], reports[0].reason]) assert.ok(text.includes(ONE.storyId) && text.includes(TWO.storyId), text);
});

test('with nothing to post the run still fails, and the card that matches counts as checked', async () => {
	for (const how of [LOSSES.missing, LOSSES.removed]) {
		const { code, posts, reports } = await run({ areas: PAIR, ...without(ONE, how, current) });
		assert.equal(code, EXIT.CONFIG);
		assert.equal(posts.length, 0);
		assert.equal(reports[0].outcome, 'failed');
		assert.deepEqual(reports[0].stories, [TWO.storyId]);
	}
});

test('a card that already matched is listed beside one that was just posted', async () => {
	const { code, posts, reports } = await run({ areas: PAIR, story: (id) => (id === ONE.storyId ? current(ONE) : held(TWO)) });
	assert.equal(code, EXIT.OK);
	assert.equal(posts.length, 1);
	assert.deepEqual([...reports[0].stories].sort(), [ONE.storyId, TWO.storyId].sort());
});

test('when no page holds the list, no reading is reported', async () => {
	const { code, reports } = await run({ areas: PAIR, story: (id) => STORY({ id }), post: REFUSED });
	assert.equal(code, EXIT.ERROR);
	assert.deepEqual(Object.keys(reports[0]).sort(), ['feed', 'outcome', 'reason']);
	assert.ok(reports[0].reason.includes(ONE.storyId) && reports[0].reason.includes(TWO.storyId));
});

test('with no areas at all the reading still counts', async () => {
	const { code, reports } = await run({ areas: [] });
	assert.equal(code, EXIT.OK);
	assert.deepEqual(reports, [{ ...WORKED, stories: [] }]);
});

test('a failed reading, a refused token or a site that is down still stops everything', async () => {
	const usgs = await run({ areas: PAIR, answer: () => new Response('no', { status: 403 }), ...without(ONE, LOSSES.missing) });
	assert.equal(usgs.code, EXIT.DATA);
	assert.equal(usgs.posts.length, 0);
	assert.equal(usgs.reports[0].stories, undefined);
	for (const [post, code] of [[{ status: 500 }, EXIT.UNAVAILABLE], [{ status: 422, error: 'no' }, EXIT.INVALID], [{ status: 403 }, EXIT.ERROR]]) {
		const result = await run({ areas: PAIR, story: (id) => STORY({ id }), post: (item) => (item.id === TWO.storyId ? post : undefined) });
		assert.equal(result.code, code, `${post.status}`);
		assert.deepEqual(Object.keys(result.reports[0]).sort(), ['feed', 'outcome', 'reason']);
	}
});

test('every area is a real box on a story of its own', () => {
	for (const a of AREAS) {
		assert.ok(a.storyId && a.name);
		assert.ok(-90 <= a.south && a.south < a.north && a.north <= 90, a.storyId);
		assert.ok(-180 <= a.west && a.west < a.east && a.east <= 180, a.storyId);
	}
	assert.equal(new Set(AREAS.map((a) => a.storyId)).size, AREAS.length);
});
