import { describe, expect, it } from 'vitest';
import type { BreakingItem } from './breakingItem';
import type { DashboardStory } from './DevelopingList.svelte';
import { movingRows } from './movingFeed';
import { relativePhrase } from './relativeTime';

/** Wed 2 Dec 2026, 3 PM UTC. */
const NOW = Date.UTC(2026, 11, 2, 15, 0, 0);
const at = (hoursAgo: number): string => new Date(NOW - hoursAgo * 3_600_000).toISOString();

function breaking(id: string, hoursAgo: number, partial: Partial<BreakingItem> = {}): BreakingItem {
	return {
		id,
		occurredAt: at(hoursAgo),
		headline: `Headline ${id}`,
		label: 'reported',
		sourceName: null,
		via: null,
		url: null,
		storyId: null,
		entryId: null,
		private: false,
		...partial,
	};
}

function story(id: string, hoursAgo: number | null, partial: Partial<DashboardStory> = {}): DashboardStory {
	return {
		id,
		title: `Story ${id}`,
		role: 'hub',
		status: 'developing',
		nowSummary: null,
		latestEntryAt: hoursAgo === null ? null : at(hoursAgo),
		latestEntryPrecision: hoursAgo === null ? null : 'time',
		newCount: 1,
		readUpTo: null,
		categories: [],
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
		...partial,
	};
}

const ids = (rows: ReturnType<typeof movingRows>): string[] => rows.map((row) => row.key);

describe('movingRows (NEWS-383)', () => {
	it('merges Breaking items and stories with news, newest first', () => {
		const rows = movingRows(
			[breaking('b1', 1), breaking('b2', 5), breaking('b3', 10)],
			[story('s1', 1), story('s2', 13), story('s3', 3)],
			NOW,
		);
		// A tie puts the Breaking item first.
		expect(ids(rows)).toEqual(['b:b1', 's:s1', 's:s3', 'b:b2', 'b:b3', 's:s2']);
	});

	it('leaves out stories with no news', () => {
		const rows = movingRows([], [story('s1', 1, { newCount: 0 }), story('s2', 2)], NOW);
		expect(ids(rows)).toEqual(['s:s2']);
	});

	it('sorts by time, not by the order served', () => {
		const rows = movingRows([breaking('old', 20), breaking('new', 2)], [], NOW);
		expect(ids(rows)).toEqual(['b:new', 'b:old']);
	});

	it('leaves out an item or a story dated after now, until its time', () => {
		const rows = movingRows([breaking('soon', -0.5), breaking('b1', 1)], [story('later', -2), story('s1', 2)], NOW);
		expect(ids(rows)).toEqual(['b:b1', 's:s1']);
		const later = movingRows([breaking('soon', -0.5)], [], NOW + 31 * 60_000);
		expect(ids(later)).toEqual(['b:soon']);
	});

	it('places a day-only story by its date and puts a story with no entry time last', () => {
		const day = new Date(Date.UTC(2026, 11, 1)).toISOString();
		const rows = movingRows(
			[breaking('b1', 30)],
			[story('none', null), story('day', null, { latestEntryAt: day, latestEntryPrecision: 'day' })],
			NOW,
		);
		expect(ids(rows)).toEqual(['b:b1', 's:day', 's:none']);
	});

	it('keeps the server rules: private and operator-marked rows are passed through unchanged', () => {
		const removed = { ...breaking('gone', 1), removed: { text: 'Removed on Dec 2: duplicate' } } as BreakingItem;
		const rows = movingRows([breaking('p', 2, { private: true }), removed], [story('mine', 3, { private: true })], NOW);
		expect(rows.map((row) => (row.kind === 'breaking' ? row.item : row.story))).toEqual([
			removed,
			expect.objectContaining({ id: 'p', private: true }),
			expect.objectContaining({ id: 'mine', private: true }),
		]);
	});
});

describe('relativePhrase (the Developing wording, shared)', () => {
	it('reads just now, minutes, hours and days', () => {
		expect(relativePhrase(at(0), NOW)).toBe('just now');
		expect(relativePhrase(at(0.5), NOW)).toBe('30 min ago');
		expect(relativePhrase(at(13), NOW)).toBe('13 h ago');
		expect(relativePhrase(at(25), NOW)).toBe('1 day ago');
		expect(relativePhrase(at(73), NOW)).toBe('3 days ago');
	});
});

describe('movingRows: follow order does not leak into the feed (NEWS-405)', () => {
	it('breaks a tie between stories at the same time by title, then id, not by the list order', () => {
		// Developing now arrives followed first; the feed must not take that order on a tie.
		const followed = story('z', 2, { title: 'Zebra', followState: 'follow' });
		const plain = story('a', 2, { title: 'Apple' });
		const rows = movingRows([], [followed, plain], NOW);
		expect(rows.map((row) => row.key)).toEqual(['s:a', 's:z']);
	});
});
