/**
 * The Sources page data (NEWS-342): `GET /api/sources?range=30d|all`. Outlets cited in the
 * reader's stories, most cited first, each with its group, citation and story counts, the
 * date it was last cited, and the articles it was cited for. No ratings.
 */
export type SourcesRange = '30d' | 'all';
export type CitedPrecision = 'time' | 'day';

export type SourceArticle = {
	title: string | null;
	url: string | null;
	storyId: string;
	storyTitle: string;
	citedAt: string;
	citedPrecision: CitedPrecision;
	note: string | null;
};

export type SourceOutlet = {
	name: string;
	group: string | null;
	citations: number;
	stories: number;
	lastCitedAt: string;
	lastCitedPrecision: CitedPrecision;
	articles: SourceArticle[];
};

export type SourcesRead = { ok: true; range: SourcesRange; outlets: SourceOutlet[] };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOrNull(value: unknown): boolean {
	return typeof value === 'string' || value === null;
}

function isPrecision(value: unknown): value is CitedPrecision {
	return value === 'time' || value === 'day';
}

function isArticle(value: unknown): value is SourceArticle {
	return (
		isRecord(value) &&
		textOrNull(value.title) &&
		(value.url === null || (typeof value.url === 'string' && /^https?:\/\//i.test(value.url))) &&
		typeof value.storyId === 'string' &&
		typeof value.storyTitle === 'string' &&
		typeof value.citedAt === 'string' &&
		isPrecision(value.citedPrecision) &&
		textOrNull(value.note)
	);
}

function isOutlet(value: unknown): value is SourceOutlet {
	return (
		isRecord(value) &&
		typeof value.name === 'string' &&
		textOrNull(value.group) &&
		typeof value.citations === 'number' &&
		typeof value.stories === 'number' &&
		typeof value.lastCitedAt === 'string' &&
		isPrecision(value.lastCitedPrecision) &&
		Array.isArray(value.articles) &&
		value.articles.every(isArticle)
	);
}

export function isSourcesRead(value: unknown): value is SourcesRead {
	return (
		isRecord(value) &&
		value.ok === true &&
		(value.range === '30d' || value.range === 'all') &&
		Array.isArray(value.outlets) &&
		value.outlets.every(isOutlet)
	);
}

export function countWord(count: number, one: string, many: string): string {
	return `${count} ${count === 1 ? one : many}`;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The ", 2025" suffix when a date is not in the reader's current year (NEWS-355). A day-only
 * entry's year is its UTC year, as its date is; "now" is always the reader's local year.
 */
function yearSuffix(at: Date, precision: CitedPrecision, now: Date): string {
	const year = precision === 'day' ? at.getUTCFullYear() : at.getFullYear();
	return year === now.getFullYear() ? '' : `, ${year}`;
}

/**
 * When an outlet was last cited, in the reader's zone: "Thu 9:00 PM" within the last week,
 * otherwise "Nov 8", with the year when it is not this year ("Nov 8, 2025"). A day-only
 * entry shows its UTC date and no clock.
 */
export function lastCitedLabel(iso: string, precision: CitedPrecision, now: Date = new Date()): string {
	const at = new Date(iso);
	if (precision === 'day') {
		return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) + yearSuffix(at, precision, now);
	}
	if (now.getTime() - at.getTime() < WEEK_MS) {
		const weekday = at.toLocaleDateString('en-US', { weekday: 'short' });
		const clock = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
		return `${weekday} ${clock}`;
	}
	return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + yearSuffix(at, precision, now);
}

/** An article's date: "Thu Nov 12", or "Sat Nov 8, 2025" outside this year (UTC for a day-only entry). */
export function articleDateLabel(iso: string, precision: CitedPrecision, now: Date = new Date()): string {
	const zone = precision === 'day' ? { timeZone: 'UTC' } : {};
	const at = new Date(iso);
	const weekday = at.toLocaleDateString('en-US', { weekday: 'short', ...zone });
	const day = at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...zone });
	return `${weekday} ${day}${yearSuffix(at, precision, now)}`;
}
