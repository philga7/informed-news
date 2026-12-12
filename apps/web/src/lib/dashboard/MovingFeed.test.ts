import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BreakingItem } from './breakingItem';
import type { DashboardStory } from './DevelopingList.svelte';
import { entryLabelChip } from './entryLabels';
import MovingFeed from './MovingFeed.svelte';

/** Wed 2 Dec 2026, 3:00:30 PM local. Times are built from local fields, so no zone matters. */
const NOW = new Date(2026, 11, 2, 15, 0, 30, 0);

function local(dayOffset: number, hour: number, minute = 0): string {
	return new Date(2026, 11, 2 + dayOffset, hour, minute, 0, 0).toISOString();
}

function item(id: string, partial: Partial<BreakingItem> = {}): BreakingItem {
	return {
		id,
		occurredAt: local(0, 9),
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

function story(id: string, partial: Partial<DashboardStory> = {}): DashboardStory {
	return {
		id,
		title: `Story ${id}`,
		role: 'hub',
		status: 'developing',
		nowSummary: null,
		latestEntryAt: local(0, 12),
		latestEntryPrecision: 'time',
		newCount: 2,
		readUpTo: null,
		categories: [],
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
		...partial,
	};
}

function renderFeed(breaking: BreakingItem[], developing: DashboardStory[] = []) {
	return render(MovingFeed, { props: { breaking, developing } });
}

const rows = (): HTMLElement[] => screen.queryAllByRole('listitem');

beforeEach(() => {
	vi.useFakeTimers({
		toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
		shouldAdvanceTime: true,
	});
	vi.setSystemTime(NOW);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('MovingFeed heading and empty state (NEWS-383)', () => {
	it('has the heading and says nothing yet with no rows', () => {
		renderFeed([], [story('quiet', { newCount: 0 })]);
		expect(screen.getByRole('heading', { name: "What's moving" })).toBeVisible();
		expect(screen.getByText('nothing yet')).toBeVisible();
		expect(rows()).toHaveLength(0);
	});
});

describe('MovingFeed rows (NEWS-383)', () => {
	it('draws a Breaking row: relative time beside the clock, kind, headline link, chip and source', () => {
		renderFeed([
			item('a', {
				occurredAt: local(0, 14),
				headline: 'Missile test',
				label: 'official',
				sourceName: 'Reuters',
				via: 'CFP',
				url: 'https://example.com/x',
				storyId: 's1',
				entryId: 'e1',
			}),
		]);
		const r = within(rows()[0]);
		expect(rows()[0]).toHaveAttribute('data-kind', 'breaking');
		expect(r.getByText('1 h ago')).toBeVisible();
		expect(r.getByText('2:00 PM')).toBeVisible();
		expect(r.getByText('Breaking')).toBeVisible();
		expect(r.getByRole('link', { name: 'Missile test' })).toHaveAttribute('href', '/shell/story/s1?entry=e1');
		expect(r.getByText(entryLabelChip('official').text)).toBeVisible();
		expect(r.getByRole('link', { name: 'Reuters' })).toHaveAttribute('href', 'https://example.com/x');
		expect(rows()[0].textContent).toContain('via CFP');
		expect(r.queryByText('Private')).not.toBeInTheDocument();
	});

	it('draws a story row: status, +N new, title link, NOW line, entry time and read up to', () => {
		renderFeed(
			[],
			[
				story('s1', {
					title: 'Iran talks',
					status: 'active',
					newCount: 3,
					nowSummary: 'Talks resume in Doha.',
					latestEntryAt: local(0, 12, 30),
					readUpTo: local(-1, 22),
				}),
			],
		);
		const row = rows()[0];
		const r = within(row);
		expect(row).toHaveAttribute('data-kind', 'story');
		expect(r.getByText('Active')).toBeVisible();
		expect(r.getByText('+3 new')).toBeVisible();
		expect(r.getByRole('link', { name: 'Iran talks' })).toHaveAttribute('href', '/shell/story/s1');
		expect(row.textContent).toContain('NOW Talks resume in Doha.');
		expect(r.getByText('2 h ago')).toBeVisible();
		expect(r.getByText('12:30 PM')).toBeVisible();
		expect(r.getByText(/^read up to \w{3} 10:00 PM$/)).toBeVisible();
	});

	it('names the hub on a branch story row (Phil, Dec 12)', () => {
		renderFeed([], [story('br', { role: 'branch', hubTitle: 'Iran-US-Israel war', hubId: 'hub1' })]);
		const row = rows()[0];
		expect(within(row).getByText('Branch')).toBeVisible();
		expect(row.textContent).toContain('↳ part of Iran-US-Israel war');
	});

	it('gives a day-only story its date label and no "ago"', () => {
		renderFeed(
			[],
			[story('day', { latestEntryAt: new Date(Date.UTC(2026, 11, 1)).toISOString(), latestEntryPrecision: 'day' })],
		);
		expect(within(rows()[0]).getByText('Dec 1')).toBeVisible();
		expect(rows()[0].textContent).not.toMatch(/ago|just now/);
	});

	it('keeps the Private mark and the operator removal line', () => {
		const removed = { ...item('gone'), removed: { text: 'Removed on Dec 2: duplicate' } } as BreakingItem;
		renderFeed([item('p', { private: true, occurredAt: local(0, 13) }), removed], [story('mine', { private: true })]);
		expect(screen.getAllByText('Private')).toHaveLength(2);
		expect(screen.getByText('Removed on Dec 2: duplicate')).toBeVisible();
	});

	it('shows the operator removal line on a removed story row', () => {
		const gone = { ...story('gone'), removed: { text: 'Removed on Dec 2: wrong story' } } as DashboardStory;
		renderFeed([], [gone]);
		expect(within(rows()[0]).getByText('Removed on Dec 2: wrong story')).toBeVisible();
	});

	it('merges both kinds newest first and leaves out items dated after now', () => {
		renderFeed(
			[item('b-old', { occurredAt: local(0, 9) }), item('b-new', { occurredAt: local(0, 14) }), item('b-soon', { occurredAt: local(0, 15, 30) })],
			[story('s1', { latestEntryAt: local(0, 12) })],
		);
		expect(rows().map((row) => row.dataset.key)).toEqual(['b:b-new', 's:s1', 'b:b-old']);
	});
});

describe('MovingFeed times tick after mount (NEWS-383, NEWS-372)', () => {
	it('swaps the relative text once a minute without replacing the row', async () => {
		renderFeed([item('a', { occurredAt: local(0, 14, 58) })]);
		const row = rows()[0];
		expect(within(row).getByText('2 min ago')).toBeVisible();
		await vi.advanceTimersByTimeAsync(30_000);
		expect(within(row).getByText('3 min ago')).toBeVisible();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(within(row).getByText('4 min ago')).toBeVisible();
		// The same element: a tick swaps text and never redraws the row.
		expect(rows()[0]).toBe(row);
	});

	it('shows an item once its time comes', async () => {
		renderFeed([item('soon', { occurredAt: local(0, 15, 1) })]);
		expect(rows()).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(rows()).toHaveLength(1);
		expect(within(rows()[0]).getByText('just now')).toBeVisible();
	});

	it('stops ticking after unmount', async () => {
		const { unmount } = renderFeed([item('a', { occurredAt: local(0, 14) })]);
		unmount();
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe('MovingFeed Show all (NEWS-383)', () => {
	it('shows 8 rows, then Show all and Show fewer', async () => {
		const items = Array.from({ length: 11 }, (_, i) => item(`b${i}`, { occurredAt: local(0, 14, 50 - i) }));
		renderFeed(items);
		expect(rows()).toHaveLength(8);
		const more = screen.getByRole('button', { name: '3 more · Show all' });
		expect(more).toHaveAttribute('aria-expanded', 'false');
		expect(document.getElementById(more.getAttribute('aria-controls') ?? '')).toBe(screen.getByRole('list'));
		await fireEvent.click(more);
		expect(rows()).toHaveLength(11);
		expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
		await fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
		expect(rows()).toHaveLength(8);
	});

	it('starts folded again after the list drops to 8 rows and grows back', async () => {
		const items = Array.from({ length: 11 }, (_, i) => item(`b${i}`, { occurredAt: local(0, 14, 50 - i) }));
		const { rerender } = renderFeed(items);
		await fireEvent.click(screen.getByRole('button', { name: '3 more · Show all' }));
		await rerender({ breaking: items.slice(0, 8), developing: [] });
		await rerender({ breaking: items, developing: [] });
		expect(rows()).toHaveLength(8);
		expect(screen.getByRole('button', { name: '3 more · Show all' })).toHaveAttribute('aria-expanded', 'false');
	});

	it('has no Show all at 8 rows or fewer', () => {
		renderFeed(Array.from({ length: 8 }, (_, i) => item(`b${i}`, { occurredAt: local(0, 14, 50 - i) })));
		expect(rows()).toHaveLength(8);
		expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
	});
});

describe('MovingFeed labels a new list against the time it arrived', () => {
	it('relabels on a new list before any minute tick', async () => {
		const at = local(0, 14, 58);
		const { rerender } = renderFeed([item('a', { occurredAt: at })]);
		expect(within(rows()[0]).getByText('2 min ago')).toBeVisible();
		// The clock moves on, but no timer has fired yet.
		vi.setSystemTime(NOW.getTime() + 40_000);
		await rerender({ breaking: [item('a', { occurredAt: at })], developing: [] });
		expect(within(rows()[0]).getByText('3 min ago')).toBeVisible();
	});

	it('catches up when a hidden tab is shown again', async () => {
		renderFeed([item('a', { occurredAt: local(0, 14, 58) })]);
		vi.setSystemTime(NOW.getTime() + 40_000);
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(0);
		expect(within(rows()[0]).getByText('3 min ago')).toBeVisible();
	});
});

describe('live push: new rows wait behind "N new" (NEWS-384)', () => {
	const first = () => [
		item('a', { occurredAt: local(0, 14), storyId: 'sa' }),
		item('b', { occurredAt: local(0, 13), storyId: 'sb' }),
	];

	it('holds pushed new rows behind the pill, then a tap puts them in at the top', async () => {
		const { rerender } = renderFeed(first());
		const a = rows()[0];
		await rerender({
			breaking: [item('new', { occurredAt: local(0, 14, 30), storyId: 'sn' }), ...first()],
			developing: [],
			pushed: true,
		});
		expect(rows().map((row) => row.dataset.key)).toEqual(['b:a', 'b:b']);
		expect(rows()[0]).toBe(a);
		const pill = screen.getByRole('button', { name: 'Show 1 new row' });
		await fireEvent.click(pill);
		expect(rows().map((row) => row.dataset.key)).toEqual(['b:new', 'b:a', 'b:b']);
		expect(rows()[0]).toHaveClass('fresh');
		expect(screen.queryByRole('button', { name: /^Show \d+ new row/ })).not.toBeInTheDocument();
		// Focus stays with the reader: on the first row the tap put in.
		expect(document.activeElement).toBe(within(rows()[0]).getByRole('link', { name: 'Headline new' }));
	});

	it('puts new rows straight in when the read was not a push', async () => {
		const { rerender } = renderFeed(first());
		await rerender({ breaking: [item('new', { occurredAt: local(0, 14, 30) }), ...first()], developing: [], pushed: false });
		expect(rows().map((row) => row.dataset.key)).toEqual(['b:new', 'b:a', 'b:b']);
		expect(screen.queryByRole('button', { name: /^Show \d+ new row/ })).not.toBeInTheDocument();
	});

	it('keeps a shown story in its place with its count updated in place, and counts it in the pill', async () => {
		const s = (count: number, hour: number) => story('s1', { newCount: count, latestEntryAt: local(0, hour) });
		const { rerender } = renderFeed([item('a', { occurredAt: local(0, 14) })], [s(2, 12)]);
		const row = rows()[1];
		await rerender({ breaking: [item('a', { occurredAt: local(0, 14) })], developing: [s(3, 14, )].map((x) => ({ ...x, latestEntryAt: local(0, 14, 45) })), pushed: true });
		expect(rows().map((r) => r.dataset.key)).toEqual(['b:a', 's:s1']);
		expect(rows()[1]).toBe(row);
		const count = within(row).getByText('+3 new');
		expect(count).toHaveClass('bumped');
		expect(screen.getByRole('button', { name: 'Show 1 new row' })).toBeVisible();
		await vi.advanceTimersByTimeAsync(600);
		expect(count).not.toHaveClass('bumped');
		await fireEvent.click(screen.getByRole('button', { name: 'Show 1 new row' }));
		expect(rows().map((r) => r.dataset.key)).toEqual(['s:s1', 'b:a']);
	});

	it('does not take away a row that has the focus', async () => {
		const { rerender } = renderFeed(first());
		within(rows()[1]).getByRole('link', { name: 'Headline b' }).focus();
		await rerender({ breaking: [first()[0]], developing: [], pushed: true });
		expect(rows().map((row) => row.dataset.key)).toEqual(['b:a', 'b:b']);
		// A read that is not a push applies the server's list.
		await rerender({ breaking: [first()[0]], developing: [], pushed: false });
		expect(rows().map((row) => row.dataset.key)).toEqual(['b:a']);
	});
});
