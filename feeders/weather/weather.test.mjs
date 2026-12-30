// Weather card feeder (NEWS-414). Rules: docs/feeders/weather.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildGrid, pickAlert, alertText, roundHalfUp, cardId, weatherSpec, validateWeather, LOCATIONS } from './card.mjs';
import { runFeeder, EXIT } from '../lib/run.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8'));

test('four locations in the fixed order, Greensboro GA in Greene County', () => {
	assert.deepEqual(LOCATIONS.map((l) => l.name), ['Jefferson', 'Dahlonega', 'Statesboro', 'Greensboro']);
	const g = LOCATIONS[3];
	assert.deepEqual([g.lat, g.lon], [33.5757, -83.1824]);
	assert.deepEqual(LOCATIONS.map((l) => l.zones), [
		['GAC157', 'GAZ025'],
		['GAC187', 'GAZ015'],
		['GAC031', 'GAZ100'],
		['GAC133', 'GAZ050']
	]);
});

test('whole degrees, halves rounded up', () => {
	assert.equal(roundHalfUp(57.5), 58);
	assert.equal(roundHalfUp(57.49), 57);
	assert.equal(roundHalfUp(-2.5), -2);
	assert.equal(roundHalfUp(0.5), 1);
});

test('builds the grid for four locations and four days from a saved Open-Meteo fixture', () => {
	const grid = buildGrid(fixture('open-meteo.json'), '2026-12-14');
	assert.deepEqual(grid.days, ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']);
	assert.equal(grid.locations.length, 4);
	const j = grid.locations[0];
	assert.equal(j.name, 'Jefferson');
	assert.deepEqual(j.days, [
		{ high: 58, low: 51 },
		{ high: 51, low: 40 },
		{ high: 50, low: 39 },
		{ high: 53, low: 27 }
	]);
	assert.deepEqual(j.now, { temp: 53, conditions: 'clear', rainChancePct: 16 });
	assert.equal(grid.locations[2].now.conditions, 'light rain');
});

test('now is left out when the current reading is not from the card date, or a part is missing', () => {
	const om = fixture('open-meteo.json');
	om[0].current.time = '2026-12-13T23:45';
	om[1].daily.precipitation_probability_mean[0] = null;
	om[2].current.weather_code = null;
	const grid = buildGrid(om, '2026-12-14');
	assert.equal('now' in grid.locations[0], false);
	assert.equal('now' in grid.locations[1], false);
	assert.equal('now' in grid.locations[2], false);
	assert.ok(grid.locations[3].now);
});

test('missing ECMWF highs or lows is a data error', () => {
	const om = fixture('open-meteo.json');
	om[1].daily.temperature_2m_min[3] = null;
	assert.throws(() => buildGrid(om, '2026-12-14'), /ECMWF/);
	const short = fixture('open-meteo.json');
	short[0].daily.time = short[0].daily.time.slice(0, 3);
	assert.throws(() => buildGrid(short, '2026-12-14'), /ECMWF/);
	const stale = fixture('open-meteo.json');
	stale[0].daily.time[0] = '2026-12-13';
	assert.throws(() => buildGrid(stale, '2026-12-14'), /ECMWF/);
	assert.throws(() => buildGrid(fixture('open-meteo.json').slice(0, 3), '2026-12-14'), /ECMWF/);
});

test('most severe NWS product per location; statements, cancels and non-Actual ignored', () => {
	const j = pickAlert(fixture('alerts-jefferson.json'));
	assert.equal(j.properties.event, 'Freeze Watch');
	assert.equal(alertText(j), 'Freeze Watch: Late Sunday night through Monday morning');
	const d = pickAlert(fixture('alerts-dahlonega.json'));
	assert.equal(alertText(d), 'Freeze Warning: From 1 AM to 9 AM EST Tuesday');
	assert.equal(pickAlert(fixture('alerts-empty.json')), null);
	const onlyStatement = { features: fixture('alerts-jefferson.json').features.filter((f) => f.properties.event === 'Special Weather Statement') };
	assert.equal(pickAlert(onlyStatement), null);
});

test('an alert with no WHEN line is the event alone, and long text is cut to 500 characters', () => {
	assert.equal(alertText({ properties: { event: 'Wind Advisory', description: 'Gusty.' } }), 'Wind Advisory');
	const long = alertText({ properties: { event: 'Flood Watch', description: `* WHEN...${'x '.repeat(400)}` } });
	assert.equal(long.length, 500);
	assert.ok(long.endsWith('…'));
});

test('the id is weather:<ET date> across the UTC day boundary', () => {
	// 02:00 UTC Dec 15 is 9 PM ET Dec 14; 05:30 UTC Dec 15 is 12:30 AM ET Dec 15.
	assert.equal(cardId(new Date('2026-12-15T02:00:00Z')), 'weather:2026-12-14');
	assert.equal(cardId(new Date('2026-12-15T05:30:00Z')), 'weather:2026-12-15');
});

// ---- the whole feeder, with fixtures standing in for the sources ----

function sourcesFetch({ openMeteo = [fixture('open-meteo.json')], fail = {} } = {}) {
	const calls = { openMeteo: 0, alerts: [], points: 0, forecast: 0, ingest: [], telegram: [], reports: [], headers: [] };
	const om = [...openMeteo];
	const fn = async (url, init = {}) => {
		const u = new URL(String(url));
		const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
		if (u.hostname === 'api.open-meteo.com') {
			calls.openMeteo += 1;
			assert.equal(u.searchParams.get('models'), 'ecmwf_ifs');
			assert.equal(u.searchParams.get('daily'), 'temperature_2m_max,temperature_2m_min,precipitation_probability_mean');
			assert.equal(u.searchParams.get('latitude').split(',').length, 4);
			const next = om.length > 1 ? om.shift() : om[0];
			return next === 500 ? json({}, 500) : json(next);
		}
		if (u.hostname === 'api.weather.gov') {
			calls.headers.push(init.headers ?? {});
			if (u.pathname === '/alerts/active') {
				calls.alerts.push(u.searchParams.get('zone'));
				if (fail.alerts) return json({}, 503);
				const zone = u.searchParams.get('zone');
				if (zone.startsWith('GAC157')) return json(fixture('alerts-jefferson.json'));
				if (zone.startsWith('GAC187')) return json(fixture('alerts-dahlonega.json'));
				return json(fixture('alerts-empty.json'));
			}
			if (u.pathname.startsWith('/points/')) {
				calls.points += 1;
				return json(fixture('nws-points-jefferson.json'));
			}
			if (u.pathname.endsWith('/forecast')) {
				calls.forecast += 1;
				return fail.forecast ? json({}, 500) : json(fixture('nws-forecast-jefferson.json'));
			}
		}
		if (u.pathname === '/api/ingest/feed-report') {
			calls.reports.push(JSON.parse(init.body));
			return json({ ok: true });
		}
		if (u.hostname === 'site.example') {
			calls.ingest.push(JSON.parse(init.body));
			return json({ results: [{ index: 0, status: 201, outcome: 'created' }] });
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

async function runWeather(fetch, argv = []) {
	const dir = mkdtempSync(join(tmpdir(), 'weather-'));
	const file = join(dir, 'env');
	writeFileSync(
		file,
		`INGEST_BASE_URL=https://site.example\nWEATHER_FEEDER_TOKEN=tok-abcd\nTELEGRAM_BOT_TOKEN=1:abcd\nTELEGRAM_CHAT_ID=-1009\nFEEDERS_STATE_DIR=${dir}/state\nNWS_USER_AGENT=informed-news-feeders (test)\n`
	);
	const out = [];
	const code = await runFeeder(weatherSpec, {
		argv,
		processEnv: { FEEDERS_ENV_FILE: file },
		fetch,
		// 6:30 AM ET on Dec 14
		now: () => new Date('2026-12-14T11:30:00Z'),
		sleep: async () => {},
		stdout: (s) => out.push(s),
		stderr: (s) => out.push(s)
	});
	return { code, out };
}

test('a normal run posts one Weather card with the INGEST shape', async () => {
	const fetch = sourcesFetch();
	const { code } = await runWeather(fetch);
	assert.equal(code, EXIT.OK);
	assert.equal(fetch.calls.openMeteo, 1);
	assert.equal(fetch.calls.alerts.length, 4);
	assert.deepEqual(fetch.calls.alerts, ['GAC157,GAZ025', 'GAC187,GAZ015', 'GAC031,GAZ100', 'GAC133,GAZ050']);
	assert.ok(fetch.calls.headers.every((h) => h['user-agent'] === 'informed-news-feeders (test)'));
	assert.equal(fetch.calls.ingest.length, 1);
	const [item] = fetch.calls.ingest[0].items;
	assert.equal(item.kind, 'morning');
	assert.equal(item.id, 'weather:2026-12-14');
	assert.equal(item.card, 'weather');
	assert.equal(item.postedAt, '2026-12-14T06:30:00-05:00');
	assert.equal(item.body, 'Today: Sunny, with a high near 57. Light west wind. Tonight: Mostly clear, with a low around 31. Calm wind.');
	assert.equal(item.data.unit, 'F');
	assert.equal(item.data.issuedAt, '2026-12-14T06:30:00-05:00');
	assert.equal(item.data.alertsAt, '2026-12-14T06:30:00-05:00');
	assert.equal(item.data.locations[0].alert, 'Freeze Watch: Late Sunday night through Monday morning');
	assert.equal(item.data.locations[1].alert, 'Freeze Warning: From 1 AM to 9 AM EST Tuesday');
	assert.equal('alert' in item.data.locations[2], false);
	assert.ok(item.data.locations.every((l) => !('note' in l)));
	assert.equal(fetch.calls.telegram.length, 0);
	assert.deepEqual(fetch.calls.reports, [{ feed: 'weather', outcome: 'worked', rows: 4, atLeast: 4, coversTo: '2026-12-17' }]);
});

test('missing ECMWF data after one retry means no post and one Telegram line', async () => {
	const fetch = sourcesFetch({ openMeteo: [500, 500] });
	const { code } = await runWeather(fetch);
	assert.equal(code, EXIT.DATA);
	assert.equal(fetch.calls.openMeteo, 2);
	assert.equal(fetch.calls.ingest.length, 0);
	assert.equal(fetch.calls.telegram.length, 1);
	assert.match(fetch.calls.telegram[0].text, /Open-Meteo/);
});

test('ECMWF answers on the retry: the card posts', async () => {
	const fetch = sourcesFetch({ openMeteo: [500, fixture('open-meteo.json')] });
	const { code } = await runWeather(fetch);
	assert.equal(code, EXIT.OK);
	assert.equal(fetch.calls.ingest.length, 1);
});

test('missing NWS alerts or body after one retry means no post', async () => {
	for (const fail of [{ alerts: true }, { forecast: true }]) {
		const fetch = sourcesFetch({ fail });
		const { code } = await runWeather(fetch);
		assert.equal(code, EXIT.DATA);
		assert.equal(fetch.calls.ingest.length, 0);
		assert.equal(fetch.calls.telegram.length, 1);
	}
});

test('dry run prints the card and posts nothing', async () => {
	const fetch = sourcesFetch();
	const { code, out } = await runWeather(fetch, ['--dry-run']);
	assert.equal(code, EXIT.OK);
	assert.equal(fetch.calls.ingest.length, 0);
	assert.match(out.join('\n'), /"id": "weather:2026-12-14"/);
});

test('a missing onset sorts after a dated one of the same rank', () => {
	const f = (id, onset) => ({ properties: { id, event: 'Wind Advisory', status: 'Actual', messageType: 'Alert', severity: 'Minor', onset } });
	assert.equal(pickAlert({ features: [f('none', null), f('dated', '2026-12-15T02:00:00-05:00')] }).properties.id, 'dated');
});

test('the built card passes the feeder\'s own INGEST check, and a bad one does not', async () => {
	const fetch = sourcesFetch();
	await runWeather(fetch);
	const [item] = fetch.calls.ingest[0].items;
	assert.equal(validateWeather(item), null);
	const bad = structuredClone(item);
	bad.data.locations[0].days[0] = { high: 40, low: 50 };
	assert.match(validateWeather(bad), /high or low/);
	const short = structuredClone(item);
	short.data.locations[1].days.pop();
	assert.match(validateWeather(short), /one row per day/);
	const noteToo = structuredClone(item);
	noteToo.data.locations[2].note = 'x';
	assert.match(validateWeather(noteToo), /note/);
	const longAlert = structuredClone(item);
	longAlert.data.locations[0].alert = 'x'.repeat(501);
	assert.match(validateWeather(longAlert), /alert/);
	const naive = structuredClone(item);
	naive.postedAt = '2026-12-14T06:30:00';
	assert.match(validateWeather(naive), /postedAt/);
});
