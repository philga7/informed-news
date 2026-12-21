import { apiUrl } from '$lib/api/apiUrl';
import { isEntryLabel, type EntryLabel } from '$lib/dashboard/entryLabels';
import type { StoryStatus } from '$lib/dashboard/DevelopingList.svelte';

/**
 * The landing page's live example story (NEWS-487): the one signed-out read,
 * `GET /api/public/featured` (NEWS-486; docs/decisions/2026-12-19-public-featured-story.md).
 */

export type FeaturedPrecision = 'time' | 'day';

export type FeaturedEntry = {
	headline: string;
	label: EntryLabel;
	occurredAt: string;
	precision: FeaturedPrecision;
	sources: { outlet: string; url: string | null }[];
};

export type FeaturedStory = {
	id: string;
	title: string;
	status: StoryStatus;
	cadence: string | null;
	entryCount: number;
	firstEntryAt: string | null;
	firstEntryPrecision: FeaturedPrecision | null;
	nowSummary: string | null;
	/**
	 * The story's newest standing entry, whatever its label (NEWS-495), or null with none. Optional:
	 * a server from before NEWS-495 leaves both out, and the card falls back to the shown entries.
	 */
	latestEntryAt?: string | null;
	latestEntryPrecision?: FeaturedPrecision | null;
	entries: FeaturedEntry[];
};

const STATUSES: readonly StoryStatus[] = ['developing', 'active', 'stalled', 'waiting', 'closed'];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringOrNull(value: unknown): value is string | null {
	return value === null || typeof value === 'string';
}

function isPrecision(value: unknown): value is FeaturedPrecision {
	return value === 'time' || value === 'day';
}

function isTime(value: unknown): value is string {
	return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isSource(value: unknown): boolean {
	return isRecord(value) && typeof value.outlet === 'string' && isStringOrNull(value.url);
}

function isEntry(value: unknown): value is FeaturedEntry {
	return (
		isRecord(value) &&
		typeof value.headline === 'string' &&
		isEntryLabel(value.label) &&
		isTime(value.occurredAt) &&
		isPrecision(value.precision) &&
		Array.isArray(value.sources) &&
		value.sources.every(isSource)
	);
}

export function isFeaturedStory(value: unknown): value is FeaturedStory {
	return (
		isRecord(value) &&
		typeof value.id === 'string' &&
		typeof value.title === 'string' &&
		typeof value.status === 'string' &&
		(STATUSES as readonly string[]).includes(value.status) &&
		isStringOrNull(value.cadence) &&
		typeof value.entryCount === 'number' &&
		Number.isInteger(value.entryCount) &&
		(value.firstEntryAt === null || isTime(value.firstEntryAt)) &&
		(value.firstEntryPrecision === null || isPrecision(value.firstEntryPrecision)) &&
		isStringOrNull(value.nowSummary) &&
		(value.latestEntryAt === undefined || value.latestEntryAt === null || isTime(value.latestEntryAt)) &&
		(value.latestEntryPrecision === undefined || value.latestEntryPrecision === null || isPrecision(value.latestEntryPrecision)) &&
		Array.isArray(value.entries) &&
		value.entries.every(isEntry)
	);
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/**
 * The featured story, or null when the card should not show: a 204 (none featured), a 429,
 * any other status, a body that is not the story, or the API being down. The route reads no
 * cookie; `credentials: 'include'` only keeps it in line with every other shell call (the
 * NEWS-423 guard) and lets a cross-origin build reach it through the same CORS rule.
 */
export async function loadFeaturedStory(fetchFn: FetchLike = fetch): Promise<FeaturedStory | null> {
	try {
		const response = await fetchFn(apiUrl('/api/public/featured'), { credentials: 'include', cache: 'no-store' });
		if (response.status !== 200) return null;
		const body: unknown = await response.json();
		return isFeaturedStory(body) ? body : null;
	} catch {
		return null;
	}
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function utcDayNumber(ms: number): number {
	return Math.floor(ms / DAY);
}

type UpdatedAt = Pick<FeaturedEntry, 'occurredAt' | 'precision'>;

/**
 * What the card's "updated" time counts from (NEWS-495): the story's newest standing entry when
 * the server sends it, else the shown entries (an older server; liveUpdatedText takes the newer).
 */
export function updatedFrom(
	story: Pick<FeaturedStory, 'entries' | 'latestEntryAt' | 'latestEntryPrecision'>,
): readonly UpdatedAt[] {
	if (typeof story.latestEntryAt === 'string') {
		return [{ occurredAt: story.latestEntryAt, precision: story.latestEntryPrecision ?? 'time' }];
	}
	return story.entries;
}

/**
 * The card's right-hand header (grill, Phil Dec 19): "live · updated 2h ago", from the newest
 * entry's time. A day-only entry (stored as 00:00 UTC) counts whole UTC days: "today", "1d ago".
 */
export function liveUpdatedText(entries: readonly UpdatedAt[], nowMs: number): string {
	let newest: UpdatedAt | null = null;
	for (const entry of entries) {
		if (newest === null || Date.parse(entry.occurredAt) > Date.parse(newest.occurredAt)) newest = entry;
	}
	if (newest === null) return 'live';
	const at = Date.parse(newest.occurredAt);
	let ago: string;
	if (newest.precision === 'day') {
		const days = Math.max(0, utcDayNumber(nowMs) - utcDayNumber(at));
		ago = days === 0 ? 'today' : `${days}d ago`;
	} else {
		const delta = Math.max(0, nowMs - at);
		if (delta < MINUTE) ago = 'just now';
		else if (delta < HOUR) ago = `${Math.floor(delta / MINUTE)}m ago`;
		else if (delta < DAY) ago = `${Math.floor(delta / HOUR)}h ago`;
		else ago = `${Math.floor(delta / DAY)}d ago`;
	}
	return `live \u00B7 updated ${ago}`;
}
