// The Weather card (NEWS-414). Rules: docs/feeders/weather.md (from Weather Bot's spec, approved by Phil Dec 9, 2026).
import { DataError, fetchSource } from '../lib/http.mjs';
import { etDate, etIso } from '../lib/time.mjs';
import { checkMorning, isDate, isInt, isText, isZonedTime } from '../lib/checks.mjs';

/** Card order. `zones`: the NWS county, then the forecast zone, checked for alerts. */
export const LOCATIONS = Object.freeze([
	{ name: 'Jefferson', lat: 34.1171, lon: -83.5724, zones: ['GAC157', 'GAZ025'] }, // Jackson County
	{ name: 'Dahlonega', lat: 34.5326, lon: -83.9849, zones: ['GAC187', 'GAZ015'] }, // Lumpkin County
	{ name: 'Statesboro', lat: 32.4488, lon: -81.7832, zones: ['GAC031', 'GAZ100'] }, // Bulloch County
	{ name: 'Greensboro', lat: 33.5757, lon: -83.1824, zones: ['GAC133', 'GAZ050'] } // Greene County; card only
]);

const DAYS = 4;
const TEXT_MAX = 500; // INGEST: text in data is up to 500 characters a field

export function cardId(now) {
	return `weather:${etDate(now)}`;
}

export function roundHalfUp(x) {
	return Math.floor(x + 0.5);
}

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

/** WMO weather codes (Open-Meteo `weather_code`) as short lowercase words. */
const WMO = {
	0: 'clear',
	1: 'mostly clear',
	2: 'partly cloudy',
	3: 'cloudy',
	45: 'fog',
	48: 'freezing fog',
	51: 'light drizzle',
	53: 'drizzle',
	55: 'heavy drizzle',
	56: 'freezing drizzle',
	57: 'freezing drizzle',
	61: 'light rain',
	63: 'rain',
	65: 'heavy rain',
	66: 'freezing rain',
	67: 'freezing rain',
	71: 'light snow',
	73: 'snow',
	75: 'heavy snow',
	77: 'snow grains',
	80: 'showers',
	81: 'showers',
	82: 'heavy showers',
	85: 'snow showers',
	86: 'heavy snow showers',
	95: 'thunderstorms',
	96: 'thunderstorms with hail',
	99: 'thunderstorms with hail'
};

export function openMeteoUrl() {
	const q = new URLSearchParams({
		latitude: LOCATIONS.map((l) => l.lat).join(','),
		longitude: LOCATIONS.map((l) => l.lon).join(','),
		models: 'ecmwf_ifs',
		daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_mean',
		current: 'temperature_2m,weather_code',
		temperature_unit: 'fahrenheit',
		timezone: 'America/New_York',
		forecast_days: String(DAYS)
	});
	return `https://api.open-meteo.com/v1/forecast?${q}`;
}

/**
 * The grid from one Open-Meteo answer for the four locations (an array, in LOCATIONS order).
 * Throws DataError when any location lacks four days of ECMWF highs and lows starting on `day`.
 */
export function buildGrid(answer, day) {
	const list = Array.isArray(answer) ? answer : [answer];
	if (list.length !== LOCATIONS.length) throw new DataError(`ECMWF data missing: ${list.length} of ${LOCATIONS.length} locations`);
	let days = null;
	const locations = LOCATIONS.map((loc, i) => {
		const daily = list[i]?.daily ?? {};
		const time = Array.isArray(daily.time) ? daily.time.slice(0, DAYS) : [];
		const hi = daily.temperature_2m_max ?? [];
		const lo = daily.temperature_2m_min ?? [];
		if (time.length < DAYS || time[0] !== day) throw new DataError(`ECMWF data missing for ${loc.name} on ${day}`);
		const rows = time.map((_, d) => {
			if (!isNum(hi[d]) || !isNum(lo[d])) throw new DataError(`ECMWF data missing for ${loc.name} on ${time[d]}`);
			return { high: roundHalfUp(hi[d]), low: roundHalfUp(lo[d]) };
		});
		days ??= time;
		const out = { name: loc.name };
		const cur = list[i]?.current ?? {};
		const rain = (daily.precipitation_probability_mean ?? [])[0];
		const conditions = WMO[cur.weather_code];
		if (typeof cur.time === 'string' && cur.time.slice(0, 10) === day && isNum(cur.temperature_2m) && conditions && isNum(rain)) {
			out.now = { temp: roundHalfUp(cur.temperature_2m), conditions, rainChancePct: roundHalfUp(rain) };
		}
		out.days = rows;
		return out;
	});
	return { days, locations };
}

const KIND_RANK = { Warning: 3, Watch: 2, Advisory: 1 };
const SEVERITY_RANK = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };

function kindOf(event) {
	const m = /\b(Warning|Watch|Advisory)$/.exec(String(event ?? '').trim());
	return m ? m[1] : null;
}

/** The most severe Actual watch, warning or advisory in an NWS alerts answer, or null. */
export function pickAlert(answer) {
	const candidates = (answer?.features ?? []).filter((f) => {
		const p = f?.properties ?? {};
		return p.status === 'Actual' && p.messageType !== 'Cancel' && kindOf(p.event);
	});
	candidates.sort((a, b) => {
		const pa = a.properties;
		const pb = b.properties;
		return (
			KIND_RANK[kindOf(pb.event)] - KIND_RANK[kindOf(pa.event)] ||
			(SEVERITY_RANK[pb.severity] ?? 0) - (SEVERITY_RANK[pa.severity] ?? 0) ||
			(pa.onset ? 0 : 1) - (pb.onset ? 0 : 1) ||
			String(pa.onset ?? '').localeCompare(String(pb.onset ?? ''))
		);
	});
	return candidates[0] ?? null;
}

/** "<Event>: <NWS WHEN line>", at most 500 characters. */
export function alertText(feature) {
	const p = feature.properties;
	const m = /\*\s*WHEN\.\.\.([\s\S]*?)(?:\n\s*\n|\n\s*\*|$)/.exec(p.description ?? '');
	const when = m ? m[1].replace(/\s+/g, ' ').trim().replace(/\.$/, '') : '';
	const text = when ? `${p.event}: ${when}` : String(p.event);
	return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
}

/** The NWS forecast for Jefferson, the first two periods (today and tonight). */
export function forecastBody(answer) {
	const periods = answer?.properties?.periods ?? [];
	const two = periods.slice(0, 2).filter((p) => p?.name && p?.detailedForecast);
	if (two.length < 2) throw new DataError('NWS forecast for Jefferson missing today and tonight');
	return two.map((p) => `${p.name}: ${p.detailedForecast.trim()}`).join(' ');
}

async function build(ctx) {
	const { fetch, sleep, now, env } = ctx;
	const day = etDate(now());
	const nws = { 'user-agent': env.NWS_USER_AGENT || 'informed-news-feeders', accept: 'application/geo+json' };

	const om = await fetchSource('ECMWF grid from Open-Meteo', openMeteoUrl(), { fetch, sleep });
	const issuedAt = etIso(now());
	const grid = buildGrid(om, day);

	for (const [i, loc] of LOCATIONS.entries()) {
		const answer = await fetchSource(`NWS alerts for ${loc.name}`, `https://api.weather.gov/alerts/active?zone=${loc.zones.join(',')}`, { fetch, sleep, headers: nws });
		const alert = pickAlert(answer);
		if (alert) grid.locations[i].alert = alertText(alert);
	}
	const alertsAt = etIso(now());

	const jeff = LOCATIONS[0];
	const points = await fetchSource('NWS forecast office for Jefferson', `https://api.weather.gov/points/${jeff.lat},${jeff.lon}`, { fetch, sleep, headers: nws });
	const forecastUrl = points?.properties?.forecast;
	if (typeof forecastUrl !== 'string' || !forecastUrl.startsWith('https://api.weather.gov/')) {
		throw new DataError('NWS forecast for Jefferson missing (no forecast link)');
	}
	const body = forecastBody(await fetchSource('NWS forecast for Jefferson', forecastUrl, { fetch, sleep, headers: nws }));

	ctx.good({ rows: grid.locations.length, atLeast: LOCATIONS.length, coversTo: grid.days.at(-1) });

	return {
		kind: 'morning',
		id: `weather:${day}`,
		card: 'weather',
		body,
		postedAt: etIso(now()),
		data: { unit: 'F', issuedAt, alertsAt, days: grid.days, locations: grid.locations }
	};
}

/** The Weather item against INGEST's Weather data rules. Returns an error text or null. */
export function validateWeather(item) {
	const common = checkMorning(item, 'weather');
	if (common) return common;
	const d = item.data;
	if (!d || typeof d !== 'object') return 'data is required';
	if (d.unit !== 'F' && d.unit !== 'C') return 'data.unit must be F or C';
	for (const key of ['issuedAt', 'alertsAt']) if (d[key] !== undefined && !isZonedTime(d[key])) return `data.${key} must be a time with its zone`;
	if (!Array.isArray(d.days) || d.days.length < 1 || d.days.length > 10 || !d.days.every(isDate)) return 'data.days must hold 1 to 10 dates';
	if (!Array.isArray(d.locations) || d.locations.length < 1 || d.locations.length > 12) return 'data.locations must hold 1 to 12 locations';
	for (const [i, loc] of d.locations.entries()) {
		const at = `data.locations[${i}]`;
		if (!isText(loc.name, TEXT_MAX)) return `${at}.name is required`;
		if (!Array.isArray(loc.days) || loc.days.length !== d.days.length) return `${at}.days must have one row per day`;
		for (const row of loc.days) if (!isInt(row.high) || !isInt(row.low) || row.low > row.high) return `${at}.days has a bad high or low`;
		if (loc.now !== undefined) {
			const n = loc.now;
			if (!isInt(n.temp) || !isText(n.conditions, TEXT_MAX) || !isInt(n.rainChancePct) || n.rainChancePct < 0 || n.rainChancePct > 100) return `${at}.now is incomplete`;
		}
		if (loc.alert !== undefined && !isText(loc.alert, TEXT_MAX)) return `${at}.alert must be 1 to ${TEXT_MAX} characters`;
		if (loc.note !== undefined) return `${at}.note is not sent by this feeder`;
	}
	return null;
}

export const weatherSpec = Object.freeze({ name: 'weather', tokenKey: 'WEATHER_FEEDER_TOKEN', reports: true, build, validate: validateWeather });
