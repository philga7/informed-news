/**
 * Removal stubs in the shell (NEWS-334). The shapes are the server's:
 * storyTimelineRead, storyRailRead, cfpRead and softRemove.
 * A removal line is not an entry or a CFP item: it is never NEW and never counted.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { page } from '$app/state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCards } from './openCards';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import StoryPage from '../../routes/shell/story/[id]/+page.svelte';
import DashboardHome from './DashboardHome.svelte';
import CfpList from './CfpList.svelte';
import { FIT_OPEN_MS } from './timelineClear';

const NOW = new Date('2026-12-03T20:00:00.000Z');
const STORY = 'story-1';
const REMOVED = 'Removed on 2026-12-03: posted in error';
const ENTRY_REMOVED = 'Removed on 2026-12-03: wrong figure';
const NEWEST = '2026-12-03T18:00:00.000Z';

const overview = {
	ok: true,
	keysOn: true,
	signedIn: true,
	version: 'test',
	refresh: {
		running: false,
		last: { ok: true, startedAt: NEWEST, completedAt: NEWEST, error: null },
	},
};

const hoursBack = (hours: number) => new Date(Date.parse(NEWEST) - hours * 3_600_000).toISOString();

function entry(index: number, over: Record<string, unknown> = {}) {
	return {
		id: `e${index}`,
		occurredAt: hoursBack(index),
		occurredUntil: null,
		precision: 'time',
		label: 'reported',
		headline: `Row ${index}`,
		body: null,
		changes: [] as string[],
		citations: [],
		tags: [] as { slug: string; name: string }[],
		corrects: null,
		correctedBy: null,
		...over,
	};
}

const stub = (id: string) => ({ id, removed: true, text: ENTRY_REMOVED });

function timeline(over: Record<string, unknown> = {}) {
	return {
		ok: true,
		id: STORY,
		role: 'hub',
		status: 'developing',
		title: 'Iran talks',
		nowSummary: null,
		nowUpdatedAt: null,
		cadence: null,
		unchangedNote: null,
		earlierSummary: null,
		hubId: null,
		hubTitle: null,
		categories: [],
		private: false,
		hasAccount: true,
		followState: null,
		readUpTo: NEWEST as string | null,
		lastOpenedAt: null,
		entries: [] as unknown[],
		...over,
	};
}

const emptyRail = { ok: true, seats: [], dates: [], sources: { groups: [], note: null }, related: [] };

let mock: ReturnType<typeof installBriefFetchMock> | null = null;
let scrolled: Element[] = [];
const originalScroll = HTMLElement.prototype.scrollIntoView;

function openStory(body: unknown, options: { query?: string; rail?: unknown } = {}) {
	(page.params as { id?: string }).id = STORY;
	page.url.href = `http://localhost/shell/story/${STORY}${options.query ?? ''}`;
	mock = installBriefFetchMock(({ url, method }) => {
		if (url === '/api/me') return jsonResponse(200, { ok: true, user: null });
		if (url === `/api/stories/${STORY}/timeline`) return jsonResponse(200, body);
		if (url === `/api/stories/${STORY}/rail`) return jsonResponse(200, options.rail ?? emptyRail);
		if (url === '/api/brief/overview') return jsonResponse(200, overview);
		if (method === 'PUT') return jsonResponse(200, { ok: true, readUpTo: NEWEST, lastOpenedAt: null });
		return jsonResponse(404, { ok: false });
	});
	render(StoryPage);
	return mock;
}

async function openTimeline(over: Record<string, unknown>, query = '') {
	const calls = openStory(timeline(over), { query });
	await screen.findByRole('region', { name: /^Timeline/ });
	return calls;
}

const rowIds = () =>
	[...document.querySelectorAll('[data-entry-id]')].map((el) => el.getAttribute('data-entry-id'));
const row = (id: string) => document.querySelector(`[data-entry-id="${id}"]`) as HTMLElement;
const chip = (name: RegExp) =>
	within(screen.getByRole('group', { name: 'Filter entries' })).getByRole('button', { name });
const footer = () => screen.queryByRole('button', { name: /^Showing / });
const facts = () => document.querySelector('.facts')?.textContent ?? '';

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
	scrolled = [];
	HTMLElement.prototype.scrollIntoView = function scrollIntoView(this: HTMLElement) {
		scrolled.push(this);
	};
});

afterEach(() => {
	cleanup();
	mock?.restore();
	mock = null;
	HTMLElement.prototype.scrollIntoView = originalScroll;
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('a removed story', () => {
	it('draws the server removal line and a way home, and writes nothing', async () => {
		const calls = openStory({ ok: true, removed: true, text: REMOVED });
		expect(await screen.findByText(REMOVED)).toBeVisible();
		expect(screen.queryByText('data unavailable')).toBeNull();
		expect(screen.getByRole('link', { name: '← Home' })).toHaveAttribute('href', '/shell');
		expect(screen.queryByRole('region', { name: /^Timeline/ })).toBeNull();
		expect(screen.queryByRole('button', { name: /Follow|Hide/ })).toBeNull();
		expect(calls.calls.filter((call) => call.method !== 'GET')).toEqual([]);
	});

	it('draws the line when only the rail read already says the story was removed', async () => {
		openStory(timeline({ entries: [entry(0)] }), { rail: { ok: true, removed: true, text: REMOVED } });
		expect(await screen.findByText(REMOVED)).toBeVisible();
		expect(screen.queryByText('Row 0')).toBeNull();
	});
});

/**
 * NEWS-392: the read-place timer runs on a fake clock that also moves with real time (frames and
 * fetches still settle), so a test advances the five seconds instead of waiting them out.
 */
function fakeClock(): void {
	vi.useFakeTimers({
		toFake: ['Date', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
		shouldAdvanceTime: true,
	});
	vi.setSystemTime(NOW);
}

describe('a removed entry', () => {
	it('draws the line in place and the rest of the story still draws', async () => {
		await openTimeline({ entries: [entry(0), stub('gone'), entry(2)] });
		expect(rowIds()).toEqual(['e0', 'gone', 'e2']);
		expect(within(row('gone')).getByText(ENTRY_REMOVED)).toBeVisible();
		expect(row('gone').textContent?.trim()).toBe(ENTRY_REMOVED);
		expect(screen.getByText('Row 2')).toBeVisible();
		expect(facts()).toContain('2 entries since');
		expect(document.querySelectorAll('[data-day]').length).toBeGreaterThan(0);
	});

	it('is never NEW, is left out of What changed, and does not move the read-up-to write', async () => {
		fakeClock();
		const calls = await openTimeline({
			readUpTo: null,
			entries: [stub('gone'), entry(1), entry(2)],
		});
		expect(row('gone')).not.toHaveAttribute('data-new');
		expect(screen.getAllByText('NEW')).toHaveLength(2);
		const writes = () => calls.calls.filter((call) => call.url.endsWith('/read-marker'));
		await vi.advanceTimersByTimeAsync(FIT_OPEN_MS + 1_000);
		await vi.waitFor(() => expect(writes()).toHaveLength(2));
		expect(writes()[1]?.body).toEqual({ readUpTo: hoursBack(1) });
		expect(await screen.findByText(/The \+2 is cleared\./)).toBeVisible();
	});

	it('keeps Caught up when the newest slot was removed', async () => {
		await openTimeline({ readUpTo: hoursBack(1), entries: [stub('gone'), entry(1)] });
		expect(screen.getByText('✓ Caught up.')).toBeVisible();
	});

	it('draws the new divider under the last new entry, above a removal line', async () => {
		await openTimeline({ readUpTo: hoursBack(3), entries: [entry(0), stub('gone'), entry(2), entry(4)] });
		const divider = screen.getByText(/^you last opened this story/).closest('p') as HTMLElement;
		expect(divider.previousElementSibling).toBe(row('e2'));
		cleanup();
		mock?.restore();
		await openTimeline({ readUpTo: hoursBack(3), entries: [entry(0), stub('gone'), entry(4)] });
		const second = screen.getByText(/^you last opened this story/).closest('p') as HTMLElement;
		expect(second.previousElementSibling).toBe(row('e0'));
	});

	it('shows only under All, and is not counted by chips or New only', async () => {
		const knesset = [{ slug: 'knesset', name: 'knesset' }];
		await openTimeline({ readUpTo: hoursBack(2), entries: [entry(0, { tags: knesset }), stub('gone'), entry(3)] });
		await fireEvent.click(chip(/^Knesset/));
		expect(chip(/^Knesset/).textContent).toContain('1');
		expect(rowIds()).toEqual(['e0']);
		await fireEvent.click(chip(/^All/));
		expect(rowIds()).toEqual(['e0', 'gone', 'e3']);
		await fireEvent.click(screen.getByRole('switch', { name: 'New only' }));
		expect(rowIds()).toEqual(['e0']);
	});

	it('pages and counts ten entries, not ten rows', async () => {
		const entries: unknown[] = Array.from({ length: 25 }, (_, index) => entry(index));
		entries.splice(3, 0, stub('gone-a'));
		entries.splice(15, 0, stub('gone-b'));
		await openTimeline({ entries });
		expect(rowIds()).toHaveLength(11);
		expect(rowIds().at(-1)).toBe('e9');
		expect(footer()?.textContent).toContain('Showing 10 of 25 entries');
		await fireEvent.click(footer() as HTMLElement);
		expect(rowIds()).toHaveLength(22);
		expect(footer()?.textContent).toContain('Showing 20 of 25 entries');
		await fireEvent.click(footer() as HTMLElement);
		expect(rowIds()).toHaveLength(27);
		expect(footer()).toBeNull();
	});

	it('shows trailing removal lines with the last entry, with no footer for them', async () => {
		const entries: unknown[] = Array.from({ length: 10 }, (_, index) => entry(index));
		entries.push(stub('gone'));
		await openTimeline({ entries });
		expect(rowIds()).toHaveLength(11);
		expect(footer()).toBeNull();
	});

	it('is loaded, highlighted and scrolled to by its ?entry= link', async () => {
		const entries: unknown[] = Array.from({ length: 20 }, (_, index) => entry(index));
		entries.splice(15, 0, stub('gone'));
		await openTimeline({ entries }, '?entry=gone');
		expect(row('gone')).toHaveAttribute('data-highlight', 'true');
		expect(rowIds().at(-1)).toBe('gone');
		expect(scrolled).toContain(row('gone'));
		expect(footer()?.textContent).toContain('Showing 15 of 20 entries');
	});

	it('draws a story whose every entry was removed', async () => {
		fakeClock();
		const calls = await openTimeline({ readUpTo: null, entries: [stub('a'), stub('b')] });
		expect(rowIds()).toEqual(['a', 'b']);
		expect(facts()).not.toContain('entries since');
		expect(screen.queryByText('NEW')).toBeNull();
		await vi.advanceTimersByTimeAsync(FIT_OPEN_MS + 1_500);
		expect(calls.calls.filter((call) => 'readUpTo' in ((call.body as object) ?? {}))).toEqual([]);
	});
});

describe('shapes only some readers get', () => {
	it('draws a branch whose hub was removed, with no part-of line', async () => {
		await openTimeline({
			role: 'branch',
			hubId: 'hub-1',
			hubTitle: null,
			hubRemoved: { text: REMOVED },
			entries: [entry(0)],
		});
		expect(screen.getByText('Row 0')).toBeVisible();
		expect(screen.queryByText(/^part of/)).toBeNull();
	});

	it('draws the operator the original of a removed story and entry', async () => {
		const removed = { at: NEWEST, reason: 'x', text: REMOVED };
		openStory(timeline({ removed, entries: [entry(0, { removed })] }), {
			rail: { ...emptyRail, removed, related: [{ id: 'o', title: 'Other', note: 'n', removed: { text: REMOVED } }] },
		});
		expect(await screen.findByText('Row 0')).toBeVisible();
		openCards();
		expect(screen.getByText('Other')).toBeVisible();
	});
});

type Row = Record<string, unknown>;
const cfpItem = (id: string, hours: number): Row => ({
	id,
	roundupAt: hoursBack(hours),
	title: `Title ${id}`,
	url: null,
	topic: null,
	sourceName: null,
	status: null,
});
const cfpStub: Row = { id: 'gone:1', removed: true, text: 'Removed on 2026-12-02: duplicate' };

function cfpWrites() {
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
	vi.setSystemTime(NOW);
	const fetchMock = vi.fn(async () => jsonResponse(200, { ok: true }));
	vi.stubGlobal('fetch', fetchMock);
	return () =>
		(fetchMock.mock.calls as unknown as [string, RequestInit][]).map(([, init]) => JSON.parse(init.body as string));
}

function cfpList(items: Row[], newCount: number, readUpTo: string | null) {
	return render(CfpList, {
		props: { cfp: { items, newCount, readUpTo, footer: null } as never, hasAccount: true },
	});
}

describe('a removed CFP row', () => {
	it('draws the line for that row only, and the dashboard still draws', async () => {
		mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: null });
			if (url === '/api/brief/overview') return jsonResponse(200, overview);
			if (url === '/api/dashboard') {
				return jsonResponse(200, {
					ok: true,
					developing: [],
					quiet: [],
					hidden: [],
					categories: [],
					trackers: { stories: [], weather: null },
					morning: {},
					breaking: [
						{
							id: 'b1',
							occurredAt: NEWEST,
							headline: 'Operator sees this',
							label: 'reported',
							sourceName: null,
							via: null,
							url: null,
							storyId: null,
							entryId: null,
							private: false,
							removed: { text: REMOVED },
						},
					],
					cfp: { items: [cfpItem('a', 1), cfpStub, cfpItem('c', 3)], newCount: 0, readUpTo: NEWEST, footer: null },
				});
			}
			return jsonResponse(404, {});
		});
		render(DashboardHome);
		expect(await screen.findByText('Removed on 2026-12-02: duplicate')).toBeVisible();
		expect(screen.queryByText('data unavailable')).toBeNull();
		expect(screen.getByText('Title a')).toBeVisible();
		expect(screen.getByText('Title c')).toBeVisible();
		expect(screen.getByText('Operator sees this')).toBeVisible();
	});

	it('is not marked as new, and +N is the server count as sent (NEWS-336)', () => {
		cfpWrites();
		// The server leaves the removed row out of newCount, so 2 means the two live new rows.
		cfpList([cfpItem('a', 1), cfpStub, cfpItem('c', 3), cfpItem('d', 9)], 2, hoursBack(5));
		expect(screen.getByRole('heading', { name: /\+2$/ })).toBeVisible();
		const line = screen.getByText('Removed on 2026-12-02: duplicate').closest('li') as HTMLElement;
		expect(line).not.toHaveAttribute('data-new');
		expect(line.textContent?.trim()).toBe('Removed on 2026-12-02: duplicate');
	});

	it('writes the newest live roundup time when the newest row was removed', async () => {
		const writes = cfpWrites();
		cfpList([cfpStub, cfpItem('b', 2), cfpItem('c', 3)], 3, null);
		await act(() => vi.advanceTimersByTimeAsync(FIT_OPEN_MS + 100));
		expect(writes()).toEqual([{ readUpTo: hoursBack(2) }]);
	});

	it('shows no +N and writes nothing when only removed rows are newer than the read place', async () => {
		const writes = cfpWrites();
		// The server sends 0: the only newer row is removed (NEWS-336).
		cfpList([cfpStub, cfpItem('b', 2)], 0, hoursBack(2));
		expect(screen.getByRole('heading').textContent).not.toContain('+');
		await act(() => vi.advanceTimersByTimeAsync(FIT_OPEN_MS + 100));
		expect(writes()).toEqual([]);
	});

	it('does not take one of the ten collapsed places', () => {
		cfpWrites();
		const items = [cfpStub, ...Array.from({ length: 12 }, (_, index) => cfpItem(`r${index}`, index + 1))];
		cfpList(items, 0, NEWEST);
		expect(screen.getByText('Title r9')).toBeVisible();
		expect(screen.queryByText('Title r10')).toBeNull();
		expect(screen.getByRole('button', { name: 'Show all' })).toBeVisible();
	});
});
