import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StoryTimeline, { type Timeline } from './StoryTimeline.svelte';
import { readStoryRail, type StoryBrief, type StoryRail as Rail } from './storyRail';

vi.mock('$app/navigation', () => ({ goto: vi.fn(), replaceState: vi.fn() }));

const ID = 'story-1';
const empty: Rail = { seats: [], dates: [], sources: { groups: [], note: null }, related: [] };

const brief: StoryBrief = {
	writtenAt: '2026-12-29T10:12:00.000Z',
	points: [
		{ text: 'The strait is open.', label: 'official', entries: [{ id: 'e1', occurredAt: '2026-12-28T00:00:00.000Z', precision: 'day' }] },
		{
			text: 'The ministry says the site was empty. It has shown no evidence.',
			label: 'claim_no_evidence_shown',
			entries: [
				{ id: 'e2', occurredAt: '2026-12-24T00:00:00.000Z', precision: 'day' },
				{ id: 'e1', occurredAt: '2026-12-28T00:00:00.000Z', precision: 'day' },
			],
		},
		{ text: 'Insurers still charge a war premium.', label: 'reported', entries: [{ id: 'e2', occurredAt: '2026-12-24T00:00:00.000Z', precision: 'day' }] },
	],
	entryCount: 31,
	newerCount: 2,
};

function timeline(over: Partial<Timeline> = {}): Timeline {
	const entry = (id: string, day: string, label: 'official' | 'reported') => ({
		id,
		occurredAt: `2026-12-${day}T00:00:00.000Z`,
		occurredUntil: null,
		precision: 'day' as const,
		label,
		headline: `Headline ${id}`,
		body: null,
		changes: [],
		citations: [],
		tags: id === 'e1' ? [{ slug: 'ships', name: 'Ships' }] : [],
	});
	return {
		id: ID, role: 'hub', status: 'active', title: 'Strait', nowSummary: 'Open to escorts.', nowUpdatedAt: null, cadence: null,
		hubId: null, hubTitle: null, categories: [], private: false, hasAccount: false, followState: null, readUpTo: null,
		lastOpenedAt: null, unchangedNote: null, earlierSummary: null, entries: [entry('e1', '28', 'official'), entry('e2', '24', 'reported')],
		...over,
	};
}

const draw = (over: Partial<Timeline> = {}, shown: StoryBrief | null = brief, highlightId: string | null = null) =>
	render(StoryTimeline, { props: { timeline: timeline(over), highlightId, rail: { ...empty, brief: shown } } });

const region = () => screen.getByRole('region', { name: 'Brief' });
const originalScroll = HTMLElement.prototype.scrollIntoView;

// Dates show no year while it is the current one, so the clock stands still in 2026.
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T12:00:00.000Z') });
});

afterEach(() => {
	vi.useRealTimers();
	HTMLElement.prototype.scrollIntoView = originalScroll;
});

describe("the story's brief (NEWS-482)", () => {
	it('sits in the NOW box: each point with its label and links to its entries', () => {
		const { container } = draw();
		expect(container.querySelector('.now-box')).toContainElement(region());
		const points = within(region()).getAllByRole('listitem');
		expect(points).toHaveLength(3);
		expect(within(points[1]).getByText('CLAIM · NO EVIDENCE SHOWN')).toBeInTheDocument();
		const links = within(points[1]).getAllByRole('link');
		expect(links.map((link) => link.getAttribute('href'))).toEqual([`/shell/story/${ID}?entry=e2`, `/shell/story/${ID}?entry=e1`]);
		expect(links[0]).toHaveTextContent('Dec 24');
	});

	it('numbers the links of one point that show the same day, and no others (NEWS-542)', () => {
		const at = (id: string, day: string) => ({ id, occurredAt: `2026-12-${day}T00:00:00.000Z`, precision: 'day' as const });
		const point = (...entries: ReturnType<typeof at>[]) => ({ text: 'Point.', label: 'reported' as const, entries });
		draw({}, { ...brief, points: [point(at('a', '28'), at('b', '28')), point(at('c', '28'), at('d', '24'), at('e', '28')), point(at('f', '24'))] });
		const links = within(region()).getAllByRole('listitem').map((item) => within(item).getAllByRole('link'));
		expect(links.map((point) => point.map((link) => link.getAttribute('aria-label')))).toEqual([
			['Entry from Dec 28, 1 of 2', 'Entry from Dec 28, 2 of 2'],
			['Entry from Dec 28, 1 of 2', 'Entry from Dec 24', 'Entry from Dec 28, 2 of 2'],
			['Entry from Dec 24'],
		]);
		expect(links.flat().map((link) => link.textContent)).toEqual(['Dec 28 ↓', 'Dec 28 ↓', 'Dec 28 ↓', 'Dec 24 ↓', 'Dec 28 ↓', 'Dec 24 ↓']);
		expect(links.flat().map((link) => link.getAttribute('href'))).toEqual(
			['a', 'b', 'c', 'd', 'e', 'f'].map((id) => `/shell/story/${ID}?entry=${id}`),
		);
	});

	it('says who wrote it, from how much, when, and what is newer, with a Report link', () => {
		draw();
		expect(region()).toHaveTextContent(/Written by Claude from 31 entries · Dec 29, \d+:12 (AM|PM).* · 2 newer entries since/);
		const href = within(region()).getByRole('link', { name: 'Report' }).getAttribute('href') ?? '';
		expect(decodeURIComponent(href)).toContain(`story ${ID}, brief 2026-12-29T10:12:00.000Z`);
	});

	it('says nothing about newer entries when there are none, and one is singular', () => {
		const none = draw({}, { ...brief, newerCount: 0 });
		expect(region()).not.toHaveTextContent('newer');
		none.unmount();
		draw({}, { ...brief, newerCount: 1 });
		expect(region()).toHaveTextContent('1 newer entry since');
	});

	it('unfolds from its row on a phone', async () => {
		draw();
		const row = within(region()).getByRole('button', { name: /Brief · 3 points · Dec 29/, hidden: true });
		expect(row).toHaveAttribute('aria-expanded', 'false');
		await fireEvent.click(row);
		expect(row).toHaveAttribute('aria-expanded', 'true');
	});

	it('shows without a NOW summary, and not at all when there is none', () => {
		const noNow = draw({ nowSummary: null });
		expect(region()).toBeInTheDocument();
		expect(noNow.container.querySelector('.now-box hr')).toBeNull();
		noNow.unmount();
		draw({}, null);
		expect(screen.queryByRole('region', { name: 'Brief' })).not.toBeInTheDocument();
	});

	it('a closed story has no brief', () => {
		draw({ status: 'closed', closedAt: '2026-12-29T00:00:00.000Z' });
		expect(screen.queryByRole('region', { name: 'Brief' })).not.toBeInTheDocument();
	});

	it('a cited entry already open jumps again, and a filter that hides it is cleared', async () => {
		const jumps: (string | null)[] = [];
		HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
			jumps.push(this.getAttribute('data-entry-id'));
		};
		draw({}, brief, 'e2');
		expect(jumps).toEqual(['e2']);
		await fireEvent.click(screen.getByRole('button', { name: /ships/i }));
		expect(screen.queryByText('Headline e2')).not.toBeInTheDocument();
		const link = within(region()).getAllByRole('link', { name: /Dec 24/ })[0];
		const stayed = !(await fireEvent.click(link));
		expect(stayed).toBe(true);
		await vi.waitFor(() => expect(jumps).toEqual(['e2', 'e2']));
		expect(screen.getByText('Headline e2')).toBeInTheDocument();
	});
});

describe('reading the brief from the rail', () => {
	const read = (value: unknown) => readStoryRail({ ok: true, ...empty, brief: value })?.brief;

	it('keeps a good one, and an older server sends none', () => {
		expect(read(brief)).toEqual(brief);
		expect(read(undefined)).toBeNull();
	});

	it('drops the whole brief when any part cannot be drawn', () => {
		const [first, ...rest] = brief.points;
		expect(read({ ...brief, writtenAt: 'soon' })).toBeNull();
		expect(read({ ...brief, points: [] })).toBeNull();
		expect(read({ ...brief, points: [{ ...first, label: 'rumor' }, ...rest] })).toBeNull();
		expect(read({ ...brief, points: [{ ...first, entries: [] }, ...rest] })).toBeNull();
		expect(read({ ...brief, points: [{ ...first, entries: [{ id: 'e1' }] }, ...rest] })).toBeNull();
	});
});
