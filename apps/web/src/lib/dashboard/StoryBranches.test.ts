import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderOpen } from './openCards';
import StoryTimeline, { type Timeline } from './StoryTimeline.svelte';
import { listedBranches, readStoryRail, type RailBranch, type StoryRail as Rail } from './storyRail';

const empty: Rail = { seats: [], dates: [], sources: { groups: [], note: null }, related: [] };

const branch = (id: string, extra: Partial<RailBranch> = {}): RailBranch => ({
	id,
	title: `Branch ${id}`,
	nowSummary: null,
	status: 'active',
	updatedAt: '2026-12-20T12:00:00.000Z',
	...extra,
});

const hub = (extra: Partial<Timeline> = {}): Timeline => ({
	id: 'hub',
	role: 'hub',
	status: 'active',
	title: 'The hub',
	nowSummary: 'Now line',
	nowUpdatedAt: '2026-12-30T14:00:00.000Z',
	cadence: null,
	hubId: null,
	hubTitle: null,
	categories: [],
	private: false,
	hasAccount: true,
	followState: null,
	readUpTo: null,
	lastOpenedAt: null,
	unchangedNote: null,
	earlierSummary: null,
	entries: [],
	...extra,
});

const draw = (branches: RailBranch[], rail: Partial<Rail> = {}, timeline = hub()) =>
	renderOpen(StoryTimeline, { props: { timeline, highlightId: null, rail: { ...empty, branches, ...rail } } });
const box = () => screen.getByRole('region', { name: 'Branches' });
const rows = () => within(box()).getAllByRole('listitem');

describe("a hub's branches (NEWS-550)", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T12:00:00.000Z') });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('lists each branch with its status, a link to its page and its last update, with no entries on the hub', () => {
		draw([
			branch('a:1', { title: 'US strike decision', status: 'developing', updatedAt: '2026-12-29T12:00:00.000Z' }),
			branch('b', { title: 'Qatar talks', status: 'waiting', updatedAt: '2025-12-21T12:00:00.000Z' }),
		]);
		expect(rows()).toHaveLength(2);
		expect(within(rows()[0]!).getByText('Developing')).toBeVisible();
		expect(within(rows()[0]!).getByRole('link', { name: 'US strike decision' })).toHaveAttribute('href', '/shell/story/a%3A1');
		expect(within(rows()[0]!).getByText('updated Dec 29')).toBeVisible();
		expect(within(rows()[1]!).getByText('Waiting')).toBeVisible();
		expect(within(rows()[1]!).getByText('updated Dec 21, 2025')).toBeVisible();
		expect(within(box()).getByText('· 2')).toBeVisible();
		expect(within(box()).queryByRole('button')).not.toBeInTheDocument();
	});

	it('is closed until opened, with its count in the heading (NEWS-571)', () => {
		render(StoryTimeline, { props: { timeline: hub(), highlightId: null, rail: { ...empty, branches: [branch('a')] } } });
		expect(box().querySelector('details')).not.toHaveAttribute('open');
		expect(within(box()).getByText('· 1')).toBeVisible();
		expect(screen.getByText('Branch a')).not.toBeVisible();
	});

	it('sits after the NOW box and before Follow', () => {
		draw([branch('a')]);
		const after = (first: Element, second: Element) =>
			expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		after(screen.getByText('Now line'), box());
		after(box(), screen.getByRole('button', { name: 'Follow' }));
	});

	it('has no box or heading when there are none, or when the rail did not load', () => {
		const view = draw([]);
		expect(screen.queryByText('Branches')).not.toBeInTheDocument();
		view.unmount();
		renderOpen(StoryTimeline, { props: { timeline: hub(), highlightId: null, rail: null } });
		expect(screen.queryByText('Branches')).not.toBeInTheDocument();
	});

	it('shows five of seven, opens the rest in place, and starts folded on another story', async () => {
		const seven = Array.from({ length: 7 }, (_, i) => branch(`b${i}`));
		const view = draw(seven);
		expect(rows()).toHaveLength(5);
		await fireEvent.click(within(box()).getByRole('button', { name: 'Show all 7' }));
		expect(rows()).toHaveLength(7);
		expect(within(box()).getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
		await view.rerender({ timeline: hub({ id: 'other' }) });
		expect(rows()).toHaveLength(5);
	});

	it('leaves a Fronts panel that names a branch as it is, and still lists that branch', () => {
		draw([branch('q', { title: 'Qatar talks', nowSummary: 'Mediation stalled' })], {
			modules: [{ kind: 'fronts', id: 'm', title: 'Where things stand', rows: [{ front: 'Talks', summary: 'x', branchId: 'q' }] }],
		});
		expect(screen.getByRole('link', { name: 'Branch ›' })).toHaveAttribute('href', '/shell/story/q');
		expect(screen.getByText('Mediation stalled')).toBeVisible();
		expect(within(box()).getByRole('link', { name: 'Qatar talks' })).toBeVisible();
	});

	it('orders by newest update, undated after dated, closed last, and keeps the given order on a tie', () => {
		const order = listedBranches([
			branch('closed', { status: 'closed', updatedAt: '2026-12-30T12:00:00.000Z' }),
			branch('undated', { updatedAt: undefined }),
			branch('old', { updatedAt: '2026-12-01T12:00:00.000Z' }),
			branch('new-1'),
			branch('new-2'),
		]).map((item) => item.id);
		expect(order).toEqual(['new-1', 'new-2', 'old', 'undated', 'closed']);
	});

	it('reads status and update time leniently, and leaves out a removed branch', () => {
		const rail = readStoryRail({
			ok: true,
			...empty,
			branches: [
				{ id: 'a', title: 'A', nowSummary: null, status: 'stalled', nowUpdatedAt: '2026-12-29T12:00:00.000Z' },
				{ id: 'b', title: 'B', nowSummary: null },
				{ id: 'c', title: 'C', nowSummary: null, status: 'mystery', nowUpdatedAt: 'soon' },
				{ id: 'gone', title: 'Gone', nowSummary: null, status: 'active', removed: { text: 'Removed' } },
			],
		});
		expect(rail?.branches).toEqual([
			{ id: 'a', title: 'A', nowSummary: null, status: 'stalled', updatedAt: '2026-12-29T12:00:00.000Z' },
			{ id: 'b', title: 'B', nowSummary: null },
			{ id: 'c', title: 'C', nowSummary: null },
		]);
		draw(rail?.branches ?? []);
		expect(within(rows()[1]!).queryByText(/updated/)).not.toBeInTheDocument();
		expect(within(box()).getByRole('link', { name: 'B' })).toBeVisible();
	});
});
