/**
 * Story page right rail (NEWS-281). Dates are calendar dates, formatted the
 * same in every process timezone. The chart uses the day the entry row shows.
 */

import { isHttpUrl } from './cfpFormat';
import { isEntryLabel, type EntryLabel } from './entryLabels';

export type RailSeat = {
	title: string;
	/** `parties` (NEWS-443) is read leniently: the chart ignores a list that is not whole numbers adding up to the bloc. */
	segments: { name: string; value: number; parties?: { name: string; value: number }[] }[];
	threshold: number | null;
	/** The chamber's size, when the agent sent one (NEWS-330). Absent or null: the segments' sum. */
	total?: number | null;
	note: string | null;
	/** The story's lead panel (NEWS-456): drawn above the timeline instead of in the rail. */
	lead?: boolean;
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
	/** Story modules (NEWS-456). Absent from an older server: none. */
	modules?: RailModule[];
	/** The AI-written brief for the NOW box (NEWS-482). Absent: none, or it is hidden just now. */
	brief?: StoryBrief | null;
	/** The last check and the state line it wrote (NEWS-523). Absent for a closed story or from an older server. */
	check?: StoryCheck | null;
	/** A hub's branches with their NOW lines (NEWS-455). */
	branches?: RailBranch[];
	/** Breaking items about this story (NEWS-455). */
	breaking?: RailBreaking[];
	/** CFP items about this story, newest first (NEWS-442). Absent from an older server: none. */
	cfp?: (RailCfpItem | RailCfpStub)[];
	/** The primary records behind this story, newest first (NEWS-515). Absent from an older server: none. */
	artifacts?: (Artifact | ArtifactStub)[];
	/** Other stories that share one of this story's tags (NEWS-455). */
	alsoIn?: RailAlsoIn[];
};

export type BriefEntry = { id: string; occurredAt: string; precision: 'time' | 'day' };

/** `label` is the weakest of the cited entries' labels, worked out by the server. */
export type StoryBrief = {
	writtenAt: string;
	points: { text: string; label: EntryLabel; entries: BriefEntry[] }[];
	entryCount: number;
	newerCount: number;
};

export type StoryCheck = {
	/** Null when the site has no record of a check. */
	lastCheckedAt: string | null;
	nextCheckAt: string | null;
	/** Null when the agent that made the check did not say what it looked at. */
	recorded: { searches: number; sites: string[]; entriesAdded: number } | null;
	/** `label` is the weakest of its entries' labels, worked out by the server. */
	line: { text: string; label: EntryLabel; entries: (BriefEntry & { headline: string; label: EntryLabel; outlets: string[] })[] } | null;
	/** The newest entries, counted by label. */
	labels: { label: EntryLabel; count: number }[];
};

export type FrontRow = { front: string; summary: string; branchId?: string; label?: string };
export type ClaimRow = { claim: string; who: string; date: string; label: EntryLabel; entryId?: string };
/**
 * `url` is the page the figure comes from, and `staleAfterDays` its own freshness limit (NEWS-532).
 * `note` is a line shown under the figure, such as a notice its source requires (NEWS-541).
 */
export type FigureRow = { row: string; value: string; source: string; asOf: string; url?: string; staleAfterDays?: number; note?: string };
export type ActorRow = { group: string; names: string[] };
/** An earthquake as USGS lists it. `type` is USGS's word when it is not an earthquake (NEWS-556). */
export type QuakeRow = { magnitude: number; place: string; at: string; url: string; reviewed: boolean; type?: string };
/** `total` counts the quakes past the last row; `checkedAt` is when the list last matched USGS's, or null when unknown. */
export type QuakesModule = { kind: 'quakes'; minMagnitude: number; days: number; total: number; rows: QuakeRow[]; checkedAt: string | null };

type ModuleBase = { id: string; title: string; lead?: boolean };

/** One story module as the rail read sends it (NEWS-454 shapes). */
export type RailModule =
	| (ModuleBase & { kind: 'fronts'; rows: FrontRow[] })
	| (ModuleBase & { kind: 'claims'; rows: ClaimRow[] })
	| (ModuleBase & { kind: 'figures'; rows: FigureRow[] })
	| (ModuleBase & { kind: 'actors'; rows: ActorRow[] })
	| (ModuleBase & { kind: 'watch'; items: string[] })
	| (ModuleBase & QuakesModule);

const BRANCH_STATUSES = ['developing', 'active', 'stalled', 'waiting', 'closed'] as const;
export type BranchStatus = (typeof BRANCH_STATUSES)[number];

/** `status` and `updatedAt` (when its NOW line was updated) are absent when the page can't read them (NEWS-550). */
export type RailBranch = { id: string; title: string; nowSummary: string | null; status?: BranchStatus; updatedAt?: string };

export type RailBreaking = {
	id: string;
	occurredAt: string;
	headline: string;
	label: EntryLabel;
	storyId: string | null;
	entryId: string | null;
	/** The site linked it to the story, not whoever posted it (NEWS-534). */
	matched?: true;
};

/** A CFP item about this story (NEWS-442 read, NEWS-489 panel). */
export type RailCfpItem = {
	id: string;
	roundupAt: string;
	title: string;
	url: string | null;
	sourceName: string | null;
	/** The site linked it to the story, not whoever posted it (NEWS-534). */
	matched?: true;
};

/** A removed CFP item keeps its place: the rail sends `{ id, removed: { text } }`. */
export type RailCfpStub = { id: string; removed: { text: string } };

/** A primary record behind a story or an entry (NEWS-515). */
export type Artifact = {
	id: string;
	/** The type as a reader sees it, such as "Filing". */
	type: string;
	title: string;
	issuer: string;
	url: string;
	/** The record's own date, YYYY-MM-DD. */
	date: string | null;
	reference: string | null;
};

/** A removed artifact keeps its place as its removal text. */
export type ArtifactStub = { id: string; removed: { text: string } };

export type RailAlsoIn = { tag: { slug: string; name: string }; stories: { id: string; title: string }[] };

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
	if (value.lead !== undefined && typeof value.lead !== 'boolean') return false;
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

function isText(value: unknown): value is string {
	return typeof value === 'string';
}

/** The server takes `null` for an optional text field as absent (jsonShapes `optionalText`). */
function optionalText(value: unknown): value is string | undefined | null {
	return value === undefined || value === null || typeof value === 'string';
}

/** An optional text field as the page uses it: `null` becomes absent. */
function textOrAbsent(value: unknown): string | undefined {
	return typeof value === 'string' ? value : undefined;
}

function frontRow(row: Record<string, unknown>): FrontRow {
	const out: FrontRow = { front: row.front as string, summary: row.summary as string };
	const branchId = textOrAbsent(row.branchId);
	const label = textOrAbsent(row.label);
	if (branchId !== undefined) out.branchId = branchId;
	if (label !== undefined) out.label = label;
	return out;
}

function claimRow(row: Record<string, unknown>): ClaimRow {
	const out: ClaimRow = { claim: row.claim as string, who: row.who as string, date: row.date as string, label: row.label as EntryLabel };
	const entryId = textOrAbsent(row.entryId);
	if (entryId !== undefined) out.entryId = entryId;
	return out;
}

/** A link or limit the page can't use is left out, and the figure still shows. */
function figureRow(row: Record<string, unknown>): FigureRow {
	const out: FigureRow = { row: row.row as string, value: row.value as string, source: row.source as string, asOf: row.asOf as string };
	const url = textOrAbsent(row.url);
	if (url !== undefined && isHttpUrl(url)) out.url = url;
	if (Number.isInteger(row.staleAfterDays) && (row.staleAfterDays as number) > 0) out.staleAfterDays = row.staleAfterDays as number;
	const note = textOrAbsent(row.note);
	if (note !== undefined) out.note = note;
	return out;
}

const isInstant = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));

function quakeRow(row: Record<string, unknown>): QuakeRow | null {
	if (typeof row.magnitude !== 'number' || !isText(row.place) || !isInstant(row.at) || !isText(row.url) || !isHttpUrl(row.url)) return null;
	const out: QuakeRow = { magnitude: row.magnitude, place: row.place, at: row.at, url: row.url, reviewed: row.reviewed === true };
	const type = textOrAbsent(row.type);
	if (type !== undefined) out.type = type;
	return out;
}

/** All or nothing: a list with a row left out would say less was measured than USGS did. */
function quakesFrom(payload: Record<string, unknown>, checkedAt: unknown): QuakesModule | null {
	const { minMagnitude, days, total } = payload;
	if (typeof minMagnitude !== 'number' || typeof days !== 'number' || typeof total !== 'number' || !Array.isArray(payload.rows)) return null;
	const rows = listOf(payload.rows, (row) => (isRecord(row) ? quakeRow(row) : null));
	if (rows.length !== payload.rows.length) return null;
	return { kind: 'quakes', minMagnitude, days, total, rows, checkedAt: isInstant(checkedAt) ? checkedAt : null };
}

function moduleFrom(value: unknown): RailModule | null {
	if (!isRecord(value) || !isText(value.id) || !isText(value.title) || !isRecord(value.payload)) return null;
	const base: ModuleBase = { id: value.id, title: value.title };
	if (value.lead === true) base.lead = true;
	const payload = value.payload;
	if (value.kind === 'watch') {
		const items = payload.items;
		if (!Array.isArray(items) || !items.every(isText) || items.length === 0) return null;
		return { ...base, kind: 'watch', items };
	}
	if (value.kind === 'quakes') {
		const quakes = quakesFrom(payload, value.checkedAt);
		return quakes === null ? null : { ...base, ...quakes };
	}
	const rows = payload.rows;
	if (!Array.isArray(rows) || rows.length === 0 || !rows.every(isRecord)) return null;
	switch (value.kind) {
		case 'fronts':
			if (!rows.every((row) => isText(row.front) && isText(row.summary) && optionalText(row.branchId) && optionalText(row.label)))
				return null;
			return { ...base, kind: 'fronts', rows: rows.map(frontRow) };
		case 'claims':
			if (
				!rows.every(
					(row) => isText(row.claim) && isText(row.who) && isText(row.date) && isEntryLabel(row.label) && optionalText(row.entryId),
				)
			)
				return null;
			return { ...base, kind: 'claims', rows: rows.map(claimRow) };
		case 'figures':
			if (!rows.every((row) => isText(row.row) && isText(row.value) && isText(row.source) && isText(row.asOf))) return null;
			return { ...base, kind: 'figures', rows: rows.map(figureRow) };
		case 'actors':
			if (!rows.every((row) => isText(row.group) && Array.isArray(row.names) && row.names.every(isText))) return null;
			return { ...base, kind: 'actors', rows: rows as ActorRow[] };
		default:
			return null;
	}
}

function briefEntryFrom(value: unknown): BriefEntry | null {
	if (!isRecord(value) || !isText(value.id) || !isText(value.occurredAt)) return null;
	if (Number.isNaN(Date.parse(value.occurredAt))) return null;
	if (value.precision !== 'time' && value.precision !== 'day') return null;
	return { id: value.id, occurredAt: value.occurredAt, precision: value.precision };
}

/** All or nothing: a brief with a point left out, or a point with no entry behind it, is not shown. */
function briefFrom(value: unknown): StoryBrief | null {
	if (!isRecord(value) || !isText(value.writtenAt) || Number.isNaN(Date.parse(value.writtenAt))) return null;
	if (typeof value.entryCount !== 'number' || typeof value.newerCount !== 'number') return null;
	if (!Array.isArray(value.points) || value.points.length === 0) return null;
	const points: StoryBrief['points'] = [];
	for (const point of value.points as unknown[]) {
		if (!isRecord(point) || !isText(point.text) || !isEntryLabel(point.label) || !Array.isArray(point.entries)) return null;
		const entries = listOf(point.entries, briefEntryFrom);
		if (entries.length === 0 || entries.length !== point.entries.length) return null;
		points.push({ text: point.text, label: point.label, entries });
	}
	return { writtenAt: value.writtenAt, points, entryCount: value.entryCount, newerCount: value.newerCount };
}

/** All or nothing, as a brief: a line with an entry left out is not shown. */
function checkLineFrom(value: unknown): StoryCheck['line'] {
	if (!isRecord(value) || !isText(value.text) || !isEntryLabel(value.label) || !Array.isArray(value.entries)) return null;
	const entries = listOf(value.entries, (raw) => {
		const entry = briefEntryFrom(raw);
		if (entry === null || !isRecord(raw) || !isText(raw.headline) || !isEntryLabel(raw.label)) return null;
		return { ...entry, headline: raw.headline, label: raw.label, outlets: listOf(raw.outlets, (name) => (isText(name) ? name : null)) };
	});
	if (entries.length === 0 || entries.length !== value.entries.length) return null;
	return { text: value.text, label: value.label, entries };
}

function checkFrom(value: unknown): StoryCheck | null {
	if (!isRecord(value)) return null;
	const time = (raw: unknown): string | null => (isText(raw) && !Number.isNaN(Date.parse(raw)) ? raw : null);
	const lastCheckedAt = time(value.lastCheckedAt);
	// A time the page can't read is not "never checked", so nothing is said.
	if (value.lastCheckedAt !== null && lastCheckedAt === null) return null;
	const raw = value.recorded;
	const recorded =
		isRecord(raw) && typeof raw.searches === 'number' && typeof raw.entriesAdded === 'number'
			? { searches: raw.searches, entriesAdded: raw.entriesAdded, sites: listOf(raw.sites, (site) => (isText(site) ? site : null)) }
			: null;
	const labels = listOf(value.labels, (row) =>
		isRecord(row) && isEntryLabel(row.label) && typeof row.count === 'number' ? { label: row.label, count: row.count } : null,
	);
	return { lastCheckedAt, nextCheckAt: time(value.nextCheckAt), recorded, line: checkLineFrom(value.line), labels };
}

function branchFrom(value: unknown): RailBranch | null {
	if (!isRecord(value) || !isText(value.id) || !isText(value.title)) return null;
	// A removed branch (sent to the operator only) is not drawn as live: its front shows the agent's summary.
	if (value.removed !== undefined) return null;
	if (value.nowSummary !== null && !isText(value.nowSummary)) return null;
	const branch: RailBranch = { id: value.id, title: value.title, nowSummary: value.nowSummary };
	const status = BRANCH_STATUSES.find((known) => known === value.status);
	if (status !== undefined) branch.status = status;
	if (isText(value.nowUpdatedAt) && !Number.isNaN(Date.parse(value.nowUpdatedAt))) branch.updatedAt = value.nowUpdatedAt;
	return branch;
}

function breakingFrom(value: unknown): RailBreaking | null {
	if (!isRecord(value) || !isText(value.id) || !isText(value.occurredAt) || !isText(value.headline)) return null;
	if (!isEntryLabel(value.label)) return null;
	if (value.removed !== undefined) return null;
	// The rail formats its New York day: an unreadable time drops the item, not the rail.
	if (Number.isNaN(Date.parse(value.occurredAt))) return null;
	const storyId = isText(value.storyId) ? value.storyId : null;
	const entryId = isText(value.entryId) ? value.entryId : null;
	const item: RailBreaking = { id: value.id, occurredAt: value.occurredAt, headline: value.headline, label: value.label, storyId, entryId };
	if (value.matched === true) item.matched = true;
	return item;
}

function cfpFrom(value: unknown): RailCfpItem | RailCfpStub | null {
	if (!isRecord(value) || !isText(value.id)) return null;
	if (value.removed !== undefined) {
		return isRecord(value.removed) && isText(value.removed.text)
			? { id: value.id, removed: { text: value.removed.text } }
			: null;
	}
	if (!isText(value.roundupAt) || Number.isNaN(Date.parse(value.roundupAt)) || !isText(value.title)) return null;
	const item: RailCfpItem = {
		id: value.id,
		roundupAt: value.roundupAt,
		title: value.title,
		url: isText(value.url) ? value.url : null,
		sourceName: isText(value.sourceName) ? value.sourceName : null,
	};
	if (value.matched === true) item.matched = true;
	return item;
}

const ARTIFACT_WORDS = new Map([
	['filing', 'Filing'],
	['ruling', 'Ruling'],
	['executive_order', 'Order'],
	['statute', 'Statute'],
	['report', 'Report'],
	['dataset', 'Dataset'],
	['transcript', 'Transcript'],
	['document', 'Document'],
]);

function artifactFrom(value: unknown): Artifact | ArtifactStub | null {
	if (!isRecord(value) || !isText(value.id)) return null;
	if (value.removed !== undefined) {
		return isRecord(value.removed) && isText(value.removed.text)
			? { id: value.id, removed: { text: value.removed.text } }
			: null;
	}
	if (!isText(value.type) || !isText(value.title) || !isText(value.issuer)) return null;
	// The link is the record: without one there is nothing to show.
	if (!isText(value.url) || !httpCitation(value.url)) return null;
	return {
		id: value.id,
		// A type this page does not know yet is still an official record.
		type: ARTIFACT_WORDS.get(value.type) ?? 'Document',
		title: value.title,
		issuer: value.issuer,
		url: value.url,
		date: isText(value.date) && /^\d{4}-\d{2}-\d{2}$/.test(value.date) ? value.date : null,
		reference: isText(value.reference) && value.reference !== '' ? value.reference : null,
	};
}

/** The artifacts of a rail or an entry, as the page draws them. One it cannot draw is left out. */
export function readArtifacts(value: unknown): (Artifact | ArtifactStub)[] {
	return listOf(value, artifactFrom);
}

/** "Verification and monitoring in Iran (GOV/2025/24)": the reference, unless the title has it. */
export function artifactTitle({ title, reference }: Artifact): string {
	return reference === null || title.includes(reference) ? title : `${title} (${reference})`;
}

function alsoInFrom(value: unknown): RailAlsoIn | null {
	if (!isRecord(value) || !isRecord(value.tag) || !isText(value.tag.slug) || !isText(value.tag.name)) return null;
	if (!Array.isArray(value.stories)) return null;
	const stories = value.stories
		.filter((story): story is Record<string, unknown> => isRecord(story) && isText(story.id) && isText(story.title))
		.filter((story) => story.removed === undefined)
		.map((story) => ({ id: story.id as string, title: story.title as string }));
	return stories.length > 0 ? { tag: { slug: value.tag.slug, name: value.tag.name }, stories } : null;
}

function listOf<T>(value: unknown, read: (item: unknown) => T | null): T[] {
	if (!Array.isArray(value)) return [];
	return value.map(read).filter((item): item is T => item !== null);
}

/**
 * The rail as the page uses it. The NEWS-281 parts must have their shape, or there is no
 * rail. The newer parts (modules, branches, Breaking, also-in) are read item by item:
 * one the page cannot draw is left out, and an older server that sends none is fine.
 */
export function readStoryRail(value: unknown): StoryRail | null {
	if (!isStoryRail(value)) return null;
	const raw = value as unknown as Record<string, unknown>;
	return {
		seats: value.seats,
		dates: value.dates,
		sources: value.sources,
		related: value.related,
		modules: listOf(raw.modules, moduleFrom),
		brief: briefFrom(raw.brief),
		check: checkFrom(raw.check),
		branches: listOf(raw.branches, branchFrom),
		breaking: listOf(raw.breaking, breakingFrom),
		cfp: listOf(raw.cfp, cfpFrom),
		artifacts: readArtifacts(raw.artifacts),
		alsoIn: listOf(raw.alsoIn, alsoInFrom),
	};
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

/** The panel drawn above the timeline (NEWS-456): the one the agent marked lead. */
export type LeadPanel = { kind: 'seats'; panel: RailSeat } | { kind: 'module'; module: RailModule };

/** A story has at most one lead; a module lead wins over a seats lead if both were stored. */
export function leadPanel(rail: StoryRail | null): LeadPanel | null {
	if (rail === null) return null;
	const module = (rail.modules ?? []).find((item) => item.lead === true);
	if (module !== undefined) return { kind: 'module', module };
	const panel = rail.seats.find((item) => item.lead === true && item.segments.length > 0);
	return panel === undefined ? null : { kind: 'seats', panel };
}

/** The rail's seats and modules: every one but the lead. */
export function railPanels(rail: StoryRail | null): { seats: RailSeat[]; modules: RailModule[] } {
	if (rail === null) return { seats: [], modules: [] };
	const lead = leadPanel(rail);
	return {
		seats: rail.seats.filter(
			(panel) => panel.segments.length > 0 && !(lead?.kind === 'seats' && lead.panel === panel),
		),
		modules: (rail.modules ?? []).filter((module) => !(lead?.kind === 'module' && lead.module === module)),
	};
}

type RailCardId = 'details' | 'dates' | 'news' | 'sources' | 'related';

/** What each rail card says while it is closed (NEWS-571). Null: nothing in it, so no card. */
export function railHints(rail: {
	panels: { title: string }[];
	dates: RailDate[];
	breaking: number;
	cfp: number;
	artifacts: number;
	outlets: number;
	chart: string | null;
	/** Ids, where a story both related and sharing a tag counts once. */
	stories: string[];
	now: Date;
}): Record<RailCardId, string | null> {
	const line = (parts: (string | false | null | undefined)[]): string | null => parts.filter(Boolean).join(' · ') || null;
	const counted = (count: number, one: string, many: string): string | false => count > 0 && `${count} ${count === 1 ? one : many}`;
	const next = rail.dates[0];
	return {
		// "Earthquakes · Iran and the Strait of Hormuz" is "Earthquakes" here, as the line has its own dots.
		details: line(rail.panels.map((panel) => panel.title.split(' · ')[0])),
		dates:
			next === undefined
				? null
				: line([
						formatStoryDateRange(next.startsOn, next.endsOn, rail.now),
						next.label,
						rail.dates.length > 1 && `${rail.dates.length - 1} more`,
					]),
		news: line([rail.breaking > 0 && `${rail.breaking} breaking`, counted(rail.cfp, 'CFP item', 'CFP items')]),
		sources: line([counted(rail.artifacts, 'record', 'records'), counted(rail.outlets, 'outlet', 'outlets'), rail.chart]),
		related: line([counted(new Set(rail.stories).size, 'story', 'stories')]),
	};
}

/** A hub's branches as its page lists them (NEWS-550): newest update first, undated ones after, closed ones last. */
export function listedBranches(branches: readonly RailBranch[]): RailBranch[] {
	const closed = (branch: RailBranch) => (branch.status === 'closed' ? 1 : 0);
	const updated = (branch: RailBranch) => (branch.updatedAt === undefined ? 0 : Date.parse(branch.updatedAt));
	return [...branches].sort((a, b) => closed(a) - closed(b) || updated(b) - updated(a));
}

/** Module rows shown before "All ›" (NEWS-456). */
export const MODULE_ROWS_SHOWN = 5;
/** A figure with no limit of its own is marked stale after this many days (drawing SDPHub). */
export const FIGURE_STALE_DAYS = 30;

/** An instant's calendar day in New York, YYYY-MM-DD. */
export function newYorkDay(instant: Date): string {
	return new Intl.DateTimeFormat('en-CA', {
		timeZone: 'America/New_York',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	}).format(instant);
}

/** True when a figure's `asOf` date is more than its limit in days (30 without one) before today in New York. */
export function figureStale(asOf: string, now: Date, limitDays: number = FIGURE_STALE_DAYS): boolean {
	return dayNumber(newYorkDay(now)) - dayNumber(asOf) > limitDays;
}

/** "Nov 19", with the year when it is not the current year in New York. */
export function formatModuleDate(iso: string, now: Date): string {
	const { year } = dateParts(iso);
	return year === yearInNewYork(now) ? monthDay(iso) : `${monthDay(iso)}, ${year}`;
}

/** How long the Earthquakes card may go without a good check before it says so: six missed runs (NEWS-556). */
const QUAKES_UNCHECKED_MS = 3 * 60 * 60_000;

function newYorkClock(instant: Date): string {
	return `${instant.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })} ET`;
}

/** "Sun Dec 20, 9:37 AM ET", with the year when it is not the current year in New York. */
export function formatQuakeTime(iso: string, now: Date): string {
	const at = new Date(iso);
	return `${formatStoryDate(newYorkDay(at), now)}, ${newYorkClock(at)}`;
}

/**
 * "Checked with USGS at 9:30 PM ET", with the day once that is not today, or that it has not been checked.
 * `loaded` is when the page read the list: a page left open grows old, which does not mean the feed stopped.
 */
export function quakesChecked(checkedAt: string | null, loaded: Date, now: Date = loaded): { text: string; late: boolean } {
	if (checkedAt === null) return { text: 'Last check with USGS not known', late: true };
	const at = new Date(checkedAt);
	const day = newYorkDay(at);
	const dated = `${formatModuleDate(day, now)}, ${newYorkClock(at)}`;
	if (loaded.getTime() - at.getTime() > QUAKES_UNCHECKED_MS) return { text: `Not checked since ${dated}`, late: true };
	return { text: `Checked with USGS ${day === newYorkDay(now) ? `at ${newYorkClock(at)}` : dated}`, late: false };
}

export function storyRailVisible(rail: StoryRail | null, entries: RailEntry[]): boolean {
	if (entriesPerDay(entries).length > 0) return true;
	if (rail === null) return false;
	const panels = railPanels(rail);
	if (panels.seats.length > 0) return true;
	if (rail.dates.length > 0) return true;
	if (rail.sources.groups.some((group) => group.outlets.length > 0)) return true;
	if (rail.related.length > 0) return true;
	if (panels.modules.length > 0) return true;
	if ((rail.breaking ?? []).length > 0) return true;
	if ((rail.cfp ?? []).length > 0) return true;
	if ((rail.artifacts ?? []).length > 0) return true;
	if ((rail.alsoIn ?? []).length > 0) return true;
	return false;
}
