// EIA official figure feeder (NEWS-34). Rules: docs/feeders/eia.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SOURCE_URL, buildRow, eiaSpec, readStocks } from './figure.mjs';
import { runFeeder, EXIT } from '../lib/run.mjs';

const CSV = readFileSync(new URL('./fixtures/psw00.csv', import.meta.url), 'utf8');
const NOW = new Date('2026-12-28T18:00:00Z');
const ID = 'desk:story:iran';
const PANEL_ID = `${ID}:p-official`;
const ROW = { row: 'US commercial crude oil stocks', value: '423.3M barrels, up 0.8M on the week', source: 'EIA, published Dec 23, 2026', asOf: '2026-12-18', url: 'https://www.eia.gov/petroleum/supply/weekly/', staleAfterDays: 14 };
const FIGURES = { id: 'iran:p-figures', kind: 'figures', title: 'Casualties and costs', sort: 4, payload: { rows: [{ row: 'Ships', value: '14', source: 'Port', asOf: '2026-12-17' }] } };

const STORY = () => ({
	id: ID, role: 'hub', hubId: null, title: 'Iran', status: 'active', nowSummary: 'Talks stall.', nowUpdatedAt: '2026-12-27T12:00:00.000Z', cadence: 'daily',
	lastCheckedAt: '2026-12-28T12:00:00.000Z', nextCheckAt: '2026-12-29T00:00:00.000Z', unchangedNote: 'Same.', earlierSummary: 'Before.', sourcesNote: 'Note.',
	threadUrl: 'https://t.example/1', ownerUserId: null, sources: [], tags: [{ slug: 'talks', name: 'Talks' }], links: [], panels: [structuredClone(FIGURES)], removedAt: null
});

/** Run the feeder against a site holding `story`. `csv` may be a function that answers the EIA read. */
async function run({ csv = CSV, story = STORY(), argv = [], now = NOW, settings = {}, put, readStatus = 200 } = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'eia-'));
	const file = join(dir, 'env');
	const env = { INGEST_BASE_URL: 'https://site.example', EIA_FEEDER_TOKEN: 'tok', EIA_STORY_ID: ID, TELEGRAM_BOT_TOKEN: 'b', TELEGRAM_CHAT_ID: '-1', FEEDERS_STATE_DIR: join(dir, 'state'), ...settings };
	writeFileSync(file, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n'));
	const posts = [];
	const alerts = [];
	const reports = [];
	const out = [];
	const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
	const fetch = async (url, init = {}) => {
		if (String(url) === SOURCE_URL) return typeof csv === 'function' ? csv() : new Response(csv);
		if (String(url).includes('api.telegram.org')) {
			alerts.push(init.body);
			return json({ ok: true });
		}
		if (String(url).endsWith('/api/ingest/feed-report')) {
			reports.push(JSON.parse(init.body));
			return json({ ok: true });
		}
		if (init.method === 'POST') {
			const { items } = JSON.parse(init.body);
			posts.push(...items);
			const answer = put?.(items[0]) ?? { status: 200, outcome: 'updated' };
			if (!put) for (const p of items[0].panels) story.panels = [...story.panels.filter((x) => x.id !== p.id), p];
			return json({ results: [{ index: 0, ...answer }] });
		}
		if (readStatus !== 200) return json({}, readStatus);
		return story ? json({ kind: 'story', item: story }) : json({ error: 'not found' }, 404);
	};
	const code = await runFeeder(eiaSpec, { argv, processEnv: { FEEDERS_ENV_FILE: file }, fetch, now: () => now, sleep: async () => {}, stdout: (s) => out.push(s), stderr: (s) => out.push(s) });
	const state = () => JSON.parse(readFileSync(join(dir, 'state', 'eia.json'), 'utf8'));
	return { code, posts, alerts, reports, out: out.join('\n'), story, state };
}

test("reads the last two weeks of the US total from EIA's own file", () => {
	assert.deepEqual(readStocks(CSV, NOW), { releasedOn: '2026-12-23', week: '2026-12-18', barrels: 423309, change: 828, rows: 60 });
});

test('the row gives the level, the weekly change, the source with its publication date, and the week', () => {
	const at = { releasedOn: '2026-12-23', week: '2026-12-18', barrels: 423309 };
	assert.deepEqual(buildRow({ ...at, change: 828 }), ROW);
	assert.equal(buildRow({ ...at, change: -2074 }).value, '423.3M barrels, down 2.1M on the week');
	assert.equal(buildRow({ ...at, change: 49 }).value, '423.3M barrels, little changed on the week');
	assert.equal(buildRow({ ...at, change: -49 }).value, '423.3M barrels, little changed on the week');
});

test('posts one panel of its own, and sends every field the story has again', async () => {
	const { code, posts, story, state, out } = await run();
	assert.equal(code, EXIT.OK, out);
	const { sources, tags, links, panels, removedAt, hubId, ownerUserId, ...own } = STORY();
	assert.deepEqual(posts, [{ kind: 'story', ...own, panels: [{ id: PANEL_ID, kind: 'figures', title: 'Official figures', payload: { rows: [ROW] }, sort: 4 }] }]);
	assert.deepEqual(story.panels.find((p) => p.id === FIGURES.id), FIGURES);
	assert.deepEqual(state().lastGood, { releasedOn: '2026-12-23', week: '2026-12-18', barrels: 423309, change: 828, rows: 60 });
});

test("a branch keeps its hub, and a private story its owner", async () => {
	const { posts } = await run({ story: { ...STORY(), role: 'branch', hubId: 'hub:1', ownerUserId: 'u1' } });
	assert.equal(posts[0].hubId, 'hub:1');
	assert.equal(posts[0].ownerUserId, 'u1');
});

test('posts nothing when the story already shows this week, or a later one', async () => {
	const panel = (row) => ({ id: PANEL_ID, kind: 'figures', title: 'Official figures', sort: 4, payload: { rows: [row] } });
	const same = await run({ story: { ...STORY(), panels: [panel(ROW)] } });
	assert.equal(same.code, EXIT.OK);
	assert.equal(same.posts.length, 0);
	assert.deepEqual(same.reports, [{ feed: 'eia', outcome: 'worked', rows: 60, atLeast: 52, coversTo: '2026-12-18' }]);
	const later = await run({ story: { ...STORY(), panels: [panel({ ...ROW, asOf: '2026-12-25' })] } });
	assert.equal(later.posts.length, 0);
	// EIA revised the same week: the new number goes up.
	const revised = await run({ story: { ...STORY(), panels: [panel({ ...ROW, value: '420.0M barrels, down 2.5M on the week' })] } });
	assert.equal(revised.posts.length, 1);
	// A row stored before NEWS-532 has no link and no limit: the same week is posted once more to add them.
	const { url, staleAfterDays, ...plain } = ROW;
	const upgraded = await run({ story: { ...STORY(), panels: [panel(plain)] } });
	assert.equal(upgraded.code, EXIT.OK, upgraded.out);
	assert.deepEqual(upgraded.posts[0].panels[0].payload.rows, [ROW]);
});

test('an empty, blocked, cut or changed file is a failure with an alert, never a post', async () => {
	const lines = CSV.trim().split('\n');
	const us = lines.filter((l) => l.includes('WCESTUS1'));
	const last = us.at(-1);
	const bad = {
		empty: '',
		'header only': lines[0],
		'a web page': '<!DOCTYPE html><title>Access Restricted</title>',
		'another header': CSV.replace('Release_Date,Date', 'Date,Release'),
		'too few weeks': [lines[0], ...us.slice(-5)].join('\n'),
		'a missing week': CSV.replace(`${us.at(-2)}\n`, ''),
		'a withheld value': CSV.replace(last, `${last}W`),
		'no value': CSV.replace('423309.0', ''),
		'another unit': CSV.replace('423309.0', '423.309'),
		'a bad date': CSV.replaceAll('2026-12-18', '2026-13-18'),
		blocked: () => new Response('no', { status: 403 })
	};
	for (const [what, csv] of Object.entries(bad)) {
		const { code, posts, alerts } = await run({ csv });
		assert.equal(code, EXIT.DATA, what);
		assert.equal(posts.length, 0, what);
		assert.equal(alerts.length, 1, what);
	}
});

test('a report that stopped updating is a failure; a holiday week is not', async () => {
	const day = (d) => new Date(`${d}T18:00:00Z`);
	assert.equal((await run({ now: day('2027-01-01') })).code, EXIT.OK); // 14 days after the week it covers
	const stuck = await run({ now: day('2027-01-05') });
	assert.equal(stuck.code, EXIT.DATA);
	assert.match(stuck.out, /Dec 18, 2026/);
});

test('a missing setting, story or site stops the run with its own exit code', async () => {
	assert.equal((await run({ settings: { EIA_STORY_ID: '' } })).code, EXIT.CONFIG);
	assert.equal((await run({ settings: { EIA_FEEDER_TOKEN: '' }, argv: ['--dry-run'] })).code, EXIT.CONFIG);
	assert.equal((await run({ story: null })).code, EXIT.CONFIG);
	assert.equal((await run({ story: { ...STORY(), removedAt: '2026-12-01T00:00:00Z' } })).code, EXIT.CONFIG);
	assert.equal((await run({ readStatus: 401 })).code, EXIT.AUTH);
	assert.equal((await run({ readStatus: 503 })).code, EXIT.UNAVAILABLE);
});

test('a closed story is left alone', async () => {
	const { code, posts } = await run({ story: { ...STORY(), status: 'closed' } });
	assert.equal(code, EXIT.OK);
	assert.equal(posts.length, 0);
});

test('a refused post, or one the site does not show afterwards, is a failure', async () => {
	const refused = await run({ put: () => ({ status: 409, outcome: 'conflict', error: 'story id is taken' }) });
	assert.equal(refused.code, EXIT.ERROR);
	assert.match(refused.out, /refused/);
	const lost = await run({ put: () => ({ status: 200, outcome: 'updated' }) });
	assert.equal(lost.code, EXIT.ERROR);
	assert.match(lost.out, /read-back/);
	// A revision has the date already shown, so the date alone would not tell.
	const old = { id: PANEL_ID, kind: 'figures', title: 'Official figures', sort: 4, payload: { rows: [{ ...ROW, value: '420.0M barrels, down 2.5M on the week' }] } };
	const revision = await run({ story: { ...STORY(), panels: [old] }, put: () => ({ status: 200, outcome: 'updated' }) });
	assert.equal(revision.code, EXIT.ERROR);
});

test('a dry run prints the post and sends nothing', async () => {
	const { code, posts, out } = await run({ argv: ['--dry-run'] });
	assert.equal(code, EXIT.OK);
	assert.equal(posts.length, 0);
	assert.match(out, /423\.3M barrels/);
});
