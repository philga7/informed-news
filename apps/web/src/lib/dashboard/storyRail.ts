/**
 * Story page right rail (NEWS-281). Dates are calendar dates, formatted the
 * same in every process timezone. The chart uses the day the entry row shows.
 */

export type RailSeat = {
	title: string;
	segments: { name: string; value: number }[];
	threshold: number | null;
	/** The chamber's size, when the agent sent one (NEWS-330). Absent or null: the segments' sum. */
	total?: number | null;
	note: string | null;
};

export type RailDate = { startsOn: string; endsOn: string | null; label: string };

export type RailOutlet = { name: string; count: number; url: string | null };

export type RailSourceGroup = { label: string | null; outlets: RailOutlet[] };

export type RailRelated = { id: string; title: string; note: string };

export type StoryRail = {
	seats: RailSeat[];
	dates: RailDate[];
	sources: { groups: RailSourceGroup[]; note: string | null };
	related: RailRelated[];
};

export type RailEntry = { occurredAt: string; precision: 'time' | 'day' };

export type DayBucket = { date: string; count: number };

/** One bar a day, a week (Monday first) or a month. */
export type ChartUnit = 'day' | 'week' | 'month';

/** `date` is the first day of each bucket. */
export type EntryChart = { unit: ChartUnit; buckets: DayBucket[] };

/** Longest span, first day to last, drawn one bar a day; then weekly up to a year (NEWS-330). */
export const DAILY_MAX_SPAN_DAYS = 60;
export const WEEKLY_MAX_SPAN_DAYS = 365;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSeat(value: unknown): value is RailSeat {
	if (!isRecord(value) || typeof value.title !== 'string' || !Array.isArray(value.segments)) return false;
	if (value.threshold !== null && typeof value.threshold !== 'number') return false;
	if (value.note !== null && typeof value.note !== 'string') return false;
	if (value.total !== undefined && value.total !== null && typeof value.total !== 'number') return false;
	return value.segments.every(
		(segment) =>
			isRecord(segment) && typeof segment.name === 'string' && typeof segment.value === 'number',
	);
}

function isDate(value: unknown): value is RailDate {
	return (
		isRecord(value) &&
		typeof value.startsOn === 'string' &&
		(value.endsOn === null || typeof value.endsOn === 'string') &&
		typeof value.label === 'string'
	);
}

function isOutlet(value: unknown): value is RailOutlet {
	return (
		isRecord(value) &&
		typeof value.name === 'string' &&
		typeof value.count === 'number' &&
		(value.url === null || typeof value.url === 'string')
	);
}

function isGroup(value: unknown): value is RailSourceGroup {
	return (
		isRecord(value) &&
		(value.label === null || typeof value.label === 'string') &&
		Array.isArray(value.outlets) &&
		value.outlets.every(isOutlet)
	);
}

function isRelated(value: unknown): value is RailRelated {
	return (
		isRecord(value) &&
		typeof value.id === 'string' &&
		typeof value.title === 'string' &&
		typeof value.note === 'string'
	);
}

export function isStoryRail(value: unknown): value is StoryRail & { ok: true } {
	if (!isRecord(value) || value.ok !== true) return false;
	if (!Array.isArray(value.seats) || !value.seats.every(isSeat)) return false;
	if (!Array.isArray(value.dates) || !value.dates.every(isDate)) return false;
	if (!isRecord(value.sources)) return false;
	if (value.sources.note !== null && typeof value.sources.note !== 'string') return false;
	if (!Array.isArray(value.sources.groups) || !value.sources.groups.every(isGroup)) return false;
	if (!Array.isArray(value.related) || !value.related.every(isRelated)) return false;
	return true;
}

function dateParts(iso: string): { year: number; month: number; day: number } {
	const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
	return { year: year ?? 0, month: month ?? 1, day: day ?? 1 };
}

function weekday(iso: string): string {
	const { year, month, day } = dateParts(iso);
	return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
		weekday: 'short',
		timeZone: 'UTC',
	});
}

function monthDay(iso: string): string {
	const { month, day } = dateParts(iso);
	return `${MONTHS[month - 1] ?? 'Jan'} ${day}`;
}

function yearInNewYork(now: Date): number {
	const year = new Intl.DateTimeFormat('en-US', {
		timeZone: 'America/New_York',
		year: 'numeric',
	}).format(now);
	return Number(year);
}

/** "Tue Nov 17", with the year when it is not the current year in New York. */
export function formatStoryDate(iso: string, now: Date): string {
	const { year } = dateParts(iso);
	const base = `${weekday(iso)} ${monthDay(iso)}`;
	return year === yearInNewYork(now) ? base : `${base}, ${year}`;
}

/** "Nov 17-18", "Nov 30-Dec 2", or "Dec 30, 2026-Jan 2, 2027". A single day uses the weekday form. */
export function formatStoryDateRange(start: string, end: string | null, now: Date): string {
	const startDay = start.slice(0, 10);
	if (end === null || end.slice(0, 10) === startDay) return formatStoryDate(startDay, now);
	const a = dateParts(startDay);
	const b = dateParts(end);
	if (a.year !== b.year) return `${monthDay(startDay)}, ${a.year}-${monthDay(end)}, ${b.year}`;
	if (a.month === b.month) {
		const label = `${monthDay(startDay)}-${b.day}`;
		return a.year === yearInNewYork(now) ? label : `${label}, ${a.year}`;
	}
	const label = `${monthDay(startDay)}-${monthDay(end)}`;
	return a.year === yearInNewYork(now) ? label : `${label}, ${a.year}`;
}

/** "Oct 27". Adds the year when the span crosses years. */
export function formatChartDay(iso: string, withYear: boolean): string {
	const base = monthDay(iso);
	if (!withYear) return base;
	return `${base}, ${dateParts(iso).year}`;
}

function localDay(iso: string): string {
	const date = new Date(iso);
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()}-${month}-${day}`;
}

function nextDay(iso: string): string {
	const { year, month, day } = dateParts(iso);
	return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/** One bucket per day from the first entry day to the latest, including zeros. */
export function entriesPerDay(entries: RailEntry[]): DayBucket[] {
	if (entries.length === 0) return [];
	const counts = new Map<string, number>();
	for (const entry of entries) {
		const key = entry.precision === 'day' ? entry.occurredAt.slice(0, 10) : localDay(entry.occurredAt);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	const keys = [...counts.keys()].sort();
	const first = keys[0];
	const last = keys[keys.length - 1];
	if (first === undefined || last === undefined) return [];
	const buckets: DayBucket[] = [];
	for (let cursor = first; cursor <= last; cursor = nextDay(cursor)) {
		buckets.push({ date: cursor, count: counts.get(cursor) ?? 0 });
	}
	return buckets;
}

function dayNumber(iso: string): number {
	const { year, month, day } = dateParts(iso);
	return Math.round(Date.UTC(year, month - 1, day) / 86_400_000);
}

function isoFromDayNumber(value: number): string {
	return new Date(value * 86_400_000).toISOString().slice(0, 10);
}

/** The Monday on or before this day. */
function weekStart(iso: string): string {
	const n = dayNumber(iso);
	// Day 0 (1970-01-01) was a Thursday: Monday is offset 3.
	const sinceMonday = (((n + 3) % 7) + 7) % 7;
	return isoFromDayNumber(n - sinceMonday);
}

function monthStart(iso: string): string {
	return `${iso.slice(0, 7)}-01`;
}

function nextMonth(iso: string): string {
	const { year, month } = dateParts(iso);
	return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

function regroup(days: DayBucket[], startOf: (iso: string) => string, next: (iso: string) => string): DayBucket[] {
	const counts = new Map<string, number>();
	for (const bucket of days) {
		const key = startOf(bucket.date);
		counts.set(key, (counts.get(key) ?? 0) + bucket.count);
	}
	const first = startOf(days[0]?.date ?? '');
	const last = startOf(days[days.length - 1]?.date ?? '');
	const buckets: DayBucket[] = [];
	for (let cursor = first; cursor <= last; cursor = next(cursor)) {
		buckets.push({ date: cursor, count: counts.get(cursor) ?? 0 });
	}
	return buckets;
}

/**
 * The rail's chart (NEWS-330): one bar a day while the story spans up to 60 days,
 * then one a week (Monday to Sunday) up to 365 days, then one a month.
 */
export function entryChart(entries: RailEntry[]): EntryChart {
	const days = entriesPerDay(entries);
	const first = days[0]?.date;
	const last = days[days.length - 1]?.date;
	if (first === undefined || last === undefined) return { unit: 'day', buckets: [] };
	const span = dayNumber(last) - dayNumber(first);
	if (span <= DAILY_MAX_SPAN_DAYS) return { unit: 'day', buckets: days };
	if (span <= WEEKLY_MAX_SPAN_DAYS) {
		return { unit: 'week', buckets: regroup(days, weekStart, (iso) => isoFromDayNumber(dayNumber(iso) + 7)) };
	}
	return { unit: 'month', buckets: regroup(days, monthStart, nextMonth) };
}

/** "Oct 2025": a monthly bar's label. */
export function formatChartMonth(iso: string): string {
	const { year, month } = dateParts(iso);
	return `${MONTHS[month - 1] ?? 'Jan'} ${year}`;
}

/** Same rule as the timeline's source chips: only http and https are links. */
export function httpCitation(url: string | null): url is string {
	if (url === null) return false;
	return /^https?:\/\//i.test(url.trim());
}

export function storyRailVisible(rail: StoryRail | null, entries: RailEntry[]): boolean {
	if (entriesPerDay(entries).length > 0) return true;
	if (rail === null) return false;
	if (rail.seats.some((panel) => panel.segments.length > 0)) return true;
	if (rail.dates.length > 0) return true;
	if (rail.sources.groups.some((group) => group.outlets.length > 0)) return true;
	if (rail.related.length > 0) return true;
	return false;
}
