import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import DevelopingList, { type DashboardStory, isDashboardStory } from './DevelopingList.svelte';

const NOW = new Date('2026-11-26T15:00:00.000Z');
const TIMED_ENTRY = '2026-11-26T14:10:00.000Z';
const DAY_ENTRY = '2026-11-12T00:30:00.000Z';
const READ_UP_TO = '2026-11-25T18:30:00.000Z';

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;

function story(partial: Partial<DashboardStory> & Pick<DashboardStory, 'id' | 'title'>): DashboardStory {
	return {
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

function localTime(iso: string): string {
	return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function readUpToLine(iso: string): string {
	const when = new Date(iso);
	const weekday = when.toLocaleDateString(undefined, { weekday: 'short' });
	return `read up to ${weekday} ${localTime(iso)}`;
}

function renderList(
	props: Partial<{
		developing: DashboardStory[];
		quiet: DashboardStory[];
		categories: { id: string; name: string; count: number }[];
		hidden: { id: string; title: string }[];
		hasAccount: boolean;
		onReload: () => void;
		part: 'all' | 'developing' | 'quiet';
		onlyWithNews: boolean;
	}> = {},
) {
	return render(DevelopingList, {
		props: {
			developing: [],
			quiet: [],
			categories: [],
			hidden: [],
			hasAccount: false,
			onReload: () => {},
			...props,
		},
	});
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
});

function follows(earlier: HTMLElement, later: HTMLElement): void {
	expect(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
		Node.DOCUMENT_POSITION_FOLLOWING,
	);
}

afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
	vi.useRealTimers();
});

describe('DevelopingList', () => {
	it('shows a branch row with status, privacy, new count, and a timed entry, and a day row as a UTC date', () => {
		renderList({
			developing: [
				story({
					id: 'branch-1',
					title: 'Ceasefire talks',
					role: 'branch',
					status: 'developing',
					nowSummary: 'Envoy is in Muscat',
					latestEntryAt: TIMED_ENTRY,
					latestEntryPrecision: 'time',
					newCount: 2,
					hubTitle: 'Iran',
					hubId: 'iran-hub',
					private: true,
				}),
				story({
					id: 'day-1',
					title: 'Budget vote',
					status: 'waiting',
					latestEntryAt: DAY_ENTRY,
					latestEntryPrecision: 'day',
				}),
			],
		});

		const branch = screen.getByRole('article', { name: 'Ceasefire talks' });
		expect(branch).toHaveTextContent('Developing');
		expect(branch).toHaveTextContent('Branch');
		expect(branch).toHaveTextContent('part of Iran');
		expect(branch).toHaveTextContent('Ceasefire talks');
		expect(branch).toHaveTextContent('Private');
		expect(branch).toHaveTextContent('+2 new');
		expect(branch).toHaveTextContent('Envoy is in Muscat');
		expect(branch).toHaveTextContent(localTime(TIMED_ENTRY));
		expect(branch).toHaveTextContent('50 min ago');
		const titleLink = within(branch).getByRole('link', { name: 'Ceasefire talks' });
		expect(titleLink).toHaveAttribute('href', '/shell/story/branch-1');
		const hubLink = within(branch).getByRole('link', { name: 'Iran' });
		expect(hubLink).toHaveAttribute('href', '/shell/story/iran-hub');
		const day = screen.getByRole('article', { name: 'Budget vote' });
		expect(day).toHaveTextContent('Waiting');
		expect(day).toHaveTextContent('Nov 12');
		expect(day).not.toHaveTextContent('ago');
		expect(day).not.toHaveTextContent('Branch');
		expect(day).not.toHaveTextContent('Private');
		const dayLink = within(day).getByRole('link', { name: 'Budget vote' });
		expect(dayLink).toHaveAttribute('href', '/shell/story/day-1');
		expect(screen.queryByText('nothing yet')).not.toBeInTheDocument();
	});

	it('isDashboardStory rejects a row without hubId', () => {
		const base = story({ id: 'x', title: 'X' });
		expect(isDashboardStory(base)).toBe(true);
		const { hubId: _omit, ...withoutHubId } = base;
		expect(isDashboardStory(withoutHubId)).toBe(false);
		expect(isDashboardStory({ ...base, hubId: 'hub-1' })).toBe(true);
	});

	it('Follow does not navigate when the title is a link', async () => {
		const onReload = vi.fn();
		let hrefBefore = '';
		let hrefAfter = '';
		active = installBriefFetchMock(() =>
			jsonResponse(200, { ok: true, state: 'follow', updatedAt: NOW.toISOString() }),
		);
		renderList({
			hasAccount: true,
			onReload,
			developing: [story({ id: 'story-9', title: 'Grid' })],
		});
		hrefBefore = window.location.href;
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
		hrefAfter = window.location.href;
		expect(hrefAfter).toBe(hrefBefore);
		expect(screen.getByRole('link', { name: 'Grid' })).toHaveAttribute('href', '/shell/story/story-9');
	});

	it('phrases a timed entry from just now through several days', () => {
		const cases = [
			{ id: 'just', title: 'Just now story', at: '2026-11-26T14:59:01.000Z', phrase: 'just now' },
			{ id: 'min', title: 'Minute story', at: '2026-11-26T14:59:00.000Z', phrase: '1 min ago' },
			{ id: 'mins', title: 'Minutes story', at: '2026-11-26T14:01:00.000Z', phrase: '59 min ago' },
			{ id: 'hour', title: 'Hour story', at: '2026-11-26T14:00:00.000Z', phrase: '1 h ago' },
			{ id: 'hours', title: 'Hours story', at: '2026-11-25T16:00:00.000Z', phrase: '23 h ago' },
			{ id: 'day', title: 'Day story', at: '2026-11-25T15:00:00.000Z', phrase: '1 day ago' },
			{ id: 'days', title: 'Days story', at: '2026-11-24T15:00:00.000Z', phrase: '2 days ago' },
		];
		renderList({
			developing: cases.map((item) =>
				story({
					id: item.id,
					title: item.title,
					latestEntryAt: item.at,
					latestEntryPrecision: 'time',
				}),
			),
		});

		for (const item of cases) {
			const row = screen.getByRole('article', { name: item.title });
			expect(row).toHaveTextContent(item.phrase);
			expect(row).toHaveTextContent(localTime(item.at));
			expect(row).not.toHaveTextContent('read up to');
		}
	});

	it('omits read up to when there is no marker, and places a quiet row under Quiet', () => {
		renderList({
			hasAccount: true,
			developing: [story({ id: 'open-1', title: 'Open story' })],
			quiet: [
				story({
					id: 'quiet-1',
					title: 'Settled story',
					status: 'active',
					readUpTo: READ_UP_TO,
					latestEntryAt: '2026-11-25T12:00:00.000Z',
					latestEntryPrecision: 'time',
				}),
			],
		});

		const open = screen.getByRole('article', { name: 'Open story' });
		expect(open).not.toHaveTextContent('read up to');
		expect(within(open).getByRole('button', { name: 'Follow Open story' })).toBeVisible();
		expect(within(open).getByRole('button', { name: 'Hide Open story' })).toBeVisible();
		expect(open).toHaveTextContent('Follow · Hide');

		const heading = screen.getByRole('heading', { name: 'Quiet' });
		const settled = screen.getByRole('article', { name: 'Settled story' });
		expect(open.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
			Node.DOCUMENT_POSITION_FOLLOWING,
		);
		expect(heading.compareDocumentPosition(settled) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
			Node.DOCUMENT_POSITION_FOLLOWING,
		);
		// A quiet row shows "status · time", as the mockup draws it (NEWS-340), not the read place.
		expect(settled).not.toHaveTextContent(readUpToLine(READ_UP_TO));
		expect(settled).toHaveTextContent(/Active ?·/);
		expect(settled).toHaveTextContent('Follow · Hide');
	});

	it('has no Quiet heading when quiet is empty', () => {
		renderList({
			developing: [story({ id: 'open-1', title: 'Open story', readUpTo: null })],
			quiet: [],
		});

		expect(screen.getByRole('article', { name: 'Open story' })).toBeVisible();
		expect(screen.queryByRole('heading', { name: 'Quiet' })).not.toBeInTheDocument();
		expect(screen.getByRole('article', { name: 'Open story' })).not.toHaveTextContent('read up to');
	});

	it('filters developing and quiet by category and restores both from All', async () => {
		renderList({
			categories: [
				{ id: 'elections', name: 'Elections', count: 2 },
				{ id: 'economy', name: 'Economy', count: 2 },
			],
			developing: [
				story({
					id: 'senate',
					title: 'Senate race',
					categories: [{ id: 'elections', name: 'Elections' }],
				}),
				story({
					id: 'oil',
					title: 'Oil prices',
					categories: [{ id: 'economy', name: 'Economy' }],
				}),
			],
			quiet: [
				story({
					id: 'turnout',
					title: 'Turnout',
					categories: [{ id: 'elections', name: 'Elections' }],
				}),
				story({
					id: 'inflation',
					title: 'Inflation',
					categories: [{ id: 'economy', name: 'Economy' }],
				}),
			],
		});

		const all = screen.getByRole('button', { name: 'All' });
		const elections = screen.getByRole('button', { name: 'Elections 1' });
		const economy = screen.getByRole('button', { name: 'Economy 1' });
		expect(all).toHaveAttribute('aria-pressed', 'true');
		expect(elections).toHaveAttribute('aria-pressed', 'false');
		expect(economy).toHaveAttribute('aria-pressed', 'false');
		expect(all).toHaveTextContent('All');
		expect(all).not.toHaveTextContent(/\d/);

		await fireEvent.click(economy);

		expect(screen.getByRole('article', { name: 'Oil prices' })).toBeVisible();
		expect(screen.getByRole('article', { name: 'Inflation' })).toBeVisible();
		expect(screen.queryByRole('article', { name: 'Senate race' })).not.toBeInTheDocument();
		expect(screen.queryByRole('article', { name: 'Turnout' })).not.toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'Quiet' })).toBeVisible();
		expect(screen.getByRole('article', { name: 'Oil prices' }).compareDocumentPosition(
			screen.getByRole('heading', { name: 'Quiet' }),
		) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
		expect(economy).toHaveAttribute('aria-pressed', 'true');
		expect(all).toHaveAttribute('aria-pressed', 'false');
		expect(screen.getByRole('button', { name: 'Elections 1' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Economy 1' })).toBeVisible();

		await fireEvent.click(screen.getByRole('button', { name: 'All' }));

		expect(screen.getByRole('article', { name: 'Senate race' })).toBeVisible();
		expect(screen.getByRole('article', { name: 'Oil prices' })).toBeVisible();
		expect(screen.getByRole('article', { name: 'Turnout' })).toBeVisible();
		expect(screen.getByRole('article', { name: 'Inflation' })).toBeVisible();
		expect(all).toHaveAttribute('aria-pressed', 'true');
	});

	it('sends follow and hide, then reloads, without relabeling the row locally', async () => {
		const onReload = vi.fn();
		active = installBriefFetchMock(() =>
			jsonResponse(200, { ok: true, state: 'follow', updatedAt: NOW.toISOString() }),
		);
		renderList({
			hasAccount: true,
			onReload,
			developing: [story({ id: 'story-9', title: 'Grid', followState: null })],
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
		expect(active.calls).toEqual([
			{
				url: '/api/stories/story-9/follow-state',
				method: 'PUT',
				body: { state: 'follow' },
				credentials: 'include',
			},
		]);
		expect(screen.getByRole('button', { name: 'Follow Grid' })).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Following' })).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Hide Grid' }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(2));
		expect(active.calls).toEqual([
			{
				url: '/api/stories/story-9/follow-state',
				method: 'PUT',
				body: { state: 'follow' },
				credentials: 'include',
			},
			{
				url: '/api/stories/story-9/follow-state',
				method: 'PUT',
				body: { state: 'hide' },
				credentials: 'include',
			},
		]);
	});

	it('does not reload when follow is rejected', async () => {
		const onReload = vi.fn();
		active = installBriefFetchMock(() => jsonResponse(503, { ok: false, error: 'data unavailable' }));
		renderList({
			hasAccount: true,
			onReload,
			developing: [story({ id: 'story-9', title: 'Grid' })],
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		await vi.waitFor(() => expect(active?.calls).toHaveLength(1));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(onReload).not.toHaveBeenCalled();
		expect(screen.getByRole('button', { name: 'Follow Grid' })).toBeVisible();
	});

	it.each([
		['Follow', null, 'Follow Grid', 'Follow failed. Try again.'],
		['Following', 'follow', 'Following Grid', 'Follow failed. Try again.'],
		['Hide', null, 'Hide Grid', 'Hide failed. Try again.'],
	] as const)('announces a failed %s and leaves the list unchanged', async (_word, followState, name, message) => {
		const onReload = vi.fn();
		active = installBriefFetchMock(() => jsonResponse(503, { ok: false, error: 'data unavailable' }));
		renderList({
			hasAccount: true,
			onReload,
			developing: [story({ id: 'story-9', title: 'Grid', followState })],
		});

		await fireEvent.click(screen.getByRole('button', { name }));
		expect(await screen.findByRole('alert')).toHaveTextContent(message);
		expect(onReload).not.toHaveBeenCalled();
		expect(screen.getByRole('article', { name: 'Grid' })).toBeVisible();
		expect(screen.getByRole('button', { name })).toBeVisible();
	});

	it('announces a failed Unhide and keeps the hidden list', async () => {
		const onReload = vi.fn();
		active = installBriefFetchMock(() => {
			throw new TypeError('network down');
		});
		renderList({ hasAccount: true, onReload, hidden: [{ id: 'h1', title: 'Alpha memo' }] });

		await fireEvent.click(screen.getByRole('button', { name: 'show' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Unhide Alpha memo' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Unhide failed. Try again.');
		expect(onReload).not.toHaveBeenCalled();
		expect(screen.getByText('Alpha memo')).toBeVisible();
	});

	it('clears the message when the next action succeeds', async () => {
		let fail = true;
		active = installBriefFetchMock(() =>
			fail ? jsonResponse(503, { ok: false }) : jsonResponse(200, { ok: true, state: 'follow', updatedAt: NOW.toISOString() }),
		);
		renderList({ hasAccount: true, developing: [story({ id: 'story-9', title: 'Grid' })] });

		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		expect(await screen.findByRole('alert')).toBeVisible();
		fail = false;
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		await vi.waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
	});

	it('ignores a late failure from an older request after a newer one for the same story succeeded', async () => {
		let failOlder: (response: Response) => void = () => {};
		const older = new Promise<Response>((resolve) => {
			failOlder = resolve;
		});
		const onReload = vi.fn();
		let calls = 0;
		active = installBriefFetchMock(() =>
			++calls === 1 ? older : jsonResponse(200, { ok: true, state: 'hide', updatedAt: NOW.toISOString() }),
		);
		renderList({
			hasAccount: true,
			onReload,
			developing: [story({ id: 'story-1', title: 'Grid' })],
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Hide Grid' }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
		failOlder(jsonResponse(503, { ok: false }));
		await new Promise((resolve) => setTimeout(resolve, 0));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('shows a late failure for one story even when a newer request for another story succeeded', async () => {
		let failOlder: (response: Response) => void = () => {};
		const older = new Promise<Response>((resolve) => {
			failOlder = resolve;
		});
		const onReload = vi.fn();
		active = installBriefFetchMock(({ url }) =>
			url.includes('story-1') ? older : jsonResponse(200, { ok: true, state: 'hide', updatedAt: NOW.toISOString() }),
		);
		renderList({
			hasAccount: true,
			onReload,
			developing: [story({ id: 'story-1', title: 'Grid' }), story({ id: 'story-2', title: 'Pipe' })],
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Hide Pipe' }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
		failOlder(jsonResponse(503, { ok: false }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Follow failed. Try again.');
	});

	it('still shows the failure of the newest request when an older one succeeds later', async () => {
		let finishOlder: (response: Response) => void = () => {};
		const older = new Promise<Response>((resolve) => {
			finishOlder = resolve;
		});
		const onReload = vi.fn();
		active = installBriefFetchMock(({ url }) =>
			url.includes('story-1') ? older : jsonResponse(503, { ok: false }),
		);
		renderList({
			hasAccount: true,
			onReload,
			developing: [story({ id: 'story-1', title: 'Grid' }), story({ id: 'story-2', title: 'Pipe' })],
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Hide Pipe' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Hide failed. Try again.');
		finishOlder(jsonResponse(200, { ok: true, state: 'follow', updatedAt: NOW.toISOString() }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
		expect(screen.getByRole('alert')).toHaveTextContent('Hide failed. Try again.');
	});

	it('toggles the hidden list with aria-expanded and show / hide text', async () => {
		renderList({ hasAccount: true, hidden: [{ id: 'h1', title: 'Alpha memo' }] });

		const toggle = screen.getByRole('button', { name: 'show' });
		expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await fireEvent.click(toggle);
		expect(screen.getByRole('button', { name: 'hide' })).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByText('Alpha memo')).toBeVisible();
		await fireEvent.click(screen.getByRole('button', { name: 'hide' }));
		expect(screen.getByRole('button', { name: 'show' })).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByText('Alpha memo')).not.toBeInTheDocument();
	});

	it('sends DELETE when the row is already Following', async () => {
		const onReload = vi.fn();
		active = installBriefFetchMock(() => new Response(null, { status: 204 }));
		renderList({
			hasAccount: true,
			onReload,
			developing: [story({ id: 'story-9', title: 'Grid', followState: 'follow' })],
		});

		expect(screen.getByRole('article', { name: 'Grid' })).toHaveTextContent('Following · Hide');
		await fireEvent.click(screen.getByRole('button', { name: 'Following Grid' }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
		expect(active.calls).toEqual([
			{
				url: '/api/stories/story-9/follow-state',
				method: 'DELETE',
				body: undefined,
				credentials: 'include',
			},
		]);
	});

	it('hides Follow and the foot when there is no account', () => {
		renderList({
			hasAccount: false,
			hidden: [{ id: 'h1', title: 'Alpha memo' }],
			developing: [story({ id: 'story-9', title: 'Grid', followState: 'follow' })],
		});

		expect(screen.queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Following' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'show' })).not.toBeInTheDocument();
		expect(document.body).not.toHaveTextContent('hidden · show');
		expect(screen.queryByText('Alpha memo')).not.toBeInTheDocument();
	});

	it('lists two hidden titles after show, and Unhide sends DELETE', async () => {
		const onReload = vi.fn();
		active = installBriefFetchMock(() => new Response(null, { status: 204 }));
		renderList({
			hasAccount: true,
			onReload,
			developing: [story({ id: 'story-9', title: 'Grid' })],
			hidden: [
				{ id: 'h1', title: 'Alpha memo' },
				{ id: 'h2', title: 'Beta memo' },
			],
		});

		const show = screen.getByRole('button', { name: 'show' });
		const foot = show.closest('p');
		if (!(foot instanceof HTMLElement)) throw new Error('missing hidden foot');
		expect(foot).toHaveTextContent('2 hidden · show');
		expect(screen.queryByText('Alpha memo')).not.toBeInTheDocument();
		expect(screen.queryByText('Beta memo')).not.toBeInTheDocument();

		await fireEvent.click(show);

		expect(screen.getByText('Alpha memo')).toBeVisible();
		expect(screen.getByText('Beta memo')).toBeVisible();
		expect(screen.queryByRole('link', { name: 'Alpha memo' })).not.toBeInTheDocument();
		expect(screen.queryByRole('link', { name: 'Beta memo' })).not.toBeInTheDocument();
		expect(screen.queryByRole('article', { name: 'Alpha memo' })).not.toBeInTheDocument();
		expect(screen.queryByRole('article', { name: 'Beta memo' })).not.toBeInTheDocument();

		const alpha = screen.getByText('Alpha memo').closest('li');
		if (!(alpha instanceof HTMLElement)) throw new Error('missing hidden title');
		await fireEvent.click(within(alpha).getByRole('button', { name: /^Unhide/ }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
		expect(active.calls).toEqual([
			{
				url: '/api/stories/h1/follow-state',
				method: 'DELETE',
				body: undefined,
				credentials: 'include',
			},
		]);
	});

	it('shows nothing yet when developing and quiet are both empty', () => {
		renderList();

		expect(screen.getByText('nothing yet')).toBeVisible();
		expect(screen.queryByRole('heading', { name: 'Quiet' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'All' })).not.toBeInTheDocument();
	});

	it('shows nothing yet and the hidden foot when every story is hidden', () => {
		renderList({
			hasAccount: true,
			hidden: [
				{ id: 'h1', title: 'Alpha memo' },
				{ id: 'h2', title: 'Beta memo' },
			],
		});

		expect(screen.getByText('nothing yet')).toBeVisible();
		const show = screen.getByRole('button', { name: 'show' });
		const foot = show.closest('p');
		if (!(foot instanceof HTMLElement)) throw new Error('missing hidden foot');
		expect(foot).toHaveTextContent('2 hidden · show');
		expect(screen.queryByRole('button', { name: 'All' })).not.toBeInTheDocument();
		expect(screen.queryByText('Alpha memo')).not.toBeInTheDocument();
	});
});

describe('failure placement (NEWS-292)', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(NOW);
	});

	it.each([
		['Follow Grid', 'Follow failed. Try again.'],
		['Hide Grid', 'Hide failed. Try again.'],
	])('shows a failed %s under that row', async (name, message) => {
		active = installBriefFetchMock(() => jsonResponse(503, { ok: false }));
		renderList({
			hasAccount: true,
			developing: [story({ id: 'story-9', title: 'Grid' }), story({ id: 'story-8', title: 'Pipe' })],
		});
		await fireEvent.click(screen.getByRole('button', { name }));
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent(message);
		expect(screen.getByRole('article', { name: 'Grid' })).toContainElement(alert);
		expect(screen.getByRole('article', { name: 'Pipe' })).not.toContainElement(alert);
	});

	it('shows a failed Unhide under that hidden item', async () => {
		active = installBriefFetchMock(() => jsonResponse(503, { ok: false }));
		renderList({
			hasAccount: true,
			developing: [story({ id: 'story-9', title: 'Grid' })],
			hidden: [
				{ id: 'h1', title: 'Alpha memo' },
				{ id: 'h2', title: 'Beta memo' },
			],
		});
		await fireEvent.click(screen.getByRole('button', { name: 'show' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Unhide Beta memo' }));
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('Unhide failed. Try again.');
		expect(screen.getByText('Beta memo').closest('li')).toContainElement(alert);
		expect(screen.getByText('Alpha memo').closest('li')).not.toContainElement(alert);
	});

	it('shows the failure above the list when its row is no longer shown', async () => {
		active = installBriefFetchMock(() => jsonResponse(503, { ok: false }));
		const shown = renderList({
			hasAccount: true,
			developing: [story({ id: 'story-9', title: 'Grid' })],
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		await screen.findByRole('alert');
		await shown.rerender({ developing: [story({ id: 'story-8', title: 'Pipe' })] });
		const alert = screen.getByRole('alert');
		expect(alert).toHaveTextContent('Follow failed. Try again.');
		expect(screen.queryByRole('article', { name: 'Grid' })).toBeNull();
		expect(screen.getByRole('article', { name: 'Pipe' })).not.toContainElement(alert);
	});

	it('shows an Unhide failure above the list when the hidden list is closed', async () => {
		active = installBriefFetchMock(() => jsonResponse(503, { ok: false }));
		renderList({ hasAccount: true, hidden: [{ id: 'h1', title: 'Alpha memo' }] });
		await fireEvent.click(screen.getByRole('button', { name: 'show' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Unhide Alpha memo' }));
		await screen.findByRole('alert');
		await fireEvent.click(screen.getByRole('button', { name: 'hide' }));
		expect(screen.getByRole('alert')).toHaveTextContent('Unhide failed. Try again.');
	});
});

describe('Hidden. Undo (NEWS-310)', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(NOW);
	});

	const grid = story({ id: 'story-1', title: 'Grid' });
	const pipe = story({ id: 'story-2', title: 'Pipe' });
	const wire = story({ id: 'story-3', title: 'Wire' });

	/** Hide Pipe, then play the reload that drops it into the hidden list. */
	async function hidePipe(handler: Parameters<typeof installBriefFetchMock>[0]) {
		active = installBriefFetchMock(handler);
		const onReload = vi.fn();
		const shown = renderList({ hasAccount: true, onReload, developing: [grid, pipe, wire] });
		await fireEvent.click(screen.getByRole('button', { name: 'Hide Pipe' }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
		await shown.rerender({ developing: [grid, wire], hidden: [{ id: 'story-2', title: 'Pipe' }] });
		return { shown, onReload };
	}

	it('shows "Hidden. Undo" where the row was after Hide succeeds', async () => {
		await hidePipe(() => jsonResponse(200, { ok: true, state: 'hide', updatedAt: NOW.toISOString() }));
		const line = screen.getByText('Hidden.').closest('[data-undo]') as HTMLElement;
		expect(line).not.toBeNull();
		follows(screen.getByRole('article', { name: 'Grid' }), line);
		follows(line, screen.getByRole('article', { name: 'Wire' }));
		expect(within(line).getByRole('button', { name: 'Undo hiding Pipe' })).toBeVisible();
	});

	it('Undo sends the unhide and reloads', async () => {
		const { onReload } = await hidePipe(({ method }) =>
			method === 'DELETE'
				? jsonResponse(200, { ok: true, state: null, updatedAt: NOW.toISOString() })
				: jsonResponse(200, { ok: true, state: 'hide', updatedAt: NOW.toISOString() }),
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Undo hiding Pipe' }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(2));
		const last = active?.calls.at(-1);
		expect(last).toMatchObject({ url: '/api/stories/story-2/follow-state', method: 'DELETE' });
		expect(screen.queryByText('Hidden.')).toBeNull();
	});

	it('says Unhide failed near the line when Undo fails, and keeps the line', async () => {
		await hidePipe(({ method }) =>
			method === 'DELETE'
				? jsonResponse(503, { ok: false })
				: jsonResponse(200, { ok: true, state: 'hide', updatedAt: NOW.toISOString() }),
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Undo hiding Pipe' }));
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('Unhide failed. Try again.');
		const line = screen.getByText('Hidden.').closest('[data-undo]') as HTMLElement;
		expect(line).toContainElement(alert);
	});

	it('drops the line at the next action, and the hidden list still offers Unhide', async () => {
		await hidePipe(() => jsonResponse(200, { ok: true, state: 'follow', updatedAt: NOW.toISOString() }));
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		expect(screen.queryByText('Hidden.')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'show' }));
		expect(screen.getByRole('button', { name: 'Unhide Pipe' })).toBeVisible();
	});

	it('is gone after a fresh mount (a reload)', async () => {
		const { shown } = await hidePipe(() =>
			jsonResponse(200, { ok: true, state: 'hide', updatedAt: NOW.toISOString() }),
		);
		shown.unmount();
		renderList({ hasAccount: true, developing: [grid, wire], hidden: [{ id: 'story-2', title: 'Pipe' }] });
		expect(screen.queryByText('Hidden.')).toBeNull();
	});
});

describe('removed hub on a branch row (NEWS-337)', () => {
	it('shows "part of <hub>" as plain text with no link when hubLink is false', () => {
		renderList({
			developing: [story({ id: 'b1', title: 'Annex', role: 'branch', hubId: 'h1', hubTitle: 'The hub', hubLink: false })],
		});
		const row = screen.getByRole('article', { name: 'Annex' });
		expect(within(row).getByText(/part of/)).toHaveTextContent('part of The hub');
		expect(within(row).queryByRole('link', { name: 'The hub' })).toBeNull();
		expect(row.textContent).not.toMatch(/Removed/);
	});

	it('still links a live hub', () => {
		renderList({
			developing: [story({ id: 'b1', title: 'Annex', role: 'branch', hubId: 'h1', hubTitle: 'The hub' })],
		});
		expect(screen.getByRole('link', { name: 'The hub' })).toHaveAttribute('href', '/shell/story/h1');
	});

	it('isDashboardStory accepts hubLink false and rejects hubLink true', () => {
		const row = story({ id: 'b1', title: 'Annex', role: 'branch', hubId: 'h1', hubTitle: 'The hub' });
		expect(isDashboardStory({ ...row, hubLink: false })).toBe(true);
		expect(isDashboardStory({ ...row, hubLink: true })).toBe(false);
	});
});

describe('operator removal mark (NEWS-338)', () => {
	it('shows the server line above a removed row; the hidden list and live rows are unmarked', async () => {
		renderList({
			hasAccount: true,
			developing: [
				story({ id: 's1', title: 'Gone story', removed: { text: 'Removed on 2026-12-02: wrong story' } } as never),
				story({ id: 's2', title: 'Live story' }),
			],
			hidden: [{ id: 'h1', title: 'Hidden gone', removed: { text: 'Removed on 2026-12-02: wrong story' } } as never],
		});
		const gone = screen.getByRole('article', { name: 'Gone story' });
		const mark = within(gone).getByText('Removed on 2026-12-02: wrong story');
		expect(mark.compareDocumentPosition(within(gone).getByRole('link', { name: 'Gone story' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(screen.getByRole('article', { name: 'Live story' }).textContent).not.toContain('Removed on');
		await fireEvent.click(screen.getByRole('button', { name: 'show' }));
		expect(screen.getAllByText('Removed on 2026-12-02: wrong story')).toHaveLength(1);
	});
});

describe('parts and the news-only switch (NEWS-340)', () => {
	const fresh = story({ id: 'n1', title: 'Fresh', newCount: 2 });
	const stale = story({ id: 'n0', title: 'Stale', newCount: 0 });
	const calm = story({ id: 'q1', title: 'Calm' });

	it('draws only developing rows, chips and the hidden foot for the developing part', () => {
		renderList({ part: 'developing', hasAccount: true, developing: [fresh], quiet: [calm], hidden: [{ id: 'h', title: 'H' }] });
		expect(screen.getByRole('article', { name: 'Fresh' })).toBeVisible();
		expect(screen.queryByRole('article', { name: 'Calm' })).toBeNull();
		expect(screen.getByRole('group', { name: 'Categories' })).toBeVisible();
		expect(screen.getByText(/1 hidden/)).toBeVisible();
	});

	it('draws only quiet rows, with no chips or hidden foot, for the quiet part', () => {
		renderList({ part: 'quiet', hasAccount: true, developing: [fresh], quiet: [calm], hidden: [{ id: 'h', title: 'H' }] });
		expect(screen.getByRole('article', { name: 'Calm' })).toBeVisible();
		expect(screen.queryByRole('article', { name: 'Fresh' })).toBeNull();
		expect(screen.queryByRole('group', { name: 'Categories' })).toBeNull();
		expect(screen.queryByText(/hidden/)).toBeNull();
		expect(screen.queryByRole('heading', { name: 'Quiet' })).toBeNull();
	});

	it('narrows developing to stories with new entries when the switch is on', () => {
		renderList({ part: 'developing', developing: [fresh, stale], onlyWithNews: true });
		expect(screen.getByRole('article', { name: 'Fresh' })).toBeVisible();
		expect(screen.queryByRole('article', { name: 'Stale' })).toBeNull();
	});

	it('says no developing stories have news when the switch leaves none', () => {
		renderList({ part: 'developing', developing: [stale], onlyWithNews: true });
		expect(screen.getByText('No developing stories have news')).toBeVisible();
		expect(screen.queryByRole('article')).toBeNull();
	});

	it('leaves quiet unchanged when the switch is on', () => {
		renderList({ part: 'quiet', quiet: [calm], onlyWithNews: true });
		expect(screen.getByRole('article', { name: 'Calm' })).toBeVisible();
	});

	it('draws a branch row with a Branch badge and its status for screen readers', () => {
		renderList({
			part: 'developing',
			developing: [story({ id: 'b', title: 'Annex', role: 'branch', status: 'active', hubId: 'h', hubTitle: 'Hub' })],
		});
		const row = screen.getByRole('article', { name: 'Annex' });
		expect(within(row).getByText('Branch')).toBeVisible();
		expect(within(row).getByText('Active')).toBeInTheDocument();
	});
});

describe('Hidden. Undo after a slow hide (NEWS-310)', () => {
	it('does not come back when the reader acted while the hide was in flight', async () => {
		let finish: (response: Response) => void = () => {};
		const slow = new Promise<Response>((resolve) => {
			finish = resolve;
		});
		active = installBriefFetchMock(({ url }) =>
			url.includes('story-2') ? slow : jsonResponse(200, { ok: true, state: 'follow', updatedAt: NOW.toISOString() }),
		);
		const onReload = vi.fn();
		const grid = story({ id: 'story-1', title: 'Grid' });
		const pipe = story({ id: 'story-2', title: 'Pipe' });
		const shown = renderList({ hasAccount: true, onReload, developing: [grid, pipe] });
		await fireEvent.click(screen.getByRole('button', { name: 'Hide Pipe' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Grid' }));
		finish(jsonResponse(200, { ok: true, state: 'hide', updatedAt: NOW.toISOString() }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(2));
		await shown.rerender({ developing: [grid], hidden: [{ id: 'story-2', title: 'Pipe' }] });
		expect(screen.queryByText('Hidden.')).toBeNull();
	});
});

describe("Home's category chips (NEWS-407, NEWS-413)", () => {
	const IRAN = { id: 'iran', name: 'Iran' };
	const GAZA = { id: 'gaza', name: 'Gaza' };
	const UKRAINE = { id: 'ukraine', name: 'Ukraine' };
	const talks = story({ id: 's1', title: 'Talks', categories: [IRAN, UKRAINE] });
	const front = story({ id: 's3', title: 'Front', role: 'branch', categories: [UKRAINE], newCount: 1 });
	const other = story({ id: 's2', title: 'Other' });
	const rows = [talks, other, front];
	const calm = story({ id: 'q1', title: 'Calm', categories: [GAZA, IRAN] });
	// The server's counts also count Quiet stories (they feed the Stories pills); Home does not use them.
	const categories = [
		{ id: 'world', name: 'World', count: 0 },
		{ id: 'iran', name: 'Iran', count: 2 },
		{ id: 'gaza', name: 'Gaza', count: 1 },
		{ id: 'ukraine', name: 'Ukraine', count: 7 },
	];
	const props = { part: 'developing' as const, developing: rows, quiet: [calm], categories, hidden: [], hasAccount: false, onReload: () => {} };
	const chipNames = () =>
		within(screen.getByRole('group', { name: 'Categories' }))
			.getAllByRole('button')
			.map((button) => button.textContent?.trim().replace(/\s+/g, ' '));
	const titles = () => screen.queryAllByRole('article').map((row) => row.querySelector('a')?.textContent);

	it('counts the developing rows in each category, in stored order, with no chip for a Quiet-only one', () => {
		renderList(props);
		expect(chipNames()).toEqual(['All', 'Iran 1', 'Ukraine 2']);
	});

	it('shows exactly the rows a chip counts, in the same order', async () => {
		renderList(props);
		await fireEvent.click(screen.getByRole('button', { name: 'Ukraine 2' }));
		expect(titles()).toEqual(['Talks', 'Front']);
		await fireEvent.click(screen.getByRole('button', { name: 'Iran 1' }));
		expect(titles()).toEqual(['Talks']);
	});

	it('keeps the same numbers when "Only trackers with news" is on', async () => {
		renderList({ ...props, onlyWithNews: true });
		expect(chipNames()).toEqual(['All', 'Iran 1', 'Ukraine 2']);
		await fireEvent.click(screen.getByRole('button', { name: 'Iran 1' }));
		expect(screen.getByText('No developing stories have news')).toBeVisible();
	});

	it('shows only All when no developing row has a category', () => {
		renderList({ ...props, developing: [other] });
		expect(chipNames()).toEqual(['All']);
	});

	it('follows the rows on a reload, and keeps the chosen chip at zero until it is unchosen', async () => {
		const view = renderList(props);
		await fireEvent.click(screen.getByRole('button', { name: 'Iran 1' }));
		await view.rerender({ ...props, developing: [other, front] });
		expect(chipNames()).toEqual(['All', 'Iran 0', 'Ukraine 1']);
		expect(screen.getByRole('button', { name: 'Iran 0' })).toHaveAttribute('aria-pressed', 'true');
		expect(titles()).toEqual([]);
		await fireEvent.click(screen.getByRole('button', { name: 'All' }));
		expect(chipNames()).toEqual(['All', 'Ukraine 1']);
		expect(titles()).toEqual(['Other', 'Front']);
	});

	it('says which category has no developing stories when a reload brings the chosen chip to zero (NEWS-502)', async () => {
		const view = renderList(props);
		await fireEvent.click(screen.getByRole('button', { name: 'Iran 1' }));
		expect(screen.queryByText(/No developing stories in/)).toBeNull();
		// Calm is in Iran but Quiet, so it does not count.
		await view.rerender({ ...props, developing: [other, front] });
		expect(screen.getByText('No developing stories in Iran')).toBeVisible();
		await view.rerender(props);
		expect(screen.queryByText(/No developing stories in/)).toBeNull();
		await view.rerender({ ...props, developing: [other, front] });
		await fireEvent.click(screen.getByRole('button', { name: 'All' }));
		expect(screen.queryByText(/No developing stories in/)).toBeNull();
	});

	it('shows only the category line when the switch is on and the category has no stories', async () => {
		const view = renderList({ ...props, onlyWithNews: true });
		await fireEvent.click(screen.getByRole('button', { name: 'Iran 1' }));
		expect(screen.getByText('No developing stories have news')).toBeVisible();
		expect(screen.queryByText(/No developing stories in/)).toBeNull();
		await view.rerender({ ...props, onlyWithNews: true, developing: [other, front] });
		expect(screen.getByText('No developing stories in Iran')).toBeVisible();
		expect(screen.queryByText('No developing stories have news')).toBeNull();
	});

	it('keeps the chosen chip and its line when a reload leaves no developing story at all', async () => {
		const view = renderList(props);
		await fireEvent.click(screen.getByRole('button', { name: 'Iran 1' }));
		await view.rerender({ ...props, developing: [] });
		expect(chipNames()).toEqual(['All', 'Iran 0']);
		expect(screen.getByText('No developing stories in Iran')).toBeVisible();
		expect(screen.queryByText('nothing yet')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'All' }));
		expect(screen.getByText('nothing yet')).toBeVisible();
		expect(screen.queryByText(/No developing stories in/)).toBeNull();
	});

	it('leaves the line out while "Hidden. Undo" stands where the last row in the category was', async () => {
		active = installBriefFetchMock(() => jsonResponse(200, { ok: true, state: 'hide', updatedAt: NOW.toISOString() }));
		const onReload = vi.fn();
		const view = renderList({ ...props, hasAccount: true, onReload });
		await fireEvent.click(screen.getByRole('button', { name: 'Iran 1' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Hide Talks' }));
		await vi.waitFor(() => expect(onReload).toHaveBeenCalled());
		await view.rerender({ ...props, hasAccount: true, onReload, developing: [other, front] });
		expect(screen.getByText('Hidden.')).toBeVisible();
		expect(screen.queryByText(/No developing stories in/)).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Iran 0' }));
		expect(screen.getByText('No developing stories in Iran')).toBeVisible();
	});
});
