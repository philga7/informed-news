// Monitor the Situation feeder (NEWS-552): each bigger, better-sourced event becomes one Breaking item
// that only the admin sees, because their free key is for personal use. See docs/feeders/mts.md.
import { DataError } from '../lib/http.mjs';
import { ConfigError } from '../lib/env.mjs';
import { isId, isText, isZonedTime } from '../lib/checks.mjs';
import { etIso } from '../lib/time.mjs';

export const EVENTS_URL = 'https://monitor-the-situation.com/v1/events';
const EVENT_HOST = 'monitor-the-situation.com';
/** The words their terms ask for, linked to the event's page. */
export const CREDIT = 'Events by Monitor the Situation';
/** With no seen list yet (the first run), only events this recent post, so a day of them doesn't fill Home. */
export const FIRST_RUN_HOURS = 1;
/** Their answer holds the last 24 hours, so this is many days of posted events. */
export const SEEN_MAX = 5000;
/** The free key allows one request a minute, a failed one included. */
export const RETRY_MS = 61_000;
/** A longer wait would run into the next five-minute run, so that run tries instead. */
const MAX_WAIT_MS = 120_000;
const TIMEOUT_MS = 20_000;
const HEADLINE_MAX = 200;
const AGENCIES = ['usgs', 'noaa', 'gdacs'];

/** GET the events, with one retry a minute later. A refused key is never retried. */
async function fetchEvents(key, { fetch, sleep }) {
	let last = '';
	let wait = RETRY_MS;
	for (let attempt = 0; attempt < 2; attempt += 1) {
		if (attempt > 0) await sleep(wait);
		let res;
		try {
			res = await fetch(EVENTS_URL, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
			if (res.ok) return await res.json();
		} catch (err) {
			last = err?.name === 'TimeoutError' ? 'timed out' : err instanceof SyntaxError ? 'not JSON' : 'network error';
			continue;
		}
		await res.body?.cancel().catch(() => {});
		if (res.status === 401 || res.status === 403) throw new DataError(`Monitor the Situation refused the key (HTTP ${res.status})`);
		last = `HTTP ${res.status}`;
		wait = Math.max(RETRY_MS, Number(res.headers.get('retry-after')) * 1000 || 0);
		if (wait > MAX_WAIT_MS) break;
	}
	throw new DataError(`Monitor the Situation's events could not be fetched (${last})`);
}

function webLink(value) {
	try {
		const url = new URL(value);
		return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
	} catch {
		return null;
	}
}

/**
 * Our label and the source to link, from who reported the event (never from their score): an agency's
 * own report is official, one publisher is a single outlet, and several are still working, because
 * reports they count may repeat each other. Null when no report has a publisher and a web link.
 */
export function labelAndSource(event) {
	const reports = (Array.isArray(event.sources) ? event.sources : [])
		.filter((s) => isText(s?.publisher) && webLink(s.url))
		.sort((a, b) => (Date.parse(a.published_at) || Infinity) - (Date.parse(b.published_at) || Infinity));
	const agency = reports.find((s) => AGENCIES.includes(s.type));
	if (agency) return { label: 'official', source: agency };
	const publishers = new Set(reports.map((s) => s.publisher.trim().toLowerCase()));
	// The first news report; a post on X only when there is no other.
	const source = reports.find((s) => s.type === 'news') ?? reports[0];
	return source ? { label: publishers.size === 1 ? 'single_outlet' : 'working', source } : null;
}

/** True for an incident as it happens, big enough and well enough supported. A reaction or statement is never one. */
export function isWanted(event, { severity, confidence }) {
	return event?.is_live === true && event.severity >= severity && event.confidence >= confidence;
}

/** Their text on one line, without control characters, which the site's database can refuse. */
const oneLine = (text) => String(text ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim();

/** The event as a Breaking item, or null when it has no report to link. */
export function toBreaking(event) {
	const found = labelAndSource(event);
	if (!found) return null;
	const title = oneLine(event.title);
	return {
		kind: 'breaking',
		id: `mts:${event.id}`,
		occurredAt: etIso(new Date(event.created_at)),
		headline: title.length > HEADLINE_MAX ? `${title.slice(0, HEADLINE_MAX - 1).trimEnd()}…` : title,
		label: found.label,
		sourceName: oneLine(found.source.publisher),
		url: webLink(found.source.url).href,
		via: CREDIT,
		viaUrl: event.url,
		adminOnly: true
	};
}

/** A Breaking item against INGEST and their terms. Returns an error text or null. */
export function validateMts(item) {
	if (item?.kind !== 'breaking') return 'kind must be breaking';
	if (!isId(item.id)) return 'id breaks the id rules';
	if (!isZonedTime(item.occurredAt)) return 'occurredAt must be a time with its zone';
	if (!isText(item.headline, HEADLINE_MAX)) return 'headline is required, up to 200 characters';
	if (item.adminOnly !== true) return 'the item must be for the admin only';
	const page = webLink(item.viaUrl);
	if (item.via !== CREDIT || page?.protocol !== 'https:' || page.hostname !== EVENT_HOST) return 'the credit must link to the event page';
	return null;
}

/** A whole number from the env file, or its default when it isn't set. */
function setting(env, key, fallback, max) {
	const raw = env[key];
	if (raw === undefined || raw === '') return fallback;
	if (!/^\d{1,3}$/.test(raw) || Number(raw) > max) throw new ConfigError(`${key} must be a whole number up to ${max}`);
	return Number(raw);
}

function remember(data, ids) {
	data.seen = [...new Set([...ids, ...(Array.isArray(data.seen) ? data.seen : [])])].slice(0, SEEN_MAX);
}

async function build(ctx) {
	const { env, state, now } = ctx;
	if (!env.MTS_API_KEY) throw new ConfigError('MTS_API_KEY is not set in the env file');
	if (!ctx.dryRun && !env.FEEDERS_STATE_DIR) throw new ConfigError('FEEDERS_STATE_DIR is required for the list of posted events');
	const limits = { severity: setting(env, 'MTS_MIN_SEVERITY', 3, 5), confidence: setting(env, 'MTS_MIN_CONFIDENCE', 56, 100) };

	const events = (await fetchEvents(env.MTS_API_KEY, ctx))?.events;
	if (!Array.isArray(events)) throw new DataError("Monitor the Situation's answer holds no list of events");
	const dated = events.filter((e) => isZonedTime(e?.created_at));
	// Every event they sent, not only the ones that fit: a calm hour still read a whole answer.
	ctx.good({ rows: dated.length, atLeast: 1, coversTo: dated.map((e) => new Date(e.created_at).toISOString().slice(0, 10)).sort().at(-1) });

	const wanted = dated.filter((e) => isWanted(e, limits));
	ctx.log(`${events.length} events, ${wanted.length} at severity ${limits.severity}+ and confidence ${limits.confidence}+`);

	const since = state.data.since ?? new Date(now().getTime() - FIRST_RUN_HOURS * 3600_000).toISOString();
	const seen = new Set(Array.isArray(state.data.seen) ? state.data.seen : []);
	const good = [];
	const skipped = [];
	for (const event of wanted) {
		const at = Date.parse(event.created_at);
		if (at > now().getTime()) continue;
		// A dry run shows the whole day, to check the two limits against it.
		if (!ctx.dryRun && (at < Date.parse(since) || seen.has(`mts:${event.id}`))) continue;
		const item = toBreaking(event);
		// Nothing to link yet; a later run may find a report.
		if (item === null) continue;
		const problem = validateMts(item);
		// A bad event is logged once and passed over, so it can't block the others.
		if (problem) {
			ctx.log(`skipped ${item.id}: ${problem}`);
			skipped.push(item.id);
		} else good.push(item);
	}
	state.data.since = since;
	remember(state.data, skipped);
	return { items: good };
}

export const mtsSpec = Object.freeze({
	name: 'mts',
	tokenKey: 'MTS_FEEDER_TOKEN',
	reports: true,
	oneFailureLine: true,
	build,
	validate: validateMts,
	// 201 and 200 are posted; a 409 is left as is.
	onPosted(results, ctx) {
		remember(ctx.state.data, results.map((r) => r.id));
	}
});
