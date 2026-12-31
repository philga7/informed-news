import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StoryTimeline, { type Timeline } from './StoryTimeline.svelte';
import { readStoryRail, type StoryCheck, type StoryRail as Rail } from './storyRail';

vi.mock('$app/navigation', () => ({ goto: vi.fn(), replaceState: vi.fn() }));

const ID = 'story-1';
const empty: Rail = { seats: [], dates: [], sources: { groups: [], note: null }, related: [] };
const at = { occurredAt: '2026-12-30T00:00:00.000Z', precision: 'day' as const };

const check: StoryCheck = {
	lastCheckedAt: '2026-12-31T02:20:00.000Z',
	nextCheckAt: '2026-12-31T14:00:00.000Z',
	recorded: { searches: 6, entriesAdded: 3, sites: ['reuters.com', 'axios.com', 'cnn.com', 'usatoday.com', 'iranintl.com', 'a.com', 'b.com'] },
	line: {
		text: 'The US is weighing strikes. No decision is announced.',
		label: 'reported',
		entries: [
			{ id: 'e1', ...at, headline: 'Cabinet meets', label: 'official', outlets: ['Reuters', 'Axios'] },
			{ id: 'e2', ...at, headline: 'Carrier struck', label: 'reported', outlets: [] },
		],
	},
	labels: [{ label: 'official', count: 1 }, { label: 'reported', count: 9 }],
};

const timeline = (over: Partial<Timeline> = {}): Timeline => ({
	id: ID, role: 'hub', status: 'active', title: 'Strait', nowSummary: 'Open to escorts.', nowUpdatedAt: null, cadence: null,
	hubId: null, hubTitle: null, categories: [], private: false, hasAccount: false, followState: null, readUpTo: null,
	lastOpenedAt: null, unchangedNote: null, earlierSummary: null, entries: [], ...over,
});

const draw = (over: Partial<StoryCheck> = {}, story: Partial<Timeline> = {}) =>
	render(StoryTimeline, { props: { timeline: timeline(story), highlightId: null, rail: { ...empty, check: { ...check, ...over } } } });

const box = () => document.querySelector('.now-box') as HTMLElement;
const button = () => screen.getByRole('button', { name: /How we know/ });
async function openDrawer(): Promise<HTMLElement> {
	await fireEvent.click(button());
	return screen.getByRole('region', { name: 'How we know' });
}

// The zone is the machine's, so times are matched by their minutes and never by their hour.
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-12-31T04:00:00.000Z') });
});
afterEach(() => vi.useRealTimers());

describe('the top of the NOW box (NEWS-523)', () => {
	it('says where the story stands, with its label and both check times, above the NOW text', () => {
		draw();
		expect(box()).toHaveTextContent(
			/^The US is weighing strikes\. No decision is announced\. REPORTED Checked \w{3} \d+:20 [AP]M.* · next \w{3} \d+:00 [AP]M.* How we know ▾.*NOW Open to escorts\./,
		);
	});

	it('opens in place with what the line rests on, the last check and the label counts', async () => {
		draw();
		expect(button()).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByRole('region', { name: 'How we know' })).toBeNull();
		const drawer = await openDrawer();
		expect(button()).toHaveAttribute('aria-expanded', 'true');
		expect(button()).toHaveAttribute('aria-controls', drawer.id);
		const rests = within(drawer).getAllByRole('listitem');
		expect(rests.map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			'Cabinet meets OFFICIAL Reuters, Axios Dec 30 ↓',
			'Carrier struck REPORTED Dec 30 ↓',
		]);
		expect(within(rests[0]).getByRole('link', { name: 'Entry from Dec 30: Cabinet meets' })).toHaveAttribute('href', `/shell/story/${ID}?entry=e1`);
		expect(drawer).toHaveTextContent('Reported rests on two or more independent outlets');
		expect(drawer).toHaveTextContent('The line takes the weakest label among its entries.');
		expect(drawer).toHaveTextContent(/\w{3} Dec 3\d, \d+:20 [AP]M.*\. Searched the web 6 times and added 3 entries\./);
		expect(drawer).toHaveTextContent('Results came from reuters.com, axios.com, cnn.com, usatoday.com, iranintl.com and 2 other sites.');
		expect(drawer).toHaveTextContent('Labels on the 10 newest entries OFFICIAL 1 REPORTED 9');
		expect(within(drawer).getByRole('link', { name: /How labels are set/ })).toHaveAttribute('href', '/how-it-works#labels');
		await fireEvent.click(button());
		expect(screen.queryByRole('region', { name: 'How we know' })).toBeNull();
	});

	it('a check an hour past due reads as late', () => {
		vi.setSystemTime(new Date('2026-12-31T15:00:00.000Z'));
		draw();
		expect(box()).toHaveTextContent(
			/^As of Dec 3\d: The US is weighing.*Check late · last checked \w{3} Dec 3\d, \d+:20 [AP]M.* · was due \w{3} \d+:00 [AP]M \S+ How we know/,
		);
		expect(box().querySelector('.late')).not.toBeNull();
	});

	it('a page left open past that says to reload, not that the check is late', async () => {
		draw();
		vi.setSystemTime(new Date('2026-12-31T14:30:00.000Z'));
		vi.advanceTimersByTime(60_000);
		await tick();
		expect(box()).toHaveTextContent(/Checked .* · due \w{3} \d+:00/);
		vi.setSystemTime(new Date('2026-12-31T15:00:00.000Z'));
		vi.advanceTimersByTime(60_000);
		await tick();
		expect(box()).toHaveTextContent(
			/^As of Dec 3\d: The US is weighing.*Last checked \w{3} Dec 3\d, \d+:20 [AP]M.* · was due \w{3} \d+:00.*, reload for the latest/,
		);
		expect(box()).not.toHaveTextContent('Check late');
		expect(box().querySelector('.late')).not.toBeNull();
	});

	it('a time more than six days off carries its date', () => {
		draw({ nextCheckAt: '2027-01-12T14:00:00.000Z' });
		expect(box()).toHaveTextContent(/next \w{3} Jan 12, 2027, \d+:00/);
	});

	it('says when the last check found nothing new', async () => {
		draw({ recorded: { searches: 1, entriesAdded: 0, sites: ['reuters.com'] } });
		expect(box()).toHaveTextContent(/Checked [^,]*, nothing new · next/);
		const drawer = await openDrawer();
		expect(drawer).toHaveTextContent('Searched the web once and added no entries. Results came from reuters.com.');
	});

	it('a check that recorded nothing says so and has no line, and the labels stay', async () => {
		draw({ recorded: null, line: null });
		expect(box()).toHaveTextContent(/^Checked \w{3} \d+:20/);
		const drawer = await openDrawer();
		expect(drawer).toHaveTextContent('What it looked at was not recorded.');
		expect(drawer).not.toHaveTextContent('rests on');
		expect(drawer).toHaveTextContent('Labels on the 10 newest entries');
	});

	it('a story never checked says so, with no time made up', async () => {
		draw({ lastCheckedAt: null, nextCheckAt: null, recorded: null, line: null, labels: [] }, { nowSummary: null });
		expect(box()).toHaveTextContent(/^No checks recorded for this story How we know/);
		expect(box().querySelector('hr')).toBeNull();
		expect(await openDrawer()).toHaveTextContent(/^The last check No check of this story is recorded\. How labels are set ›$/);
	});

	it('a closed story keeps its box as it was', () => {
		draw({}, { status: 'closed', closedAt: '2026-12-30T14:00:00.000Z' });
		expect(screen.queryByRole('button', { name: /How we know/ })).toBeNull();
	});
});

describe('reading the check from the rail (NEWS-523)', () => {
	const read = (value: unknown) => readStoryRail({ ok: true, ...empty, check: value })?.check;

	it('takes what the server sends, and an older server that sends none', () => {
		expect(read(check)).toEqual(check);
		expect(read(undefined)).toBeNull();
	});

	it('leaves out a line it can not draw whole, and never calls a time it can not read "never"', () => {
		const [first] = check.line!.entries;
		expect(read({ ...check, line: { ...check.line, entries: [first, { id: 'x' }] } })?.line).toBeNull();
		expect(read({ ...check, line: { ...check.line, entries: [] } })?.line).toBeNull();
		expect(read({ ...check, lastCheckedAt: 'soon' })).toBeNull();
	});
});
