import { LABELS, STATUSES, TONES, type Lead, type Story } from './types';

type Fields = Record<string, unknown>;

function fail(at: string, want: string): never {
	throw new Error(`${at}: expected ${want}`);
}
function object(value: unknown, at: string): Fields {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(at, 'an object');
	return value as Fields;
}
function text(value: unknown, at: string): string {
	if (typeof value !== 'string' || value.trim() === '') fail(at, 'text');
	return value;
}
function number(value: unknown, at: string): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) fail(at, 'a number');
	return value;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[], at: string): T {
	if (!allowed.includes(value as T)) fail(at, `one of ${allowed.join(', ')}`);
	return value as T;
}
function list<T>(value: unknown, at: string, read: (item: unknown, at: string) => T): T[] {
	if (!Array.isArray(value)) fail(at, 'a list');
	return value.map((item, i) => read(item, `${at}[${i}]`));
}
function optional<T>(value: unknown, at: string, read: (value: unknown, at: string) => T): T | undefined {
	return value === undefined || value === null ? undefined : read(value, at);
}
function day(value: unknown, at: string): string {
	const read = text(value, at);
	const time = Date.parse(`${read}T00:00:00Z`);
	if (!/^\d{4}-\d\d-\d\d$/.test(read) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== read) {
		fail(at, 'a day as YYYY-MM-DD');
	}
	return read;
}
/** The day something ends, when it lasts more than one. */
function until(value: unknown, start: string, at: string): string | null {
	const end = optional(value, at, day) ?? null;
	if (end !== null && end < start) fail(at, 'a day on or after the first');
	return end;
}
function moment(value: unknown, at: string): string {
	const read = text(value, at);
	if (!/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(read) || Number.isNaN(Date.parse(read))) fail(at, 'a time with its zone');
	return new Date(read).toISOString();
}
/** Links come from outside, and end up in an href: only web addresses pass. */
function link(value: unknown, at: string): string {
	const read = text(value, at);
	if (!URL.canParse(read) || !['http:', 'https:'].includes(new URL(read).protocol)) fail(at, 'a web address');
	return read;
}

function readLead(value: unknown, at: string): Lead {
	const lead = object(value, at);
	const tone = (from: Fields, where: string) => oneOf(from.tone, TONES, `${where}.tone`);
	const step = (item: unknown, where: string) => {
		const from = object(item, where);
		return {
			key: text(from.key, `${where}.key`),
			name: text(from.name, `${where}.name`),
			note: text(from.note, `${where}.note`),
			state: oneOf(from.state, ['done', 'open'], `${where}.state`),
		};
	};
	switch (oneOf(lead.kind, ['map', 'connections', 'steps', 'number'], `${at}.kind`)) {
		case 'map': {
			const view = list(lead.view, `${at}.view`, number);
			const [west, south, east, north] = view;
			if (west === undefined || south === undefined || east === undefined || north === undefined || view.length !== 4) {
				fail(`${at}.view`, 'west, south, east and north');
			}
			if (west >= east || south >= north || west < -180 || east > 180 || south < -85 || north > 85) {
				fail(`${at}.view`, 'an area on the map, not across the date line');
			}
			const places = list(lead.places, `${at}.places`, (item, where) => {
				const from = object(item, where);
				const lon = number(from.lon, `${where}.lon`);
				const lat = number(from.lat, `${where}.lat`);
				if (lon < west || lon > east || lat < south || lat > north) fail(where, 'a place inside the view');
				return {
					key: text(from.key, `${where}.key`),
					name: text(from.name, `${where}.name`),
					note: optional(from.note, `${where}.note`, text),
					lon,
					lat,
					side: oneOf(from.side, ['left', 'right'], `${where}.side`),
					tone: tone(from, where),
				};
			});
			return { kind: 'map', view: [west, south, east, north], focus: list(lead.focus, `${at}.focus`, text), places };
		}
		case 'connections': {
			const center = object(lead.center, `${at}.center`);
			const nodes = list(lead.nodes, `${at}.nodes`, (item, where) => {
				const from = object(item, where);
				return {
					key: text(from.key, `${where}.key`),
					name: text(from.name, `${where}.name`),
					note: text(from.note, `${where}.note`),
					tone: tone(from, where),
				};
			});
			if (nodes.length < 2 || nodes.length > 6) fail(`${at}.nodes`, '2 to 6 connections');
			const known = (value: unknown, where: string) => oneOf(value, nodes.map((node) => node.key), where);
			return {
				kind: 'connections',
				center: { name: text(center.name, `${at}.center.name`), note: text(center.note, `${at}.center.note`) },
				nodes,
				links: list(lead.links, `${at}.links`, (item, where) => {
					const from = object(item, where);
					return {
						from: known(from.from, `${where}.from`),
						to: optional(from.to, `${where}.to`, known),
						tone: tone(from, where),
						ended: from.ended === true,
					};
				}),
			};
		}
		case 'steps': {
			const starts = list(lead.starts, `${at}.starts`, step);
			const steps = list(lead.steps, `${at}.steps`, step);
			if (starts.length > 2) fail(`${at}.starts`, 'at most 2');
			if (steps.length < 2 || steps.length + (starts.length ? 1 : 0) > 5) fail(`${at}.steps`, '2 to 4 steps, or 5 with no starts');
			return {
				kind: 'steps',
				starts,
				steps,
				beside: optional(lead.beside, `${at}.beside`, (item, where) => {
					const from = object(item, where);
					return {
						key: text(from.key, `${where}.key`),
						name: text(from.name, `${where}.name`),
						note: text(from.note, `${where}.note`),
					};
				}),
			};
		}
		case 'number': {
			const levels = list(lead.levels, `${at}.levels`, (item, where) => {
				const from = object(item, where);
				const low = number(from.low, `${where}.low`);
				const high = number(from.high, `${where}.high`);
				if (high < low) fail(where, 'high at or above low');
				const key = optional(from.key, `${where}.key`, text);
				const date = optional(from.date, `${where}.date`, text);
				if (key && !date) fail(`${where}.date`, 'a date, because this level can be tapped');
				return {
					low,
					high,
					key,
					date,
					note: optional(from.note, `${where}.note`, text),
				};
			});
			if (levels.length < 2 || levels.length > 6) fail(`${at}.levels`, '2 to 6 levels');
			return {
				kind: 'number',
				value: text(lead.value, `${at}.value`),
				name: text(lead.name, `${at}.name`),
				unit: typeof lead.unit === 'string' ? lead.unit : '',
				levels,
				projected: optional(lead.projected, `${at}.projected`, (item, where) => {
					const from = object(item, where);
					return { value: number(from.value, `${where}.value`), note: text(from.note, `${where}.note`) };
				}),
			};
		}
	}
}

/** The keys a reader can tap in a lead visual. */
export function leadKeys(lead: Lead): string[] {
	switch (lead.kind) {
		case 'map':
			return lead.places.map((place) => place.key);
		case 'connections':
			return lead.nodes.map((node) => node.key);
		case 'steps':
			return [...lead.starts, ...lead.steps, ...(lead.beside ? [lead.beside] : [])].map((part) => part.key);
		case 'number':
			return lead.levels.flatMap((level) => level.key ?? []);
	}
}

/** The address of a story, after /stories/. */
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Checks a story file and says where the first problem is, so a bad story is never stored. */
export function readStory(value: unknown): Story {
	const from = object(value, 'story');
	const slug = text(from.slug, 'slug');
	if (!SLUG.test(slug)) fail('slug', 'lowercase words joined by hyphens');
	const lead = readLead(from.lead, 'lead');
	const keys = leadKeys(lead);
	if (keys.length === 0) fail('lead', 'at least one part to tap');
	if (new Set(keys).size !== keys.length) fail('lead', 'a different key for each part');

	const entries = list(from.entries, 'entries', (item, at) => {
		const entry = object(item, at);
		const first = day(entry.day, `${at}.day`);
		return {
			id: text(entry.id, `${at}.id`),
			day: first,
			until: until(entry.until, first, `${at}.until`),
			label: oneOf(entry.label, LABELS, `${at}.label`),
			headline: text(entry.headline, `${at}.headline`),
			body: optional(entry.body, `${at}.body`, text) ?? null,
			parts: list(entry.parts, `${at}.parts`, (part, where) => oneOf(part, keys, where)),
			sources: list(entry.sources, `${at}.sources`, (source, where) => {
				const one = object(source, where);
				return { name: text(one.name, `${where}.name`), url: optional(one.url, `${where}.url`, link) ?? null };
			}),
		};
	});
	if (entries.length === 0) fail('entries', 'at least one entry');
	const ids = new Set(entries.map((entry) => entry.id));
	if (ids.size !== entries.length) fail('entries', 'a different id for each entry');
	entries.forEach((entry, i) => {
		const before = entries[i - 1];
		if (before && before.day < entry.day) fail(`entries[${i}]`, 'entries newest first');
	});
	for (const key of keys) {
		if (!entries.some((entry) => entry.parts.includes(key))) fail('lead', `an entry for "${key}"`);
	}

	const standing = object(from.standing, 'standing');
	return {
		slug,
		title: text(from.title, 'title'),
		status: oneOf(from.status, STATUSES, 'status'),
		lead,
		standing: {
			byAi: optional(standing.byAi, 'standing.byAi', moment) ?? null,
			points: list(standing.points, 'standing.points', (item, at) => {
				const point = object(item, at);
				return {
					text: text(point.text, `${at}.text`),
					label: optional(point.label, `${at}.label`, (label, where) => oneOf(label, LABELS, where)) ?? null,
					entries: list(point.entries, `${at}.entries`, (id, where) => oneOf(id, [...ids], where)),
				};
			}),
		},
		checkedAt: moment(from.checkedAt, 'checkedAt'),
		nextCheckAt: optional(from.nextCheckAt, 'nextCheckAt', moment) ?? null,
		figures: list(from.figures, 'figures', (item, at) => {
			const figure = object(item, at);
			return {
				value: text(figure.value, `${at}.value`),
				name: text(figure.name, `${at}.name`),
				source: text(figure.source, `${at}.source`),
				url: optional(figure.url, `${at}.url`, link) ?? null,
				asOf: day(figure.asOf, `${at}.asOf`),
			};
		}),
		dates: list(from.dates, 'dates', (item, at) => {
			const date = object(item, at);
			const first = day(date.day, `${at}.day`);
			return {
				day: first,
				until: until(date.until, first, `${at}.until`),
				text: text(date.text, `${at}.text`),
			};
		}),
		records: list(from.records, 'records', (item, at) => {
			const record = object(item, at);
			return {
				title: text(record.title, `${at}.title`),
				issuer: text(record.issuer, `${at}.issuer`),
				url: link(record.url, `${at}.url`),
				day: optional(record.day, `${at}.day`, day) ?? null,
			};
		}),
		entries,
	};
}
