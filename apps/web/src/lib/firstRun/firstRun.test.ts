import { describe, expect, it } from 'vitest';
import type { DashboardStory } from '$lib/dashboard/DevelopingList.svelte';
import {
	branchCount,
	categoryFilters,
	followButtonCount,
	inCategory,
	pickableStories,
	readSkipped,
	showsPicker,
	SKIP_KEY,
	type PickerInput,
} from './firstRun';

function story(id: string, over: Partial<DashboardStory> = {}): DashboardStory {
	return {
		id,
		title: id,
		role: 'hub',
		status: 'developing',
		nowSummary: null,
		latestEntryAt: '2026-12-01T10:00:00Z',
		latestEntryPrecision: 'time',
		newCount: 0,
		readUpTo: null,
		categories: [],
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
		...over,
	};
}

function input(over: Partial<PickerInput> = {}): PickerInput {
	return {
		hasAccount: true,
		admin: false,
		developing: [story('a')],
		quiet: [],
		hidden: [],
		cfpReadUpTo: null,
		topicStates: new Map(),
		skipped: false,
		...over,
	};
}

describe('showsPicker', () => {
	it('shows for an account that follows nothing, has no read place and no topic state', () => {
		expect(showsPicker(input())).toBe(true);
	});

	it('never shows to the operator', () => {
		expect(showsPicker(input({ admin: true }))).toBe(false);
	});

	it('never shows without an account', () => {
		expect(showsPicker(input({ hasAccount: false }))).toBe(false);
	});

	it('does not show once a story is followed, in Developing or Quiet', () => {
		expect(showsPicker(input({ developing: [story('a', { followState: 'follow' })] }))).toBe(false);
		expect(showsPicker(input({ quiet: [story('b', { followState: 'follow' })] }))).toBe(false);
	});

	it('does not show when any story has a read place', () => {
		expect(showsPicker(input({ developing: [story('a', { readUpTo: '2026-12-01T09:00:00Z' })] }))).toBe(false);
	});

	it('does not show when the CFP block has a read place', () => {
		expect(showsPicker(input({ cfpReadUpTo: '2026-12-01T09:00:00Z' }))).toBe(false);
	});

	it('does not show once a topic is followed or hidden', () => {
		expect(showsPicker(input({ topicStates: new Map([['t1', 'follow']]) }))).toBe(false);
		expect(showsPicker(input({ topicStates: new Map([['t1', 'hide']]) }))).toBe(false);
	});

	it('does not show once a story is hidden', () => {
		expect(showsPicker(input({ hidden: [{ id: 'h', title: 'h' }] }))).toBe(false);
	});

	it('does not show when the topic states could not be read', () => {
		expect(showsPicker(input({ topicStates: null }))).toBe(false);
	});

	it('does not show after Skip for now, or with nothing to offer', () => {
		expect(showsPicker(input({ skipped: true }))).toBe(false);
		expect(showsPicker(input({ developing: [] }))).toBe(false);
		expect(showsPicker(input({ developing: [story('p', { private: true })] }))).toBe(false);
	});
});

describe('pickableStories', () => {
	it('lists shared open hubs, newest update first', () => {
		const rows = pickableStories(
			[
				story('old', { latestEntryAt: '2026-11-01T00:00:00Z' }),
				story('branch', { role: 'branch', hubId: 'new' }),
				story('mine', { private: true }),
			],
			[story('new', { latestEntryAt: '2026-12-05T00:00:00Z' }), story('none', { latestEntryAt: null })],
		);
		expect(rows.map((row) => row.id)).toEqual(['new', 'old', 'none']);
	});

	it('counts the branches of a hub', () => {
		const all = [story('h'), story('b1', { role: 'branch', hubId: 'h' }), story('b2', { role: 'branch', hubId: 'x' })];
		expect(branchCount('h', all)).toBe(1);
	});
});

describe('categories', () => {
	const rows = [
		story('a', { categories: [{ id: 'me', name: 'Middle East' }] }),
		story('b', { categories: [{ id: 'el', name: 'Elections' }, { id: 'me', name: 'Middle East' }] }),
	];
	it('counts each category and filters by it', () => {
		expect(categoryFilters(rows)).toEqual([
			{ id: 'me', name: 'Middle East', count: 2 },
			{ id: 'el', name: 'Elections', count: 1 },
		]);
		expect(inCategory(rows, 'el').map((row) => row.id)).toEqual(['b']);
		expect(inCategory(rows, null)).toHaveLength(2);
	});
});

describe('small helpers', () => {
	it('reads the skip flag', () => {
		expect(readSkipped({ getItem: (key) => (key === SKIP_KEY ? 'true' : null) })).toBe(true);
		expect(readSkipped({ getItem: () => null })).toBe(false);
		expect(readSkipped(null)).toBe(false);
	});

	it('counts stories, or topics when only topics are picked', () => {
		expect(followButtonCount(2, 1)).toBe(2);
		expect(followButtonCount(0, 3)).toBe(3);
	});
});
