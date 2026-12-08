import { describe, expect, it } from 'vitest';
import type { DashboardStory } from '$lib/dashboard/DevelopingList.svelte';
import { categoryFromSearch, filterStories, storiesHref, STATUS_FILTERS, withNewsCount } from './storyFilters';

function row(id: string, partial: Partial<DashboardStory> = {}): DashboardStory {
	return {
		id,
		title: id,
		role: 'hub',
		status: 'developing',
		nowSummary: null,
		latestEntryAt: null,
		latestEntryPrecision: null,
		newCount: 0,
		readUpTo: null,
		categories: [],
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
		...partial,
	};
}

const rows = [
	row('a', { status: 'developing', newCount: 2, categories: [{ id: 'el', name: 'Elections' }] }),
	row('b', { status: 'active', newCount: 1, categories: [{ id: 'me', name: 'Middle East' }] }),
	row('c', { status: 'stalled', categories: [{ id: 'el', name: 'Elections' }] }),
	row('d', { status: 'waiting', role: 'branch', hubId: 'b', hubTitle: 'b' }),
];

describe('Stories filters (NEWS-341)', () => {
	it('keeps the server order with no filter on', () => {
		expect(filterStories(rows, { categoryId: null, status: null, onlyWithNews: false }).map((r) => r.id)).toEqual([
			'a',
			'b',
			'c',
			'd',
		]);
	});

	it('filters by category, status and news, together', () => {
		const ids = (filters: Parameters<typeof filterStories>[1]) => filterStories(rows, filters).map((r) => r.id);
		expect(ids({ categoryId: 'el', status: null, onlyWithNews: false })).toEqual(['a', 'c']);
		expect(ids({ categoryId: null, status: 'waiting', onlyWithNews: false })).toEqual(['d']);
		expect(ids({ categoryId: null, status: null, onlyWithNews: true })).toEqual(['a', 'b']);
		expect(ids({ categoryId: 'el', status: 'developing', onlyWithNews: true })).toEqual(['a']);
		expect(ids({ categoryId: 'me', status: 'stalled', onlyWithNews: false })).toEqual([]);
	});

	it('offers the four statuses and no ended status', () => {
		expect(STATUS_FILTERS.map((s) => s.label)).toEqual(['Developing', 'Active', 'Stalled', 'Waiting']);
	});

	it('counts the stories with news', () => {
		expect(withNewsCount(rows)).toBe(2);
	});

	it('reads ?category= only when it names a known category', () => {
		const categories = [{ id: 'el', name: 'Elections', count: 2 }];
		expect(categoryFromSearch('?category=el', categories)).toBe('el');
		expect(categoryFromSearch('?category=nope', categories)).toBeNull();
		expect(categoryFromSearch('', categories)).toBeNull();
	});

	it('links a category to the Stories page with it chosen', () => {
		expect(storiesHref('el')).toBe('/shell/stories?category=el');
		expect(storiesHref('a b/c')).toBe('/shell/stories?category=a%20b%2Fc');
		expect(storiesHref(null)).toBe('/shell/stories');
	});
});

describe('Stories filters: Mine (NEWS-343)', () => {
	it('keeps only the rows marked mine, and composes with the other filters', () => {
		const rows = [
			{ ...row('a'), private: true, mine: true, newCount: 1 },
			{ ...row('b'), private: true, mine: false },
			{ ...row('c'), mine: true },
		];
		expect(filterStories(rows, { categoryId: null, status: null, onlyWithNews: false, mine: true }).map((r) => r.id)).toEqual(['a', 'c']);
		expect(filterStories(rows, { categoryId: null, status: null, onlyWithNews: true, mine: true }).map((r) => r.id)).toEqual(['a']);
		expect(filterStories(rows, { categoryId: null, status: null, onlyWithNews: false }).length).toBe(3);
	});
});
