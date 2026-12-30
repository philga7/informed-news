// BLS official figure feeder (NEWS-541). Rules: docs/feeders/bls.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SERIES, blsSpec, buildRow, readInflation, seriesUrl } from './figure.mjs';
import { runFeeder, EXIT } from '../lib/run.mjs';

const NOW = new Date('2026-12-29T18:30:00Z');
const ID = 'desk:story:fed';
const PANEL_ID = `${ID}:p-official`;
const NOTICE = 'BLS.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS.gov.';
const ROW = {
	row: 'US consumer prices (CPI)', value: 'up 3.7% in 12 months, core up 2.9%',
	source: `BLS.gov, retrieved Dec 29, 2026`, asOf: '2026-11-30', url: 'https://www.bls.gov/news.release/cpi.htm', staleAfterDays: 50,
	note: `Core leaves out food and energy. ${NOTICE}`
};

// Index levels from Table 1 of BLS's November 2026 release; the shape is the one in BLS's API guide.
// A real answer holds about 35 months. These fill the months between, with a value nothing reads.
const FILL = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2025-12'];
const point = (year, period, value) => ({ year: String(year), period, periodName: 'x', value, footnotes: [{}] });
const filled = () => FILL.map((m) => point(m.slice(0, 4), `M${m.slice(5)}`, '330.000'));
const ALL = [point(2026, 'M11', '336.040'), point(2026, 'M10', '337.511'), point(2025, 'M13', '321.000'), point(2025, 'M11', '324.122'), point(2025, 'M10', '-'), ...filled()];
const CORE = [point(2026, 'M11', '339.968'), point(2026, 'M10', '339.921'), point(2025, 'M11', '330.425'), point(2025, 'M10', '-'), ...filled()];
const answer = (id, data) => ({ status: 'REQUEST_SUCCEEDED', responseTime: 90, message: [], Results: { series: [{ seriesID: id, data }] } });
const both = (all = ALL, core = CORE) => ({ all: answer(SERIES.all, all), core: answer(SERIES.core, core) });

const STORY = () => ({
	id: ID, role: 'hub', hubId: null, title: 'The Fed', status: 'active', nowSummary: 'Rates held.', nowUpdatedAt: '2026-12-27T12:00:00.000Z', cadence: 'daily',
	sources: [], tags: [], links: [], panels: [], removedAt: null
});
const panel = (row) => ({ id: PANEL_ID, kind: 'figures', title: 'Official figures', sort: 4, payload: { rows: [row] } });

async function run({ bls = both(), story = STORY(), argv = [], now = NOW, settings = {} } = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'bls-'));
	const file = join(dir, 'env');
	const env = { INGEST_BASE_URL: 'https://site.example', BLS_FEEDER_TOKEN: 'tok', BLS_STORY_ID: ID, TELEGRAM_BOT_TOKEN: 'b', TELEGRAM_CHAT_ID: '-1', FEEDERS_STATE_DIR: join(dir, 'state'), ...settings };
	writeFileSync(file, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n'));
	const posts = [];
	const alerts = [];
	const reports = [];
	const out = [];
	let asked = 0;
	const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
	const fetch = async (url, init = {}) => {
		for (const key of ['all', 'core']) {
			if (String(url) === seriesUrl(SERIES[key])) {
				asked += 1;
				return json(bls[key]);
			}
		}
		if (String(url).includes('api.telegram.org')) {
			alerts.push(JSON.stringify(init.body));
			return json({ ok: true });
		}
		if (String(url).endsWith('/api/ingest/feed-report')) {
			reports.push(JSON.parse(init.body));
			return json({ ok: true });
		}
		if (init.method === 'POST') {
			const { items } = JSON.parse(init.body);
			posts.push(...items);
			story.panels = items[0].panels;
			return json({ results: [{ index: 0, status: 200, outcome: 'updated' }] });
		}
		return story ? json({ kind: 'story', item: story }) : json({ error: 'not found' }, 404);
	};
	const code = await runFeeder(blsSpec, { argv, processEnv: { FEEDERS_ENV_FILE: file }, fetch, now: () => now, sleep: async () => {}, stdout: (s) => out.push(s), stderr: (s) => out.push(s) });
	return { code, posts, alerts, reports, asked, out: out.join('\n'), state: () => JSON.parse(readFileSync(join(dir, 'state', 'bls.json'), 'utf8')) };
}

test("the 12-month changes match the ones BLS published for November 2026", () => {
	assert.deepEqual(readInflation(both(), NOW), { month: '2026-11', all: 3.7, core: 2.9, retrievedOn: '2026-12-29', rows: 14 });
});

test('the row says which way prices went, and carries the notice BLS asks for', () => {
	const at = { month: '2026-11', retrievedOn: '2026-12-29' };
	assert.deepEqual(buildRow({ ...at, all: 3.7, core: 2.9 }), ROW);
	assert.equal(buildRow({ ...at, all: -0.2, core: 0 }).value, 'down 0.2% in 12 months, core unchanged');
	assert.equal(buildRow({ ...at, month: '2028-02', all: 3, core: 2.9 }).asOf, '2028-02-29');
	assert.match(buildRow({ ...at, all: 3, core: 2.9 }).value, /^up 3\.0%/);
});

test('posts the row to the story, asking BLS twice', async () => {
	const { code, posts, asked, out, state } = await run();
	assert.equal(code, EXIT.OK, out);
	assert.equal(asked, 2); // BLS allows 25 requests a day without a key
	assert.equal(posts[0].id, ID);
	assert.equal(posts[0].nowSummary, 'Rates held.');
	assert.deepEqual(posts[0].panels, [panel(ROW)]);
	assert.equal(state().lastGood.month, '2026-11');
});

test('a later day with the same numbers posts nothing, though the retrieval date has moved', async () => {
	const same = await run({ story: { ...STORY(), panels: [panel(ROW)] }, now: new Date('2027-01-05T18:30:00Z') });
	assert.equal(same.code, EXIT.OK, same.out);
	assert.equal(same.posts.length, 0);
	assert.deepEqual(same.reports, [{ feed: 'bls', outcome: 'worked', rows: 14, atLeast: 13, coversTo: '2026-11-30' }]);
	const revised = await run({ story: { ...STORY(), panels: [panel({ ...ROW, value: 'up 3.6% in 12 months, core up 2.9%' })] } });
	assert.equal(revised.posts.length, 1);
	const later = await run({ story: { ...STORY(), panels: [panel({ ...ROW, asOf: '2026-12-31' })] } });
	assert.equal(later.posts.length, 0);
	const noNotice = await run({ story: { ...STORY(), panels: [panel({ ...ROW, note: undefined })] } });
	assert.equal(noNotice.posts.length, 1);
});

test('a refused, empty, cut or odd answer is a failure with an alert, never a post', async () => {
	const swap = (list, i, value) => list.map((p, n) => (n === i ? { ...p, value } : p));
	const bad = {
		empty: { all: {}, core: {} },
		'no months': both([], []),
		'another series': { all: answer('CUUR0000SA0E', ALL), core: answer(SERIES.core, CORE) },
		'no value for the month': both(swap(ALL, 0, '-')),
		'no value a year before': both(swap(ALL, 3, '-')),
		'a year before is not there': both(ALL.slice(0, 2)),
		'another base': both(swap(ALL, 0, '100.2')),
		'an impossible change': both(swap(ALL, 3, '260.0')),
		'one series a month behind': both(ALL, CORE.slice(1))
	};
	for (const [what, bls] of Object.entries(bad)) {
		const { code, posts, alerts, out } = await run({ bls });
		assert.equal(code, EXIT.DATA, `${what}: ${out}`);
		assert.equal(posts.length, 0, what);
		assert.equal(alerts.length, 1, what);
	}
});

test("BLS's own reason is in the failure line when it refuses a request", async () => {
	const refused = { status: 'REQUEST_NOT_PROCESSED', message: ['Request could not be serviced, as the daily threshold for total number of requests has been reached.'], Results: {} };
	const { code, out } = await run({ bls: { all: refused, core: refused } });
	assert.equal(code, EXIT.DATA);
	assert.match(out, /daily threshold/);
});

test('the usual gap between releases is fine; an overdue month is a failure', async () => {
	assert.equal((await run({ now: new Date('2027-01-19T18:30:00Z') })).code, EXIT.OK); // 50 days after Nov 30
	const stuck = await run({ now: new Date('2027-01-20T18:30:00Z') });
	assert.equal(stuck.code, EXIT.DATA);
	assert.match(stuck.out, /Nov 2026/);
});

test('a missing setting or story stops the run; a dry run posts nothing', async () => {
	assert.equal((await run({ settings: { BLS_STORY_ID: '' } })).code, EXIT.CONFIG);
	assert.equal((await run({ settings: { BLS_FEEDER_TOKEN: '' }, argv: ['--dry-run'] })).code, EXIT.CONFIG);
	assert.equal((await run({ story: null })).code, EXIT.CONFIG);
	const dry = await run({ argv: ['--dry-run'] });
	assert.equal(dry.code, EXIT.OK);
	assert.equal(dry.posts.length, 0);
	assert.match(dry.out, /up 3\.7%/);
});
