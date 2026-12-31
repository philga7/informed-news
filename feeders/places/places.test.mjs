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
			posts.push(...JSON.parse(init.body).items);
			return json({ results: [{ index: 0, ...(post ?? { status: 200, outcome: 'updated' }) }] });
		}
		return story ? json({ kind: 'story', item: story }) : json({ error: 'not found' }, 404);
	};
	const code = await runFeeder(placesFeeder(areas), { argv, processEnv: { FEEDERS_ENV_FILE: file }, fetch, now: () => NOW, sleep: async () => {}, stdout: (s) => out.push(s), stderr: (s) => out.push(s) });
	return { code, posts, reports, out: out.join('\n') };
}

const WORKED = { feed: 'places', outcome: 'worked', rows: 304, atLeast: 200, coversTo: '2026-12-20' };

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

test('every area is a real box on a story of its own', () => {
	for (const a of AREAS) {
		assert.ok(a.storyId && a.name);
		assert.ok(-90 <= a.south && a.south < a.north && a.north <= 90, a.storyId);
		assert.ok(-180 <= a.west && a.west < a.east && a.east <= 180, a.storyId);
	}
	assert.equal(new Set(AREAS.map((a) => a.storyId)).size, AREAS.length);
});
