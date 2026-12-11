import { describe, expect, it } from 'vitest';
import {
	chipsFor,
	dividerIndex,
	filterEntries,
	firstViewCount,
	footerText,
	nextLoadCount,
	tagLabel,
	type FilterEntry,
} from './storyFilters';

function row(id: string, partial: Partial<FilterEntry> = {}): FilterEntry {
	return { id, occurredAt: '2026-11-01T12:00:00.000Z', precision: 'day', label: 'reported', tags: [], ...partial };
}

const many = (count: number): FilterEntry[] => Array.from({ length: count }, (_, index) => row(`e${index}`));
const first = (count: number) => new Set(many(count).map((item) => item.id));

describe('firstViewCount', () => {
	it('shows the newest 10, or everything when there are fewer', () => {
		expect(firstViewCount(many(25), new Set(), null)).toBe(10);
		expect(firstViewCount(many(4), new Set(), null)).toBe(4);
		expect(firstViewCount([], new Set(), null)).toBe(0);
	});

	it('covers every new entry and one read entry below them', () => {
		expect(firstViewCount(many(25), first(9), null)).toBe(10);
		expect(firstViewCount(many(25), first(10), null)).toBe(11);
		expect(firstViewCount(many(25), first(14), null)).toBe(15);
		expect(firstViewCount(many(25), first(25), null)).toBe(25);
	});

	it('reaches the ?entry= target, and ignores an unknown id', () => {
		expect(firstViewCount(many(25), new Set(), 'e17')).toBe(18);
		expect(firstViewCount(many(25), new Set(), 'e3')).toBe(10);
		expect(firstViewCount(many(25), new Set(), 'nope')).toBe(10);
	});
});

describe('tagLabel', () => {
	it('spells out a name that is only the slug, and keeps a real name', () => {
		expect(tagLabel({ slug: 'fraud-claims', name: 'fraud-claims' })).toBe('Fraud claims');
		expect(tagLabel({ slug: 'idf', name: 'IDF' })).toBe('IDF');
		expect(tagLabel({ slug: 'knesset', name: '#Knesset' })).toBe('Knesset');
	});
});

describe('chips', () => {
	const knesset = { slug: 'knesset', name: 'knesset' };
	const coalition = { slug: 'coalition', name: 'coalition' };
	const rows = [
		row('a', { tags: [knesset], label: 'official_ruling' }),
		row('b', { tags: [knesset, coalition], label: 'official' }),
		row('c', { label: 'on_record' }),
	];

	it('lists All, the tags alphabetically with counts, then Official', () => {
		expect(chipsFor(rows, rows, 'all')).toEqual([
			{ key: 'all', label: 'All', count: null },
			{ key: 'tag:coalition', label: 'Coalition', count: 1 },
			{ key: 'tag:knesset', label: 'Knesset', count: 2 },
			{ key: 'official', label: 'Official', count: 2 },
		]);
	});

	it('counts only the counted entries and hides a zero unless it is selected', () => {
		expect(chipsFor(rows, [rows[2]], 'all')).toEqual([{ key: 'all', label: 'All', count: null }]);
		expect(chipsFor(rows, [rows[2]], 'tag:coalition')).toEqual([
			{ key: 'all', label: 'All', count: null },
			{ key: 'tag:coalition', label: 'Coalition', count: 0 },
		]);
		expect(chipsFor(rows, [], 'official')).toEqual([
			{ key: 'all', label: 'All', count: null },
			{ key: 'official', label: 'Official', count: 0 },
		]);
	});

	it('filters by one chip; Official takes both official labels and not on record', () => {
		const ids = (key: string) => filterEntries(rows, key).map((item) => item.id);
		expect(ids('all')).toEqual(['a', 'b', 'c']);
		expect(ids('official')).toEqual(['a', 'b']);
		expect(ids('tag:coalition')).toEqual(['b']);
	});
});

describe('one Official chip (NEWS-326)', () => {
	it('folds a tag named or slugged official into the Official chip, which matches the label or the tag', () => {
		const rows = [
			row('label', { label: 'official' }),
			row('slug', { tags: [{ slug: 'official', name: 'official' }] }),
			row('name', { tags: [{ slug: 'gov-statements', name: '#Official' }] }),
			row('both', { label: 'official_ruling', tags: [{ slug: 'official', name: 'official' }] }),
			row('other', { tags: [{ slug: 'knesset', name: 'knesset' }] }),
		];
		expect(chipsFor(rows, rows, 'all')).toEqual([
			{ key: 'all', label: 'All', count: null },
			{ key: 'tag:knesset', label: 'Knesset', count: 1 },
			{ key: 'official', label: 'Official', count: 4 },
		]);
		expect(filterEntries(rows, 'official').map((item) => item.id)).toEqual(['label', 'slug', 'name', 'both']);
	});
});

describe('nextLoadCount (NEWS-326)', () => {
	const tagged = { slug: 'knesset', name: 'knesset' };
	// e0..e29; only e14 and e27 carry the tag.
	const rows = Array.from({ length: 30 }, (_, index) =>
		row(`e${index}`, { tags: index === 14 || index === 27 ? [tagged] : [] }),
	);

	it('loads 10 more under All', () => {
		expect(nextLoadCount(rows, 10, 'all')).toBe(20);
		expect(nextLoadCount(rows, 25, 'all')).toBe(30);
	});

	it('under a chip, loads 10 more and keeps going until one more entry matches', () => {
		expect(nextLoadCount(rows, 10, 'tag:knesset')).toBe(20);
		expect(nextLoadCount(rows, 15, 'tag:knesset')).toBe(28);
	});

	it('loads the rest when no entry below matches', () => {
		expect(nextLoadCount(rows, 28, 'tag:knesset')).toBe(30);
		expect(nextLoadCount(rows, 10, 'official')).toBe(30);
	});

	it('counts entries, not removal lines', () => {
		const stub = { id: 'gone', removed: true, text: 'Removed on 2026-11-01: x' };
		const mixed = [row('a'), stub, row('b'), row('c', { tags: [tagged] })];
		expect(nextLoadCount(mixed, 1, 'tag:knesset')).toBe(4);
	});
});

describe('dividerIndex', () => {
	const isNew = (item: FilterEntry) => item.id.startsWith('n');

	it('sits only between a visible new entry and a visible older one', () => {
		expect(dividerIndex([row('n1'), row('n2'), row('o1')], isNew)).toBe(1);
		expect(dividerIndex([row('n1'), row('n2')], isNew)).toBeNull();
		expect(dividerIndex([row('o1'), row('o2')], isNew)).toBeNull();
		expect(dividerIndex([], isNew)).toBeNull();
	});
});

describe('footerText', () => {
	const now = new Date('2026-11-26T12:00:00.000Z');
	const hidden = [
		row('x', { occurredAt: '2026-11-03T00:00:00.000Z' }),
		row('y', { occurredAt: '2026-10-27T00:00:00.000Z' }),
	];

	it('names the earlier entries with the dates of the hidden ones, oldest first', () => {
		expect(footerText(10, 12, hidden, 'count, certification fight', { now, locale: 'en-US' })).toBe(
			'Showing 10 of 12 entries · earlier: count, certification fight (Oct 27–Nov 3)',
		);
	});

	it('drops the colon without a summary', () => {
		for (const summary of [null, '  ']) {
			expect(footerText(10, 12, hidden, summary, { now, locale: 'en-US' })).toBe(
				'Showing 10 of 12 entries · earlier (Oct 27–Nov 3)',
			);
		}
	});

	it('writes one date when the hidden entries share it, and a year that is not this one', () => {
		const same = [row('x', { occurredAt: '2025-11-03T09:00:00.000Z' }), row('y', { occurredAt: '2025-11-03T01:00:00.000Z' })];
		expect(footerText(10, 12, same, null, { now, locale: 'en-US' })).toBe(
			'Showing 10 of 12 entries · earlier (Nov 3, 2025)',
		);
	});

	it('counts matching entries under a chip (NEWS-326)', () => {
		expect(footerText(3, 7, hidden, null, { now, locale: 'en-US', matching: true })).toBe(
			'Showing 3 of 7 matching entries · earlier (Oct 27–Nov 3)',
		);
	});

	it('reads a timed entry in the reader zone', () => {
		const timed = [row('x', { occurredAt: '2026-11-04T02:00:00.000Z', precision: 'time' })];
		expect(footerText(10, 11, timed, null, { now, locale: 'en-US', timeZone: 'America/New_York' })).toBe(
			'Showing 10 of 11 entries · earlier (Nov 3)',
		);
	});
});

describe('firstViewCount with a smaller first page (NEWS-382)', () => {
	const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }));
	it('uses the page size it is given, still covering every new row and one read row', () => {
		expect(firstViewCount(rows(12), new Set(), null, 5)).toBe(5);
		expect(firstViewCount(rows(12), new Set(['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6']), null, 5)).toBe(8);
		expect(firstViewCount(rows(3), new Set(), null, 5)).toBe(3);
	});
});
