import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse, optedInSettings } from '$lib/brief/fetchMock';
import { resetSkippedForTests } from '$lib/firstRun/firstRun';
import DashboardHome from './DashboardHome.svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
}));

/** NEWS-458: Home with nothing followed, and the first sign-in redirect to the picker. */

function story(id: string, title: string, over: Record<string, unknown> = {}) {
	return {
		id,
		title,
		role: 'hub' as const,
		status: 'developing' as const,
		nowSummary: null,
		latestEntryAt: '2026-12-01T10:00:00.000Z',
		latestEntryPrecision: 'time' as const,
		newCount: 0,
		readUpTo: null,
		categories: [{ id: 'el', name: 'Elections' }],
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
		...over,
	};
}

const dashboard = {
	ok: true,
	developing: [
		story('a', 'Oldest', { latestEntryAt: '2026-11-01T10:00:00.000Z' }),
		story('b', 'Second', { latestEntryAt: '2026-12-02T10:00:00.000Z' }),
		story('c', 'Third', { latestEntryAt: '2026-12-03T10:00:00.000Z' }),
		story('d', 'Fourth', { latestEntryAt: '2026-12-04T10:00:00.000Z' }),
		story('e', 'Newest', { latestEntryAt: '2026-12-05T10:00:00.000Z' }),
	],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

const overview = {
	ok: true,
	signedIn: true,
	topics: [
		{
			topicId: 'iran',
			name: 'Iran war',
			level: 'core',
			shown: 1,
			filteredOut: 0,
			lastNewAt: null,
			keywords: [],
		},
	],
};

const tester = { ok: true, user: { id: 'u-tester' }, admin: false };
const operator = { ok: true, user: { id: 'u-phil' }, admin: true };

let restore: (() => void) | null = null;

const emptyStories = {
	ok: true,
	stories: [],
	hidden: [],
	categories: [],
	closedCount: 0,
};

function serve(
	me: unknown,
	body: Record<string, unknown> = dashboard,
	states: unknown[] = [],
	stories: Record<string, unknown> = emptyStories,
) {
	const mock = installBriefFetchMock(({ url, method }) => {
		if (url === '/api/me') return jsonResponse(200, me);
		if (url === '/api/dashboard') return jsonResponse(200, body);
		if (url === '/api/brief/overview') return jsonResponse(200, overview);
		if (url === '/api/topic-states') return jsonResponse(200, { ok: true, states });
		if (url === '/api/stories?closed=1') return jsonResponse(200, stories);
		if (url === '/api/me/settings') return optedInSettings();
		if (url.endsWith('/follow-state') && method === 'PUT') return jsonResponse(200, { ok: true, state: 'follow' });
		return jsonResponse(404, { ok: false });
	});
	restore = mock.restore;
	return mock;
}

beforeEach(() => {
	vi.mocked(goto).mockClear();
	window.sessionStorage.clear();
	resetSkippedForTests();
});

afterEach(() => {
	cleanup();
	restore?.();
	restore = null;
});

describe('Home with nothing followed (NEWS-458)', () => {
	it("shows the four newest stories with Follow, in place of the Stories panel, and starts What's moving on All", async () => {
		serve(tester);
		render(DashboardHome);

		const heading = await screen.findByRole('heading', {
			name: 'Your stories · 0 new',
		});
		const box = within(heading.closest('section') as HTMLElement);
		expect(box.getByText("You're not following any stories yet.")).toBeVisible();
		const titles = box
			.getAllByRole('link', { name: /^(Newest|Fourth|Third|Second|Oldest)$/ })
			.map((a) => a.textContent);
		expect(titles).toEqual(['Newest', 'Fourth', 'Third', 'Second']);
		expect(box.getAllByRole('button', { name: /^Follow / })).toHaveLength(4);
		expect(box.getByRole('link', { name: 'Browse all 5 stories ›' })).toHaveAttribute('href', '/shell/stories');
		expect(box.getByRole('link', { name: 'Pick several at once ›' })).toHaveAttribute('href', '/shell/welcome');
		expect(screen.queryByRole('heading', { name: 'Stories · following first' })).not.toBeInTheDocument();
		expect(screen.getByRole('heading', { name: "What's moving" })).toBeVisible();
		expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
	});

	it('follows with the existing route and reloads', async () => {
		let reads = 0;
		const mock = installBriefFetchMock(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, operator);
			if (url === '/api/dashboard') {
				reads += 1;
				return jsonResponse(200, dashboard);
			}
			if (url.endsWith('/follow-state') && method === 'PUT') return jsonResponse(200, { ok: true, state: 'follow' });
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		render(DashboardHome);

		await fireEvent.click(await screen.findByRole('button', { name: 'Follow Newest' }));
		await waitFor(() => expect(reads).toBe(2));
		expect(mock.calls.filter((call) => call.url === '/api/stories/e/follow-state')).toEqual([
			{
				url: '/api/stories/e/follow-state',
				method: 'PUT',
				body: { state: 'follow' },
				credentials: 'include',
			},
		]);
	});

	it('has the picker link for an account but not for the operator, whom the picker sends back to Home', async () => {
		serve(operator);
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Your stories · 0 new' });
		expect(screen.getByRole('link', { name: 'Browse all 5 stories ›' })).toBeVisible();
		expect(screen.queryByRole('link', { name: 'Pick several at once ›' })).not.toBeInTheDocument();
	});

	it('ignores a second tap while a Follow is in flight', async () => {
		let release: (response: Response) => void = () => {};
		const held = new Promise<Response>((resolve) => (release = resolve));
		const mock = installBriefFetchMock(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, operator);
			if (url === '/api/dashboard') return jsonResponse(200, dashboard);
			if (url.endsWith('/follow-state') && method === 'PUT') return held;
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		render(DashboardHome);
		const follow = await screen.findByRole('button', { name: 'Follow Newest' });
		await fireEvent.click(follow);
		await fireEvent.click(follow);
		expect(mock.calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
		release(jsonResponse(200, { ok: true, state: 'follow' }));
	});

	it('says so when a Follow fails', async () => {
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, operator);
			if (url === '/api/dashboard') return jsonResponse(200, dashboard);
			return jsonResponse(503, { ok: false });
		});
		restore = mock.restore;
		render(DashboardHome);
		await fireEvent.click(await screen.findByRole('button', { name: 'Follow Newest' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Follow failed. Try again.');
	});

	it('gives way to the normal panels once a story is followed', async () => {
		serve(tester, {
			...dashboard,
			developing: [story('a', 'Mine', { followState: 'follow' })],
		});
		render(DashboardHome);
		expect(await screen.findByRole('heading', { name: 'Stories · following first' })).toBeVisible();
		expect(screen.queryByRole('heading', { name: 'Your stories · 0 new' })).not.toBeInTheDocument();
	});

	it('is not drawn when there is no story to offer', async () => {
		serve(tester, { ...dashboard, developing: [] });
		render(DashboardHome);
		expect(await screen.findByRole('heading', { name: 'Stories · following first' })).toBeVisible();
		expect(screen.queryByRole('heading', { name: 'Your stories · 0 new' })).not.toBeInTheDocument();
	});
});

/** My topics has loaded (its topic-states read is the last input to the picker check). */
async function settled(): Promise<void> {
	const heatmap = await screen.findByTestId('topics-heatmap');
	// The skeleton's key placeholder is gone once the My topics read has landed (or failed).
	await waitFor(() => expect(heatmap.querySelector('.placeholder')).toBeNull());
	// Let the closed-stories confirm (a fetch and a microtask chain) run before a negative check.
	for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('the first sign-in redirect (NEWS-458)', () => {
	it('goes to the picker for an account with no follows, no topic states and no read place', async () => {
		serve(tester);
		render(DashboardHome);
		await waitFor(() =>
			expect(goto).toHaveBeenCalledWith('/shell/welcome', {
				replaceState: true,
			}),
		);
	});

	it('never sends the operator there', async () => {
		serve(operator);
		render(DashboardHome);
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send an account that follows a topic', async () => {
		serve(tester, dashboard, [{ topicId: 'iran', state: 'follow' }]);
		render(DashboardHome);
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send an account with a read place', async () => {
		serve(tester, {
			...dashboard,
			cfp: { ...dashboard.cfp, readUpTo: '2026-12-01T09:00:00.000Z' },
		});
		render(DashboardHome);
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send an account after Skip for now', async () => {
		window.sessionStorage.setItem('informed-news:first-run-skipped', 'true');
		serve(tester);
		render(DashboardHome);
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send a sign-in whose topic states cannot be read', async () => {
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, tester);
			if (url === '/api/dashboard') return jsonResponse(200, dashboard);
			if (url === '/api/brief/overview') return jsonResponse(200, overview);
			return jsonResponse(503, { ok: false });
		});
		restore = mock.restore;
		render(DashboardHome);
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send an account whose only story is hidden', async () => {
		serve(tester, { ...dashboard, hidden: [{ id: 'z', title: 'Gone' }] });
		render(DashboardHome);
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send an account with a story-level read place', async () => {
		serve(tester, {
			...dashboard,
			developing: [...dashboard.developing, story('r', 'Read one', { readUpTo: '2026-12-01T09:00:00.000Z' })],
		});
		render(DashboardHome);
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send an account that owns a private story', async () => {
		serve(tester, {
			...dashboard,
			developing: [...dashboard.developing, story('p', 'Private one', { private: true, mine: true })],
		});
		render(DashboardHome);
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send an account whose only follow is on a closed story', async () => {
		const mock = serve(tester, dashboard, [], {
			...emptyStories,
			stories: [story('x', 'Closed one', { status: 'closed', followState: 'follow' })],
			closedCount: 1,
		});
		render(DashboardHome);
		await waitFor(() => expect(mock.calls.some((call) => call.url === '/api/stories?closed=1')).toBe(true));
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send a sign-in when the closed-stories read fails', async () => {
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, tester);
			if (url === '/api/dashboard') return jsonResponse(200, dashboard);
			if (url === '/api/brief/overview') return jsonResponse(200, overview);
			if (url === '/api/topic-states') return jsonResponse(200, { ok: true, states: [] });
			return jsonResponse(503, { ok: false });
		});
		restore = mock.restore;
		render(DashboardHome);
		await waitFor(() => expect(mock.calls.some((call) => call.url === '/api/stories?closed=1')).toBe(true));
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not redirect on a reload after the reader unfollows their only story', async () => {
		let followed = true;
		let reads = 0;
		const mock = installBriefFetchMock(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, tester);
			if (url === '/api/me/settings') return optedInSettings();
			if (url === '/api/dashboard') {
				reads += 1;
				return jsonResponse(200, {
					...dashboard,
					developing: followed
						? [story('a', 'Mine', { followState: 'follow' }), ...dashboard.developing.slice(1)]
						: dashboard.developing,
				});
			}
			if (url === '/api/brief/overview') return jsonResponse(200, overview);
			if (url === '/api/topic-states') return jsonResponse(200, { ok: true, states: [] });
			if (url === '/api/stories?closed=1') return jsonResponse(200, emptyStories);
			if (url.endsWith('/follow-state') && method === 'DELETE') {
				followed = false;
				return jsonResponse(200, { ok: true });
			}
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Stories · following first' });
		await settled();
		await fireEvent.click(await screen.findByRole('button', { name: 'Following Mine' }));
		await waitFor(() => expect(reads).toBeGreaterThanOrEqual(2));
		await screen.findByRole('heading', { name: 'Your stories · 0 new' });
		await settled();
		expect(goto).not.toHaveBeenCalled();
	});
});
