/**
 * Rules for the story timeline's chips, "New only" and paging (NEWS-280). No DOM.
 * The server sends every entry, newest first; the page decides what to show.
 */

import type { EntryLabel } from './entryLabels';
import { isRemovedStub } from './removal';

export const PAGE_SIZE = 10;

export type FilterTag = { slug: string; name: string };

export type FilterEntry = {
	id: string;
	occurredAt: string;
	precision: 'time' | 'day';
	label: EntryLabel;
	tags: readonly FilterTag[];
};

/** `all`, `official`, or `tag:<slug>`. */
export type ChipKey = string;

export type Chip = { key: ChipKey; label: string; count: number | null };

/**
 * How many rows, from the top, hold `count` entries. Removal lines between them
 * come along and are not counted. When no entry is left below, every row loads.
 */
export function rowsThrough(rows: readonly object[], count: number): number {
	let seen = 0;
	let end = 0;
	for (let index = 0; index < rows.length; index += 1) {
		if (isRemovedStub(rows[index])) continue;
		if (seen === count) return end;
		seen += 1;
		end = index + 1;
	}
	return rows.length;
}

/**
 * How many rows the first view loads: through the newest `pageSize` (10) entries, extended to
 * cover every new entry, one read entry below them, and the `?entry=` target.
 */
export function firstViewCount(
	rows: readonly { id: string }[],
	newIds: ReadonlySet<string>,
	targetId: string | null,
	pageSize: number = PAGE_SIZE,
): number {
	let lastNew = -1;
	let target = -1;
	rows.forEach((item, index) => {
		if (newIds.has(item.id)) lastNew = index;
		if (item.id === targetId) target = index;
	});
	let throughNew = 0;
	if (lastNew !== -1) {
		const below = rows.findIndex((item, index) => index > lastNew && !isRemovedStub(item));
		throughNew = below === -1 ? rows.length : below + 1;
	}
	const count = Math.max(rowsThrough(rows, pageSize), throughNew, target + 1);
	return rows.slice(count).every(isRemovedStub) ? rows.length : count;
}

/** The chip words: no "#"; a name that is only the slug reads as words. */
export function tagLabel(tag: FilterTag): string {
	if (tag.name !== tag.slug) return tag.name.replace(/^#+/, '');
	const words = tag.slug.replace(/-/g, ' ');
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A tag that is Official by slug or by chip name, in any case. It has no chip of its
 * own: the one Official chip matches it as well as the two official labels (NEWS-326).
 */
export function isOfficialTag(tag: FilterTag): boolean {
	return tag.slug.trim().toLowerCase() === 'official' || tagLabel(tag).trim().toLowerCase() === 'official';
}

function matches(item: FilterEntry, key: ChipKey): boolean {
	if (key === 'all') return true;
	if (key === 'official') {
		return item.label === 'official' || item.label === 'official_ruling' || item.tags.some(isOfficialTag);
	}
	return item.tags.some((tag) => `tag:${tag.slug}` === key);
}

/** True when this row is an entry the chip shows. A removal line matches only All. */
function rowMatches(row: object, key: ChipKey): boolean {
	if (isRemovedStub(row)) return false;
	return matches(row as FilterEntry, key);
}

/**
 * Rows to load after "show more" when `loaded` entries are on the page: 10 more
 * entries, and under a chip, on until one more matching entry is in or none is
 * left (NEWS-326). Removal lines come along and are not counted.
 */
export function nextLoadCount(rows: readonly object[], loaded: number, key: ChipKey): number {
	const tenMore = rowsThrough(rows, loaded + PAGE_SIZE);
	if (key === 'all') return tenMore;
	const loadedRows = rowsThrough(rows, loaded);
	const next = rows.findIndex((row, index) => index >= loadedRows && rowMatches(row, key));
	if (next === -1) return rows.length;
	return Math.max(tenMore, next + 1);
}

export function filterEntries<T extends FilterEntry>(entries: readonly T[], key: ChipKey): T[] {
	return entries.filter((item) => matches(item, key));
}

/**
 * All, one chip per tag (alphabetical), then Official. Counts cover `counted`.
 * A zero chip is left out unless selected; `every` supplies a selected tag's name.
 */
export function chipsFor(
	every: readonly FilterEntry[],
	counted: readonly FilterEntry[],
	selected: ChipKey,
): Chip[] {
	const tags = new Map<ChipKey, string>();
	for (const item of every) {
		for (const tag of item.tags) {
			if (!isOfficialTag(tag)) tags.set(`tag:${tag.slug}`, tagLabel(tag));
		}
	}
	const withCount = (key: ChipKey, label: string): Chip => ({
		key,
		label,
		count: filterEntries(counted, key).length,
	});
	const tagChips = [...tags]
		.map(([key, label]) => withCount(key, label))
		.sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
	const rest = [...tagChips, withCount('official', 'Official')].filter(
		(chip) => chip.count !== 0 || chip.key === selected,
	);
	return [{ key: 'all', label: 'All', count: null }, ...rest];
}

/** Index of the last new row that has an older row right under it, or null. */
export function dividerIndex<T>(visible: readonly T[], isNew: (item: T) => boolean): number | null {
	for (let index = visible.length - 2; index >= 0; index -= 1) {
		if (isNew(visible[index]) && !isNew(visible[index + 1])) return index;
	}
	return null;
}

export type DateOptions = { now?: Date; locale?: string; timeZone?: string };

/** `matching`: a chip is on, so the counts are of matching entries (NEWS-326). */
export type FooterOptions = DateOptions & { matching?: boolean };

/** "Oct 27": a day-precision entry keeps its UTC date. The year shows only when it is not this year. */
function shortDate(item: Pick<FilterEntry, 'occurredAt' | 'precision'>, options: DateOptions): string {
	const timeZone = item.precision === 'day' ? 'UTC' : options.timeZone;
	const date = new Date(item.occurredAt);
	const year = (value: Date) => value.toLocaleDateString(options.locale, { year: 'numeric', timeZone });
	const showYear = year(date) !== year(options.now ?? new Date());
	return date.toLocaleDateString(options.locale, {
		month: 'short',
		day: 'numeric',
		timeZone,
		...(showYear ? { year: 'numeric' } : {}),
	});
}

/**
 * The footer line. `hidden` is the unloaded tail, newest first, and is not empty.
 * Under a chip, `shown`, `total` and `hidden` are the matching entries only.
 */
export function footerText(
	shown: number,
	total: number,
	hidden: readonly FilterEntry[],
	earlierSummary: string | null,
	options: FooterOptions = {},
): string {
	const newest = shortDate(hidden[0], options);
	const oldest = shortDate(hidden[hidden.length - 1], options);
	const dates = oldest === newest ? oldest : `${oldest}–${newest}`;
	const summary = earlierSummary?.trim() ?? '';
	const earlier = summary === '' ? `earlier (${dates})` : `earlier: ${summary} (${dates})`;
	const noun = options.matching === true ? 'matching entries' : 'entries';
	return `Showing ${shown} of ${total} ${noun} · ${earlier}`;
}

function frontWords(text: string): string {
	return text
		.trim()
		.toLowerCase()
		.replace(/^#+/, '')
		.replace(/[\s_-]+/g, ' ');
}

/**
 * The timeline chip a front row picks when tapped (NEWS-456): the tag whose name or slug
 * is the front's name, in any case, with spaces and hyphens alike. Null when no entry
 * carries such a tag, so the row is plain text.
 */
export function frontChipKey(front: string, every: readonly FilterEntry[]): ChipKey | null {
	const want = frontWords(front);
	if (want === '') return null;
	for (const item of every) {
		for (const tag of item.tags) {
			if (isOfficialTag(tag)) continue;
			if (frontWords(tag.slug) === want || frontWords(tagLabel(tag)) === want || frontWords(tag.name) === want) {
				return `tag:${tag.slug}`;
			}
		}
	}
	return null;
}
