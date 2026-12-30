// Market card feeder (NEWS-415). Rules: docs/feeders/market.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { lastClose, premarket, direction, buildBody, buildQuotes, buildNotes, pickMover, marketSpec, CRYPTO_ETFS, chartUrl } from './card.mjs';
import { runFeeder, EXIT } from '../lib/run.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fx = (n) => JSON.parse(readFileSync(join(here, 'fixtures', `${n}.json`), 'utf8'));
// Mon Dec 14, 2026, 6:45 AM ET
const NOW = new Date('2026-12-14T11:45:00Z');

test('last regular-session close and its change, from a saved daily chart', () => {
	assert.deepEqual(lastClose(fx('gspc'), '2026-12-14'), { value: 7521.71, changePct: 0.45, day: '2026-12-11' });
	assert.deepEqual(lastClose(fx('vix'), '2026-12-14'), { value: 16.42, changePct: -3.13, day: '2026-12-11' });
});

test('a bar for today (the VIX trades pre-open) is left out, and a stale last close is missing', () => {
	const live = fx('vix');
	const q = live.chart.result[0].indicators.quote[0];
	q.close[q.close.length - 1] = 17.9; // today's bar already has a value
	assert.deepEqual(lastClose(live, '2026-12-14'), { value: 16.42, changePct: -3.13, day: '2026-12-11' });
	// Asked on Tuesday, a chart whose last close is Thursday is stale: no price.
	assert.equal(lastClose(fx('gspc'), '2026-12-15'), null);
});

test('a missing price is null, not a guess', () => {
	const bad = fx('gspc');
	bad.chart.result[0].indicators.quote[0].close = [null, null, null, null, null];
	assert.equal(lastClose(bad, '2026-12-14'), null);
	assert.equal(lastClose({ chart: { result: null, error: { code: 'Not Found' } } }, '2026-12-14'), null);
	assert.equal(lastClose({}, '2026-12-14'), null);
});

test('premarket: the last price inside today\'s pre period, against the previous close', () => {
	assert.deepEqual(premarket(fx('ibit')), { price: 52.65, changePct: 1.25 });
	assert.equal(premarket(fx('etha')), null);
});

test('UP, DOWN or FLAT', () => {
	assert.equal(direction(0.45), 'UP 0.45%');
	assert.equal(direction(-0.12), 'DOWN 0.12%');
	assert.equal(direction(0), 'FLAT');
	assert.equal(direction(0.004), 'FLAT');
	// Halves round away from zero, the same both ways.
	assert.equal(direction(0.125), 'UP 0.13%');
	assert.equal(direction(-0.125), 'DOWN 0.13%');
});

const IDX = { sp: { value: 7521.71, changePct: 0.45 }, nasdaq: { value: 25056.33, changePct: 0.62 }, dow: { value: 48242.75, changePct: -0.12 }, vix: { value: 16.42, changePct: -3.13 } };

test('the mover rule: the biggest move of 1% or more, crypto ETFs left out', () => {
	assert.deepEqual(pickMover({ NVDA: { changePct: 2.5 }, AAPL: { changePct: -1.1 }, MSFT: { changePct: 0.2 }, IBIT: { changePct: 4 } }), { ticker: 'NVDA', changePct: 2.5 });
	assert.deepEqual(pickMover({ AAPL: { changePct: -3.2 }, NVDA: { changePct: 2.5 } }), { ticker: 'AAPL', changePct: -3.2 });
	assert.equal(pickMover({ MSFT: { changePct: 0.99 } }), null);
	assert.deepEqual(CRYPTO_ETFS, ['IBIT', 'FBTC', 'ETHA', 'FETH']);
});

test('body wording: indexes, then the mover, else Bitcoin ETFs, else the VIX', () => {
	const mover = buildBody({ ...IDX, mover: { ticker: 'NVDA', changePct: 2.5 }, ibit: { changePct: 1.25 } });
	assert.equal(mover, 'Last session the S&P 500 closed UP 0.45%, the Nasdaq UP 0.62% and the Dow DOWN 0.12%. NVDA is UP 2.50% premarket.');
	assert.ok(mover.length >= 110 && mover.length <= 150, String(mover.length));
	assert.equal(
		buildBody({ ...IDX, mover: null, ibit: { changePct: -1.25 } }),
		'Last session the S&P 500 closed UP 0.45%, the Nasdaq UP 0.62% and the Dow DOWN 0.12%. Bitcoin ETFs are DOWN 1.25% premarket.'
	);
	assert.equal(buildBody({ ...IDX, mover: null, ibit: null }), 'Last session the S&P 500 closed UP 0.45%, the Nasdaq UP 0.62% and the Dow DOWN 0.12%. The VIX is at 16.42.');
});

test('over the limit (150 characters): the Dow clause is dropped', () => {
	const x = { ...IDX, mover: { ticker: 'NVDA', changePct: 2.5 }, ibit: null };
	// The real wording stays well under 150, so the rule is checked with a lower limit.
	assert.equal(buildBody(x, { max: 110 }), 'Last session the S&P 500 closed UP 0.45% and the Nasdaq UP 0.62%. NVDA is UP 2.50% premarket.');
	assert.equal(buildBody(x).includes('Dow'), true);
	// With no Dow at all, the clause is left out too.
	assert.equal(buildBody({ ...IDX, dow: null, mover: null, ibit: null }), 'Last session the S&P 500 closed UP 0.45% and the Nasdaq UP 0.62%. The VIX is at 16.42.');
});

test('quote labels are exactly S&P, Nasdaq, VIX, as numbers', () => {
	const q = buildQuotes(IDX);
	assert.deepEqual(q, [
		{ label: 'S&P', value: 7521.71, changePct: 0.45 },
		{ label: 'Nasdaq', value: 25056.33, changePct: 0.62 },
		{ label: 'VIX', value: 16.42, changePct: -3.13 }
	]);
	assert.ok(q.every((x) => typeof x.value === 'number' && typeof x.changePct === 'number'));
});

test('no holdings note under the default; a market-wide crypto ETF note is fine', () => {
	const notes = buildNotes({ crypto: { IBIT: { changePct: 1.25 }, ETHA: null, FBTC: { changePct: 1.1 } } });
	assert.deepEqual(notes, ['Crypto ETFs premarket: IBIT UP 1.25%, FBTC UP 1.10%.']);
	assert.ok(notes.every((n) => !/Needs attention|Notable holding/.test(n)));
	assert.deepEqual(buildNotes({ crypto: { IBIT: null } }), []);
});

test('the quote source is Yahoo\'s public chart endpoint, as yfinance uses', () => {
	assert.equal(chartUrl('^GSPC', 'daily'), 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=5d&interval=1d&includePrePost=false');
	assert.equal(chartUrl('IBIT', 'pre'), 'https://query1.finance.yahoo.com/v8/finance/chart/IBIT?range=1d&interval=1m&includePrePost=true');
});

// ---------- the whole feeder ----------

const SYMBOL_FIXTURE = { '^GSPC': 'gspc', '^IXIC': 'ixic', '^DJI': 'dji', '^VIX': 'vix', IBIT: 'ibit', ETHA: 'etha', NVDA: 'nvda', AAPL: 'aapl', MSFT: 'msft' };

function setup(movers = ['NVDA', 'AAPL', 'MSFT']) {
	const dir = mkdtempSync(join(tmpdir(), 'market-'));
	const file = join(dir, 'env');
	const moversFile = join(dir, 'movers.json');
	writeFileSync(moversFile, JSON.stringify({ tickers: movers }));
	writeFileSync(file, `INGEST_BASE_URL=https://site.example\nMARKET_FEEDER_TOKEN=tok-market\nTELEGRAM_BOT_TOKEN=1:abcd\nTELEGRAM_CHAT_ID=-1009\nFEEDERS_STATE_DIR=${dir}/state\nMARKET_MOVERS_FILE=${moversFile}\n`);
	return { file };
}

function fakeFetch({ missing = [] } = {}) {
	const calls = { yahoo: [], ingest: [], telegram: [], reports: [] };
	const fn = async (url, init = {}) => {
		const u = new URL(String(url));
		const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
		if (u.hostname === 'query1.finance.yahoo.com') {
			const sym = decodeURIComponent(u.pathname.split('/').pop());
			calls.yahoo.push(sym);
			if (missing.includes(sym)) return json({ chart: { result: null, error: { code: 'Not Found' } } }, 404);
			const name = SYMBOL_FIXTURE[sym];
			return name ? json(fx(name)) : json({ chart: { result: null, error: { code: 'Not Found' } } }, 404);
		}
		if (u.pathname === '/api/ingest/feed-report') {
			calls.reports.push(JSON.parse(init.body));
			return json({ ok: true });
		}
		if (u.hostname === 'site.example') {
			const body = JSON.parse(init.body);
			calls.ingest.push(body);
			return json({ results: body.items.map((_, index) => ({ index, status: 201, outcome: 'created' })) });
		}
		if (u.hostname === 'api.telegram.org') {
			calls.telegram.push(JSON.parse(init.body));
			return json({ ok: true });
		}
		throw new Error(`unexpected ${u}`);
	};
	fn.calls = calls;
	return fn;
}

async function run(s, fetch, { now = NOW, argv = [] } = {}) {
	const out = [];
	const code = await runFeeder(marketSpec, {
		argv,
		processEnv: { FEEDERS_ENV_FILE: s.file },
		fetch,
		now: () => now,
		sleep: async () => {},
		stdout: (x) => out.push(x),
		stderr: (x) => out.push(x)
	});
	return { code, out };
}

test('trading-day check: weekend, holiday and normal weekday', async () => {
	for (const day of ['2026-12-12T11:45:00Z', '2026-12-25T11:45:00Z']) {
		const f = fakeFetch();
		const r = await run(setup(), f, { now: new Date(day) });
		assert.equal(r.code, EXIT.OK);
		assert.equal(f.calls.yahoo.length, 0);
		assert.equal(f.calls.ingest.length, 0);
		assert.match(r.out.join('\n'), /not an NYSE trading day/);
		assert.deepEqual(f.calls.reports, [{ feed: 'market', outcome: 'skipped' }]);
	}
	const f = fakeFetch();
	const r = await run(setup(), f);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 1);
});

test('a normal run posts market:<today> with the INGEST shape', async () => {
	const f = fakeFetch();
	await run(setup(), f);
	const [item] = f.calls.ingest[0].items;
	assert.equal(item.kind, 'morning');
	assert.equal(item.id, 'market:2026-12-14');
	assert.equal(item.card, 'market');
	assert.equal(item.postedAt, '2026-12-14T06:45:00-05:00');
	assert.equal(item.body, 'Last session the S&P 500 closed UP 0.45%, the Nasdaq UP 0.62% and the Dow DOWN 0.12%. NVDA is UP 2.50% premarket.');
	assert.deepEqual(item.data.quotes.map((q) => q.label), ['S&P', 'Nasdaq', 'VIX']);
	assert.deepEqual(item.data.notes, ['Crypto ETFs premarket: IBIT UP 1.25%.']);
	assert.deepEqual(f.calls.reports, [{ feed: 'market', outcome: 'worked', rows: 4, atLeast: 3, coversTo: '2026-12-11' }]);
});

test('with no mover list, the body falls back to Bitcoin ETFs', async () => {
	const f = fakeFetch();
	await run(setup([]), f);
	assert.match(f.calls.ingest[0].items[0].body, /Bitcoin ETFs are UP 1\.25% premarket\.$/);
});

test('a missing S&P, Nasdaq or VIX price: no post, one Telegram line', async () => {
	for (const sym of ['^GSPC', '^IXIC', '^VIX']) {
		const f = fakeFetch({ missing: [sym] });
		const r = await run(setup(), f);
		assert.equal(r.code, EXIT.DATA, sym);
		assert.equal(f.calls.ingest.length, 0);
		assert.equal(f.calls.telegram.length, 1);
	}
});

test('a missing Dow drops its clause and still posts', async () => {
	const f = fakeFetch({ missing: ['^DJI'] });
	const r = await run(setup(), f);
	assert.equal(r.code, EXIT.OK);
	assert.doesNotMatch(f.calls.ingest[0].items[0].body, /Dow/);
});

test('outside 6:40 to 7:15 AM ET it does nothing (two cron lines cover EST and EDT)', async () => {
	const f = fakeFetch();
	const r = await run(setup(), f, { now: new Date('2026-12-14T10:45:00Z') }); // 5:45 AM EST
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.yahoo.length, 0);
	const f2 = fakeFetch();
	await run(setup(), f2, { now: new Date('2026-12-14T10:45:00Z'), argv: ['--dry-run', '--any-time'] });
	assert.ok(f2.calls.yahoo.length > 0);
});

test('dry run never posts', async () => {
	const f = fakeFetch();
	const r = await run(setup(), f, { argv: ['--dry-run'] });
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 0);
	assert.match(r.out.join('\n'), /"id": "market:2026-12-14"/);
});

test('failure sends one Telegram line', async () => {
	const f = fakeFetch({ missing: ['^GSPC'] });
	await run(setup(), f);
	assert.equal(f.calls.telegram.length, 1);
	assert.match(f.calls.telegram[0].text, /S&P 500/);
});

test('EDT: the 10:45 UTC run acts and the 11:45 UTC run does nothing', async () => {
	// Mon Jun 15, 2026 (a trading day): 10:45 UTC is 6:45 AM EDT, 11:45 UTC is 7:45 AM EDT.
	const f = fakeFetch();
	await run(setup(), f, { now: new Date('2026-06-15T11:45:00Z') });
	assert.equal(f.calls.yahoo.length, 0);
	const f2 = fakeFetch();
	await run(setup(), f2, { now: new Date('2026-06-15T10:45:00Z') });
	assert.ok(f2.calls.yahoo.length > 0); // it acts (the Dec fixtures read as stale, so it fails without posting)
	assert.equal(f2.calls.ingest.length, 0);
});

test('outside the window it stops before the calendar: a year missing from the list costs no line', async () => {
	const f = fakeFetch();
	const r = await run(setup(), f, { now: new Date('2031-03-04T10:45:00Z') }); // 5:45 AM EST
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.telegram.length, 0);
});

test('an unreadable mover list is logged and treated as empty: the card still posts', async () => {
	const s = setup();
	writeFileSync(s.file, readFileSync(s.file, 'utf8').replace(/MARKET_MOVERS_FILE=.*/, 'MARKET_MOVERS_FILE=/nonexistent/movers.json'));
	const f = fakeFetch();
	const r = await run(s, f);
	assert.equal(r.code, EXIT.OK);
	assert.match(r.out.join('\n'), /mover list could not be read/);
	assert.match(f.calls.ingest[0].items[0].body, /Bitcoin ETFs are UP 1\.25% premarket\.$/);
});

test('query1 failing: the quotes come from query2', async () => {
	const f = fakeFetch();
	const both = async (url, init) => (String(url).includes('query1.') && String(url).includes('5d') ? new Response('{}', { status: 429 }) : f(String(url).replace('query2.', 'query1.'), init));
	both.calls = f.calls;
	const r = await run(setup(), both);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 1);
});
