import type { EntryLabel } from '$lib/dashboard/entryLabels';
import { artifactTitle, readArtifacts } from '$lib/dashboard/storyRail';
import { entryWhen, type TimelineEntry, type TimelineStatus, type WhenOptions } from '$lib/dashboard/StoryTimeline.svelte';

/**
 * The private story forms (NEWS-343): what the user typed, what is sent, and what is
 * refused before sending. Dates and times start at now, local; they are sent as UTC
 * (a day-only entry is sent as its calendar date). No DOM and no fetch.
 */

/** A time this far after now is in the future (DECISIONS 2026-12-08); the server agrees. */
export const FUTURE_TOLERANCE_MS = 2 * 60 * 1000;

export type StoryForm = {
	title: string;
	status: TimelineStatus;
	nowSummary: string;
	categoryIds: string[];
};

export type SourceRow = {
	url: string;
	label: string;
	/** True for a source of the corrected entry that never had a link. */
	linkless?: boolean;
};

/** An artifact a correction keeps (NEWS-517): its id, and its title for the list. */
export type CarriedArtifact = { id: string; title: string };

export type EntryForm = {
	date: string;
	/** Empty means a day-only entry. */
	time: string;
	label: EntryLabel | '';
	headline: string;
	body: string;
	/** One bullet per line. */
	changes: string;
	/** Comma separated. */
	tags: string;
	sources: SourceRow[];
	/** The corrected entry's artifacts, in order. A new entry has none. */
	artifacts: CarriedArtifact[];
	/** The entry this one corrects, or null. */
	corrects: string | null;
};

export const STORY_STATUSES: readonly { value: TimelineStatus; label: string }[] = [
	{ value: 'developing', label: 'Developing' },
	{ value: 'active', label: 'Active' },
	{ value: 'stalled', label: 'Stalled' },
	{ value: 'waiting', label: 'Waiting' },
];

/** The label select, in the drawn order. */
export const LABEL_OPTIONS: readonly { value: EntryLabel; label: string }[] = [
	{ value: 'reported', label: 'Reported' },
	{ value: 'official_ruling', label: 'Official ruling' },
	{ value: 'official', label: 'Official' },
	{ value: 'on_record', label: 'On record' },
	{ value: 'working', label: 'Working' },
	{ value: 'single_outlet', label: 'Single outlet' },
	{ value: 'claim_no_new_evidence', label: 'Claim · no new evidence' },
	{ value: 'claim_no_evidence_shown', label: 'Claim · no evidence shown' },
];

function pad(value: number): string {
	return String(value).padStart(2, '0');
}

function localDate(at: Date): string {
	return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Today's date and this minute, in the reader's zone. */
export function localNow(now: Date): { date: string; time: string } {
	return { date: localDate(now), time: `${pad(now.getHours())}:${pad(now.getMinutes())}` };
}

export function emptyEntryForm(now: Date): EntryForm {
	const { date, time } = localNow(now);
	return {
		date,
		time,
		label: 'reported',
		headline: '',
		body: '',
		changes: '',
		tags: '',
		sources: [{ url: '', label: '' }],
		artifacts: [],
		corrects: null,
	};
}

/** Correct: the form filled from the old entry, naming it. */
export function entryFormFrom(
	entry: Pick<TimelineEntry, 'id' | 'occurredAt' | 'precision' | 'label' | 'headline' | 'body' | 'changes' | 'citations' | 'tags' | 'artifacts'>,
	now: Date,
): EntryForm {
	const at = new Date(entry.occurredAt);
	const day = entry.precision === 'day';
	// A source an agent gave without a link stays, by its name (NEWS-522).
	const sources: SourceRow[] = entry.citations.map((citation) =>
		citation.url === null ? { url: '', label: citation.outlet, linkless: true } : { url: citation.url, label: citation.outlet },
	);
	// A removed artifact is not carried over.
	const artifacts = readArtifacts(entry.artifacts).flatMap((item) =>
		'removed' in item ? [] : [{ id: item.id, title: artifactTitle(item) }],
	);
	return {
		...emptyEntryForm(now),
		// A day entry is 00:00 UTC of its calendar day: keep that day, not the local one.
		date: day ? entry.occurredAt.slice(0, 10) : localDate(at),
		time: day ? '' : `${pad(at.getHours())}:${pad(at.getMinutes())}`,
		label: entry.label,
		headline: entry.headline,
		body: entry.body ?? '',
		changes: entry.changes.join('\n'),
		tags: entry.tags.map((tag) => tag.name).join(', '),
		sources: sources.length > 0 ? sources : [{ url: '', label: '' }],
		artifacts,
		corrects: entry.id,
	};
}

function lines(value: string): string[] {
	return value
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '');
}

function commaList(value: string): string[] {
	return value
		.split(',')
		.map((part) => part.trim())
		.filter((part) => part !== '');
}

function filledSources(rows: readonly SourceRow[]): SourceRow[] {
	return rows
		.filter((row) => row.url.trim() !== '' || (row.linkless === true && row.label.trim() !== ''))
		.map((row) => ({ url: row.url.trim(), label: row.label.trim() }));
}

/** The moment typed, as the server stores it. */
function moment(form: EntryForm): { occurredAt: string; precision: 'time' | 'day' } {
	if (form.time.trim() === '') return { occurredAt: form.date, precision: 'day' };
	return { occurredAt: new Date(`${form.date}T${form.time}`).toISOString(), precision: 'time' };
}

/** The typed moment as stored, UTC ISO. A day-only entry is stored at 00:00 UTC of its date. */
export function storedMoment(form: EntryForm): string {
	const { occurredAt, precision } = moment(form);
	return precision === 'day' ? `${occurredAt}T00:00:00.000Z` : occurredAt;
}

/**
 * NEWS-344: true when a stored moment is after now, so every read but the writing screen's
 * leaves the entry out until its time comes. A day-only entry is stored at 00:00 UTC, so a
 * reader ahead of UTC can save "today" and still be ahead of the server for some hours.
 */
export function isDatedAhead(occurredAt: string, nowMs: number): boolean {
	return Date.parse(occurredAt) > nowMs;
}

/**
 * NEWS-361: when an entry dated ahead shows, in the viewer's time and zone ("9:00 AM GMT+9"),
 * with the date when that is not today. A day-only entry has a moment here too: 00:00 UTC.
 */
export function showsAt(occurredAt: string, options: WhenOptions = {}): string {
	const now = options.now ?? new Date();
	const at = entryWhen({ occurredAt, precision: 'time' }, { ...options, now });
	const today = entryWhen({ occurredAt: now.toISOString(), precision: 'time' }, { ...options, now });
	return at.date === today.date ? `${at.clock}` : `${at.date} ${at.clock}`;
}

export function entryPayload(form: EntryForm) {
	const body = form.body.trim();
	return {
		...moment(form),
		headline: form.headline.trim(),
		label: form.label,
		body: body === '' ? null : body,
		changes: lines(form.changes),
		tags: commaList(form.tags),
		sources: filledSources(form.sources),
		corrects: form.corrects,
		// Only when there are some: a server that does not know the field refuses it.
		...(form.artifacts.length > 0 ? { artifactIds: form.artifacts.map((artifact) => artifact.id) } : {}),
	};
}

/**
 * What stops the form from sending, or null. A correction may keep the date and time it `starts` with,
 * even when that date has not begun on this device (NEWS-361); the server still checks it.
 */
export function entryProblem(form: EntryForm, now: Date, starts?: Pick<EntryForm, 'date' | 'time'>): string | null {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return 'Enter a date.';
	if (form.label === '') return 'Choose a label.';
	if (form.headline.trim() === '') return 'Enter a headline.';
	const kept = starts !== undefined && form.date === starts.date && form.time === starts.time;
	if (form.time.trim() === '') {
		if (!kept && form.date > localDate(now)) return 'That date is in the future.';
	} else {
		const at = new Date(`${form.date}T${form.time}`).getTime();
		if (!Number.isFinite(at)) return 'Enter a time, or leave it empty.';
		if (!kept && at > now.getTime() + FUTURE_TOLERANCE_MS) return 'That time is in the future.';
	}
	for (const row of filledSources(form.sources)) {
		if (row.url !== '' && !/^https?:\/\//i.test(row.url)) return 'A source link must start with http:// or https://.';
	}
	return null;
}

/** Anything typed beyond the starting form. An empty extra source row is not typing. */
export function isEntryFormDirty(form: EntryForm, start: EntryForm): boolean {
	const { sources, ...rest } = form;
	const { sources: startSources, ...startRest } = start;
	if (JSON.stringify(rest) !== JSON.stringify(startRest)) return true;
	return JSON.stringify(filledSources(sources)) !== JSON.stringify(filledSources(startSources));
}

export function isStoryFormDirty(form: StoryForm, start: StoryForm): boolean {
	return (
		form.title !== start.title ||
		form.status !== start.status ||
		form.nowSummary !== start.nowSummary ||
		[...form.categoryIds].sort().join('\n') !== [...start.categoryIds].sort().join('\n')
	);
}

export function storyPayload(form: StoryForm) {
	const summary = form.nowSummary.trim();
	return {
		title: form.title.trim(),
		status: form.status,
		nowSummary: summary === '' ? null : summary,
		categoryIds: form.categoryIds,
	};
}

/**
 * The server's error text, or a plain fallback. A refusal over a removed artifact gives only its
 * id (NEWS-517); it is named here as the form lists it, from `artifacts`.
 */
export async function errorText(response: Response, artifacts: CarriedArtifact[] = []): Promise<string> {
	const body: unknown = await response.json().catch(() => null);
	const removedId = (body as { artifactId?: unknown } | null)?.artifactId;
	const removed = artifacts.find((artifact) => artifact.id === removedId);
	if (removed !== undefined) {
		return `The artifact “${removed.title}” has been removed. Remove it from this correction and save again.`;
	}
	if (typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string') {
		return (body as { error: string }).error;
	}
	return response.status === 401 ? 'You are signed out. Sign in and try again.' : 'Saving failed. Try again.';
}
