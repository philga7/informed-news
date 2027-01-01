import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REFRESH_POLL_MS } from '$lib/brief/briefClient';
import { installBriefFetchMock, jsonResponse, optedInSettings } from '$lib/brief/fetchMock';
import { REFRESH_RECHECK_MS } from '$lib/shell/refreshWatch';
import DashboardHome from './DashboardHome.svelte';

const emptyDashboard = {
	ok: true,
	developing: [],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

const signedOut = { ok: false, error: 'Unauthorized' };
const signedIn = { ok: true, user: null, admin: true };

const iranTalks = {
	id: 's1',
	title: 'Iran talks',
	role: 'hub' as const,
	status: 'developing' as const,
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
};

// NEWS-458: an account that follows nothing sees the "Your stories" box instead of the Stories panel.
// Tests of that panel follow this one story and read What's moving on All.
const followedFiller = { ...iranTalks, id: 'f0', title: 'Filler', followState: 'follow' as const };

function scopeAll(): void {
	vi.mocked(window.localStorage.getItem).mockImplementation((key: string) =>
		key === 'informed-news:moving-scope' ? 'all' : null,
	);
}

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;

function install(handler: Parameters<typeof installBriefFetchMock>[0]): Mock {
	const mock = installBriefFetchMock(handler);
	active = mock;
	return mock;
}

function deferredResponse() {
	let resolveResponse: (response: Response) => void = () => {};
	const promise = new Promise<Response>((resolve) => {
		resolveResponse = resolve;
	});
	return { promise, resolve: resolveResponse };
}

/** Let an in-flight load apply its view before the assertion. */
async function flushPaint(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

function block(name: string | RegExp) {
	const heading = screen.getByRole('heading', { name });
	// The block is its section; a heading may sit in a header row inside it.
	const region = heading.closest('section') ?? heading.parentElement;
	if (!(region instanceof HTMLElement)) throw new Error(`missing block for ${name}`);
	return within(region);
}

function follows(earlier: HTMLElement, later: HTMLElement): void {
	expect(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
		Node.DOCUMENT_POSITION_FOLLOWING,
	);
}

afterEach(() => {
	if (vi.isMockFunction(window.localStorage.getItem)) vi.mocked(window.localStorage.getItem).mockReset();
	cleanup();
	// A failing test that faked the clock must not leak it into later tests (NEWS-319).
	vi.useRealTimers();
	active?.restore();
	active = null;
});

describe('DashboardHome', () => {
	it('shows the sign-in link and no Stories · following first heading when signed out', async () => {
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(401, signedOut);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		const signIn = await screen.findByRole('link', { name: 'Sign in to see the dashboard' });
		expect(signIn).toHaveAttribute('href', '/shell/sign-in');
		expect(screen.queryByRole('heading', { name: 'Stories · following first' })).not.toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: /^What's moving/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Refreshing…' })).not.toBeInTheDocument();
		expect(screen.queryByText('No fetch yet')).not.toBeInTheDocument();
		expect(screen.queryByText(/Refreshing since/)).not.toBeInTheDocument();
		// The shared header reads the overview itself on mount (NEWS-345); these are the page's reads.
		expect(mock.calls.filter((call) => call.url !== '/api/brief/overview')).toEqual([
			{ url: '/api/me', method: 'GET', body: undefined, credentials: 'include' },
		]);
	});

	it('shows the sign-in link when the dashboard is 401', async () => {
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(401, signedOut);
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		const signIn = await screen.findByRole('link', { name: 'Sign in to see the dashboard' });
		expect(signIn).toHaveAttribute('href', '/shell/sign-in');
		expect(screen.queryByRole('heading', { name: 'Stories · following first' })).not.toBeInTheDocument();
		expect(screen.queryByText('data unavailable')).not.toBeInTheDocument();
		// The shared header reads the overview itself on mount (NEWS-345); these are the page's reads.
		// The admin's missing-links and feeds reads (NEWS-547, NEWS-551) go alongside the dashboard's.
		expect(mock.calls.map((call) => call.url).filter((url) => url !== '/api/brief/overview')).toEqual([
			'/api/me',
			'/api/admin/missing-links',
			'/api/admin/feeds',
			'/api/admin/suggestions',
			'/api/dashboard',
		]);
		expect(mock.calls.every((call) => call.credentials === 'include')).toBe(true);
	});

	it('shows the unreachable state and no Breaking heading when the dashboard is 503 (NEWS-462)', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(503, { ok: false, error: 'data unavailable' });
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText("The news service can't be reached right now.")).toBeVisible();
		expect(screen.getByText(/Trying again in 0:30 · tried 1 time/)).toBeVisible();
		expect(screen.getByRole('button', { name: 'Try again now' })).toBeVisible();
		expect(screen.queryByText('data unavailable')).not.toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: /^What's moving/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('link', { name: 'Sign in to see the dashboard' })).not.toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Home' })).toBeVisible();
	});

	it('says "Something went wrong on our side" when the dashboard body is not ok (NEWS-462)', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, { ok: false, error: 'nope' });
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText('Something went wrong on our side')).toBeVisible();
		expect(screen.queryByRole('heading', { name: /^What's moving/ })).not.toBeInTheDocument();
		expect(screen.queryByText('nope')).not.toBeInTheDocument();
	});

	it('shows an empty dashboard in order, with placeholders and morning cards', async () => {
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		const trackers = await screen.findByText('0 trackers have news');
		const morning = screen.getByRole('heading', { name: 'Morning' });
		const breaking = screen.getByRole('heading', { name: "What's moving" });
		const developing = screen.getByRole('link', { name: 'Browse all stories ›' });
		const topics = screen.getByRole('heading', { name: /^Topics/ });
		const cfp = screen.getByRole('heading', { name: /^CFP/ });

		// The DOM order is the phone's visual order (NEWS-391): trackers, feed, Morning, the link to
		// the Stories page (its panel is opt-in, NEWS-518), then the rail.
		follows(trackers, breaking);
		follows(breaking, morning);
		follows(morning, developing);
		follows(developing, topics);
		follows(topics, cfp);

		expect(block("What's moving").getByText('nothing yet')).toBeVisible();
		expect(block(/^CFP/).getByText('nothing yet')).toBeVisible();
		// No overview here, so the Topics heatmap says My topics could not load (NEWS-312, NEWS-386).
		expect(await block(/^Topics/).findByText('My topics could not be loaded.')).toBeVisible();
		expect(screen.queryByText('Not on this page yet')).not.toBeInTheDocument();

		const cards = ['Weather', 'Market brief', 'OSINT brief'] as const;
		for (const title of cards) {
			expect(block(title).getByText('nothing yet')).toBeVisible();
		}
		follows(screen.getByRole('heading', { name: 'Weather' }), screen.getByRole('heading', { name: 'Market brief' }));
		follows(screen.getByRole('heading', { name: 'Market brief' }), screen.getByRole('heading', { name: 'OSINT brief' }));
		// What's moving, CFP and the three Morning cards.
		expect(screen.getAllByText('nothing yet')).toHaveLength(5);

		expect(screen.queryByText('Missile test headline')).not.toBeInTheDocument();
		expect(screen.queryByText('Roundup headline')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
		// The shared header reads the overview itself on mount (NEWS-345); these are the page's reads.
		expect(mock.calls.filter((call) => call.url !== '/api/brief/overview')).toEqual([
			{ url: '/api/me', method: 'GET', body: undefined, credentials: 'include' },
			{ url: '/api/admin/missing-links', method: 'GET', body: undefined, credentials: 'include' },
			{ url: '/api/admin/feeds', method: 'GET', body: undefined, credentials: 'include' },
			{ url: '/api/admin/suggestions', method: 'GET', body: undefined, credentials: 'include' },
			{ url: '/api/dashboard', method: 'GET', body: undefined, credentials: 'include' },
		]);
		expect(mock.calls.filter((call) => call.url === '/api/brief/overview')).toHaveLength(1);
	});

	it('says 1 tracker has news for a single story and no weather', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') {
				return jsonResponse(200, {
					...emptyDashboard,
					trackers: {
						stories: [{ id: 's1', title: 'Iran talks', newCount: 1 }],
						weather: null,
					},
				});
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText('1 tracker has news')).toBeVisible();
	});

	it('counts trackers from stories and weather', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') {
				return jsonResponse(200, {
					...emptyDashboard,
					trackers: {
						stories: [
							{ id: 's1', title: 'Iran talks', newCount: 2 },
							{ id: 's2', title: 'Grid', newCount: 1 },
						],
						weather: { newCount: 1 },
					},
				});
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText('3 trackers have news')).toBeVisible();
		expect(screen.queryByText('0 trackers have news')).not.toBeInTheDocument();
		// Tracker pills are links since NEWS-340.
		expect(screen.getByRole('link', { name: 'Iran talks +2' })).toHaveAttribute('href', '/shell/story/s1');
	});

	it('hides the empty line when a developing story exists and shows a filled morning card', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' }, admin: true });
			if (url === '/api/me/settings') return optedInSettings({ morning: true });
			if (url === '/api/dashboard') {
				return jsonResponse(200, {
					...emptyDashboard,
					developing: [iranTalks, followedFiller],
					morning: {
						...emptyDashboard.morning,
						osint: {
							id: 'm1',
							postedAt: '2026-11-26T12:00:00.000Z',
							body: 'The morning lead',
							link: null,
							data: null,
						},
					},
				});
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByRole('heading', { name: 'Stories · following first' })).toBeVisible();
		expect(block('Stories · following first').queryByText('nothing yet')).not.toBeInTheDocument();
		expect(block('Stories · following first').getByText('Iran talks')).toBeVisible();
		expect(screen.getByRole('heading', { name: 'OSINT brief' })).toBeVisible();
		expect(block('OSINT brief').queryByText('nothing yet')).not.toBeInTheDocument();
		expect(block('OSINT brief').getByText('The morning lead')).toBeVisible();
		expect(block('Weather').getByText('nothing yet')).toBeVisible();
	});

	it('reloads the dashboard after Follow when the viewer has an account', async () => {
		let dashboardReads = 0;
		const mock = install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' } });
			if (url === '/api/dashboard') {
				dashboardReads += 1;
				return jsonResponse(200, { ...emptyDashboard, developing: [iranTalks] });
			}
			if (url === '/api/stories/s1/follow-state' && method === 'PUT') {
				return jsonResponse(200, {
					ok: true,
					state: 'follow',
					updatedAt: '2026-11-26T15:00:00.000Z',
				});
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		const follow = await screen.findByRole('button', { name: 'Follow Iran talks' });
		expect(dashboardReads).toBe(1);
		await fireEvent.click(follow);
		await vi.waitFor(() => expect(dashboardReads).toBe(2));
		expect(mock.calls.filter((call) => call.url === '/api/stories/s1/follow-state')).toEqual([
			{
				url: '/api/stories/s1/follow-state',
				method: 'PUT',
				body: { state: 'follow' },
				credentials: 'include',
			},
		]);
		expect(mock.calls.filter((call) => call.url === '/api/dashboard')).toHaveLength(2);
		expect(mock.calls.every((call) => call.credentials === 'include')).toBe(true);
	});

	describe('CFP block across reloads', () => {
		const older = {
			id: 'c1',
			roundupAt: '2026-12-02T14:00:00.000Z',
			title: 'Older call',
			url: null,
			topic: null,
			sourceName: null,
			status: null,
		};
		const newer = { ...older, id: 'c2', roundupAt: '2026-12-02T15:00:00.000Z', title: 'Newer call' };

		function installReloading(reads: Array<{ items: unknown[]; newCount: number; readUpTo: string | null }>) {
			let dashboardReads = 0;
			const mock = install(({ url, method }) => {
				if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' } });
				if (url === '/api/dashboard') {
					const read = reads[Math.min(dashboardReads, reads.length - 1)];
					dashboardReads += 1;
					return jsonResponse(200, {
						...emptyDashboard,
						developing: [iranTalks],
						cfp: { ...read, footer: null },
					});
				}
				if (url === '/api/stories/s1/follow-state' && method === 'PUT') {
					return jsonResponse(200, { ok: true, state: 'follow', updatedAt: '2026-12-02T15:00:00.000Z' });
				}
				if (url === '/api/cfp/read-marker' && method === 'PUT') return jsonResponse(200, { ok: true });
				return jsonResponse(404, { ok: false });
			});
			return { mock, reads: () => dashboardReads };
		}

		const markerWrites = (mock: Mock) =>
			mock.calls.filter((call) => call.url === '/api/cfp/read-marker');

		async function reload(count: () => number, before: number) {
			await fireEvent.click(screen.getByRole('button', { name: 'Follow Iran talks' }));
			await vi.waitFor(() => expect(count()).toBe(before + 1));
			await vi.advanceTimersByTimeAsync(0);
		}

		afterEach(() => {
			vi.useRealTimers();
		});

		it('starts afresh when a reload brings new CFP data, so +N can clear', async () => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
			const { mock, reads } = installReloading([
				{ items: [older], newCount: 0, readUpTo: older.roundupAt },
				{ items: [newer, older], newCount: 1, readUpTo: older.roundupAt },
			]);
			render(DashboardHome);
			await vi.waitFor(() => expect(screen.getByRole('heading', { name: /^CFP/ })).toBeVisible());
			await reload(reads, 1);
			await vi.waitFor(() => expect(screen.getByRole('heading', { name: /^CFP.*\+1/ })).toBeVisible());
			expect(screen.getByRole('link', { name: 'CFP roundups +1' })).toBeVisible();
			await vi.advanceTimersByTimeAsync(5100);
			await vi.waitFor(() => expect(markerWrites(mock)).toHaveLength(1));
			expect(markerWrites(mock)[0].body).toEqual({ readUpTo: newer.roundupAt });
			await vi.waitFor(() => expect(screen.getByRole('heading', { name: /^CFP/ }).textContent).not.toMatch(/\+1/));
			// The trackers line follows the block's clear (NEWS-340 review).
			expect(screen.queryByRole('link', { name: 'CFP roundups +1' })).toBeNull();
		});

		it('shows +N again after a clear when a reload brings newer items', async () => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
			const { mock, reads } = installReloading([
				{ items: [older], newCount: 1, readUpTo: null },
				{ items: [newer, older], newCount: 1, readUpTo: older.roundupAt },
			]);
			render(DashboardHome);
			await vi.waitFor(() => expect(screen.getByRole('heading', { name: /^CFP.*\+1/ })).toBeVisible());
			await vi.advanceTimersByTimeAsync(5100);
			await vi.waitFor(() => expect(screen.getByRole('heading', { name: /^CFP/ }).textContent).not.toMatch(/\+1/));
			await reload(reads, 1);
			await vi.waitFor(() => expect(screen.getByRole('heading', { name: /^CFP.*\+1/ })).toBeVisible());
			await vi.advanceTimersByTimeAsync(5100);
			await vi.waitFor(() => expect(markerWrites(mock)).toHaveLength(2));
		});

		it('keeps its cleared state when a reload brings the same CFP data', async () => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
			const same = { items: [older], newCount: 1, readUpTo: null };
			const { mock, reads } = installReloading([same, same]);
			render(DashboardHome);
			await vi.waitFor(() => expect(screen.getByRole('heading', { name: /^CFP.*\+1/ })).toBeVisible());
			await vi.advanceTimersByTimeAsync(5100);
			await vi.waitFor(() => expect(screen.getByRole('heading', { name: /^CFP/ }).textContent).not.toMatch(/\+1/));
			await reload(reads, 1);
			await vi.advanceTimersByTimeAsync(6000);
			expect(screen.getByRole('heading', { name: /^CFP/ }).textContent).not.toMatch(/\+1/);
			expect(markerWrites(mock)).toHaveLength(1);
		});
	});

	describe('Weather +1 (NEWS-347)', () => {
		const card = { id: 'w-1', postedAt: '2026-12-02T11:32:00.000Z', body: 'Weather', link: null, data: null };

		afterEach(() => {
			vi.useRealTimers();
		});

		it('drops Weather from the trackers line once the card has been read, and writes the weather place', async () => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
			const mock = install(({ url, method }) => {
				if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' }, admin: true });
				if (url === '/api/dashboard') {
					return jsonResponse(200, {
						...emptyDashboard,
						trackers: { stories: [], weather: { newCount: 1 } },
						morning: { ...emptyDashboard.morning, weather: card },
					});
				}
				if (url === '/api/weather/read-marker' && method === 'PUT') return jsonResponse(200, { ok: true });
				return jsonResponse(404, { ok: false });
			});
			render(DashboardHome);
			await vi.waitFor(() => expect(screen.getByRole('link', { name: 'Weather +1' })).toBeVisible());
			// Loading the page alone writes nothing.
			await vi.advanceTimersByTimeAsync(1000);
			expect(mock.calls.filter((call) => call.url === '/api/weather/read-marker')).toHaveLength(0);
			expect(screen.getByRole('link', { name: 'Weather +1' })).toBeVisible();
			// jsdom pages cannot scroll, so the short-page timer counts as reading the card.
			await vi.advanceTimersByTimeAsync(4100);
			await vi.waitFor(() =>
				expect(mock.calls.filter((call) => call.url === '/api/weather/read-marker')).toHaveLength(1),
			);
			expect(mock.calls.find((call) => call.url === '/api/weather/read-marker')?.body).toEqual({
				readUpTo: card.postedAt,
			});
			await vi.waitFor(() => expect(screen.queryByRole('link', { name: 'Weather +1' })).toBeNull());
		});
	});

	it('says "Something went wrong on our side" when breaking has a bad shape (NEWS-462)', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') {
				return jsonResponse(200, { ...emptyDashboard, breaking: [{ title: 'Missile test headline' }] });
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText('Something went wrong on our side')).toBeVisible();
		expect(screen.queryByRole('heading', { name: /^What's moving/ })).not.toBeInTheDocument();
	});

	it('says "Something went wrong on our side" when breaking is missing (NEWS-462)', async () => {
		const { breaking: _breaking, ...without } = emptyDashboard;
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, without);
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText('Something went wrong on our side')).toBeVisible();
	});

	it('shows the Breaking rows and drops one after Hide and the reload', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		// Local-field dates keep this independent of the time zone.
		vi.setSystemTime(new Date(2026, 11, 2, 22, 0, 0));
		const row = (id: string, storyId: string | null) => ({
			id,
			occurredAt: new Date(2026, 11, 2, 21, 0, 0).toISOString(),
			headline: `Headline ${id}`,
			label: 'reported',
			sourceName: null,
			via: null,
			url: null,
			storyId,
			entryId: null,
			private: false,
		});
		let reads = 0;
		scopeAll();
		install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' } });
			if (url === '/api/me/settings') return optedInSettings();
			if (url === '/api/dashboard') {
				reads += 1;
				return jsonResponse(
					200,
					reads === 1
						? { ...emptyDashboard, developing: [iranTalks, followedFiller], breaking: [row('b1', 's1'), row('b2', null)] }
						: {
								...emptyDashboard,
								developing: [followedFiller],
								hidden: [{ id: 's1', title: 'Iran talks' }],
								breaking: [row('b2', null)],
							},
				);
			}
			if (url === '/api/stories/s1/follow-state' && method === 'PUT') {
				return jsonResponse(200, { ok: true, state: 'hide', updatedAt: '2026-11-26T15:00:00.000Z' });
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		await screen.findByRole('link', { name: 'Headline b1' });
		const breaking = block("What's moving");
		expect(breaking.getByRole('link', { name: 'Headline b1' })).toHaveAttribute(
			'href',
			'/shell/story/s1',
		);
		expect(breaking.getByText('Headline b2')).toBeVisible();
		expect(breaking.getAllByText('9:00 PM')).toHaveLength(2);

		vi.setSystemTime(new Date(2026, 11, 3, 22, 0, 0));
		await fireEvent.click(screen.getByRole('button', { name: 'Hide Iran talks' }));
		await vi.waitFor(() => expect(reads).toBe(2));
		await vi.waitFor(() =>
			expect(screen.queryByRole('link', { name: 'Headline b1' })).not.toBeInTheDocument(),
		);
		expect(screen.getByText('Headline b2')).toBeVisible();
		expect(screen.getByText('Wed 9:00 PM')).toBeVisible();
		expect(screen.queryByText('9:00 PM')).not.toBeInTheDocument();
		vi.useRealTimers();
	});

	it('does not let an earlier follow reload paint over a later hide', async () => {
		const followReload = deferredResponse();
		const hideReload = deferredResponse();
		let dashboardReads = 0;
		const mock = install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' } });
			if (url === '/api/me/settings') return optedInSettings();
			if (url === '/api/dashboard') {
				dashboardReads += 1;
				if (dashboardReads === 1) {
					return jsonResponse(200, { ...emptyDashboard, developing: [iranTalks, followedFiller] });
				}
				if (dashboardReads === 2) return followReload.promise;
				return hideReload.promise;
			}
			if (url === '/api/stories/s1/follow-state' && method === 'PUT') {
				return jsonResponse(200, {
					ok: true,
					state: 'follow',
					updatedAt: '2026-11-26T15:00:00.000Z',
				});
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		await screen.findByRole('button', { name: 'Follow Iran talks' });
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Iran talks' }));
		await vi.waitFor(() => expect(dashboardReads).toBe(2));
		await fireEvent.click(screen.getByRole('button', { name: 'Hide Iran talks' }));
		await vi.waitFor(() => expect(dashboardReads).toBe(3));

		hideReload.resolve(
			jsonResponse(200, {
				...emptyDashboard,
				hidden: [{ id: 's1', title: 'Iran talks' }],
			}),
		);
		expect(await screen.findByRole('button', { name: 'show' })).toBeVisible();
		expect(screen.queryByRole('article', { name: 'Iran talks' })).not.toBeInTheDocument();

		followReload.resolve(
			jsonResponse(200, {
				...emptyDashboard,
				developing: [{ ...iranTalks, followState: 'follow' }],
			}),
		);
		await flushPaint();

		expect(screen.queryByRole('button', { name: 'Following' })).not.toBeInTheDocument();
		expect(screen.queryByRole('article', { name: 'Iran talks' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'show' })).toBeVisible();
		expect(
			mock.calls
				.filter((call) => call.url === '/api/stories/s1/follow-state')
				.map((call) => call.body),
		).toEqual([{ state: 'follow' }, { state: 'hide' }]);
	});

	it('shows Home, Stories, Topics and Sources in the first render, in the mockup order (NEWS-341, NEWS-342)', () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(401, signedOut);
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(screen.getByRole('heading', { level: 1, name: 'Informed News' })).toBeVisible();
		expect(screen.getByText('informed-news')).toBeVisible();
		expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/shell');
		expect(screen.getByRole('link', { name: 'Topics' })).toHaveAttribute('href', '/shell/topics');
		expect(screen.getByRole('link', { name: 'Stories' })).toHaveAttribute('href', '/shell/stories');
		const nav = screen.getByRole('navigation', { name: 'Main' });
		expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual(['Home', 'Stories', 'Topics', 'Sources']);
		expect(screen.queryByRole('link', { name: 'Brief' })).not.toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: /^What's moving/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Stories · following first' })).not.toBeInTheDocument();
	});
});

const FETCH_AT = '2026-11-12T15:04:00.000Z';
const SINCE_AT = '2026-11-12T18:30:00.000Z';

/** The fixture instants are past days, so the status clock leads with the short weekday. */
function localTime(iso: string): string {
	const at = new Date(iso);
	const weekday = at.toLocaleDateString(undefined, { weekday: 'short' });
	return `${weekday} ${at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

function overviewBody(partial: {
	keysOn: boolean;
	running: boolean;
	runningSince?: string | null;
	last?: { ok: boolean; completedAt: string } | null;
}) {
	return {
		ok: true,
		fixture: true,
		version: '9.9.9',
		signedIn: true,
		keysOn: partial.keysOn,
		refresh: {
			running: partial.running,
			runningSince: partial.runningSince ?? null,
			last: partial.last ?? null,
		},
	};
}

function header(): HTMLElement {
	const element = document.querySelector('header');
	if (!(element instanceof HTMLElement)) throw new Error('missing header');
	return element;
}

describe('DashboardHome refresh status', () => {
	it('shows the overview status on a signed-in empty dashboard and no Version text', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				return jsonResponse(
					200,
					overviewBody({
						keysOn: true,
						running: false,
						last: { ok: true, completedAt: FETCH_AT },
					}),
				);
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText('Last fetch succeeded')).toBeVisible();
		const time = within(header()).getByText(localTime(FETCH_AT));
		expect(time).toHaveAttribute('datetime', FETCH_AT);
		expect(time.textContent?.trim()).not.toBe(FETCH_AT);
		expect(screen.queryByText(/Version/)).not.toBeInTheDocument();
		expect(screen.queryByText('Keys on')).not.toBeInTheDocument();
		expect(screen.queryByText('Provider keys off')).not.toBeInTheDocument();
		expect(screen.getByText('0 trackers have news')).toBeVisible();
	});

	it('shows Refreshing since for a running overview', async () => {
		let posts = 0;
		install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				return jsonResponse(
					200,
					overviewBody({ keysOn: true, running: true, runningSince: SINCE_AT }),
				);
			}
			if (url === '/api/fetch' && method === 'POST') {
				posts += 1;
				return jsonResponse(200, { ok: true });
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText('Refreshing since')).toBeVisible();
		const time = within(header()).getByText(localTime(SINCE_AT));
		expect(time).toHaveAttribute('datetime', SINCE_AT);
		expect(time).toHaveAttribute('title', new Date(SINCE_AT).toLocaleString());
		const button = screen.getByRole('button', { name: 'Refreshing…' });
		expect(button).toBeDisabled();
		await fireEvent.click(button);
		await flushPaint();
		expect(posts).toBe(0);
		expect(screen.getByText('Refreshing since')).toBeVisible();
		expect(screen.queryByText(/Version/)).not.toBeInTheDocument();
	});

	it('POSTs /api/fetch once and keeps Refreshing since when that overview is shown again', async () => {
		let posts = 0;
		const mock = install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				if (posts === 0) {
					return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
				}
				return jsonResponse(
					200,
					overviewBody({ keysOn: true, running: true, runningSince: SINCE_AT }),
				);
			}
			if (url === '/api/fetch' && method === 'POST') {
				posts += 1;
				return jsonResponse(200, { ok: true });
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		const refresh = await screen.findByRole('button', { name: 'Refresh' });
		expect(screen.getByText('No fetch yet')).toBeVisible();
		await fireEvent.click(refresh);
		expect(await screen.findByText('Refreshing since')).toBeVisible();
		expect(within(header()).getByText(localTime(SINCE_AT))).toHaveAttribute('datetime', SINCE_AT);
		expect(mock.calls.filter((call) => call.url === '/api/fetch')).toEqual([
			{ url: '/api/fetch', method: 'POST', body: {}, credentials: 'include' },
		]);
		await fireEvent.click(screen.getByRole('button', { name: 'Refreshing…' }));
		await flushPaint();
		expect(posts).toBe(1);
		expect(screen.getByText('Refreshing since')).toBeVisible();
	});

	it('does not POST when keys are off', async () => {
		let posts = 0;
		install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				return jsonResponse(200, overviewBody({ keysOn: false, running: false }));
			}
			if (url === '/api/fetch' && method === 'POST') {
				posts += 1;
				return jsonResponse(200, { ok: true });
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		const button = await screen.findByRole('button', { name: 'Refresh' });
		expect(button).toBeDisabled();
		expect(screen.getByText('No fetch yet')).toBeVisible();
		await fireEvent.click(button);
		await flushPaint();
		expect(posts).toBe(0);
	});

	it('shows the status but no Refresh to a signed-in reader who is not the admin (NEWS-445)', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, { ...signedIn, admin: false });
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText('No fetch yet')).toBeVisible();
		await flushPaint();
		expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
	});

	it('keeps the previous line and Refresh button when the overview after a click fails', async () => {
		let posts = 0;
		let overviewReads = 0;
		install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				overviewReads += 1;
				if (overviewReads === 1) {
					return jsonResponse(
						200,
						overviewBody({
							keysOn: true,
							running: false,
							last: { ok: true, completedAt: FETCH_AT },
						}),
					);
				}
				return jsonResponse(503, { ok: false });
			}
			if (url === '/api/fetch' && method === 'POST') {
				posts += 1;
				return jsonResponse(200, { ok: true });
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);

		expect(await screen.findByText('Last fetch succeeded')).toBeVisible();
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
		await vi.waitFor(() => expect(overviewReads).toBe(2));
		expect(posts).toBe(1);
		expect(screen.getByText('Last fetch succeeded')).toBeVisible();
		expect(within(header()).getByText(localTime(FETCH_AT))).toHaveAttribute('datetime', FETCH_AT);
		expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
	});

	it('polls a running overview until the fetch succeeds, and stops the poll on unmount', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let overviews = 0;
		let running = true;
		try {
			install(({ url }) => {
				if (url === '/api/me') return jsonResponse(200, signedIn);
				if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
				if (url === '/api/brief/overview') {
					overviews += 1;
					if (running) {
						return jsonResponse(
							200,
							overviewBody({ keysOn: true, running: true, runningSince: SINCE_AT }),
						);
					}
					return jsonResponse(
						200,
						overviewBody({
							keysOn: true,
							running: false,
							last: { ok: true, completedAt: FETCH_AT },
						}),
					);
				}
				return jsonResponse(404, { ok: false });
			});

			const shown = render(DashboardHome);
			expect(await screen.findByText('Refreshing since')).toBeVisible();
			const afterLoad = overviews;
			running = false;
			await vi.advanceTimersByTimeAsync(REFRESH_POLL_MS);
			expect(await screen.findByText('Last fetch succeeded')).toBeVisible();
			expect(within(header()).getByText(localTime(FETCH_AT))).toHaveAttribute('datetime', FETCH_AT);
			expect(overviews).toBe(afterLoad + 1);
			shown.unmount();

			running = true;
			const again = render(DashboardHome);
			expect(await screen.findByText('Refreshing since')).toBeVisible();
			const whileRunning = overviews;
			again.unmount();
			await vi.advanceTimersByTimeAsync(REFRESH_POLL_MS);
			expect(overviews).toBe(whileRunning);
		} finally {
			vi.useRealTimers();
		}
	});

	it('re-reads /api/dashboard every 5 minutes and when the tab becomes visible (NEWS-366)', async () => {
		vi.useFakeTimers();
		let dashboards = 0;
		let overviews = 0;
		try {
			install(({ url }) => {
				if (url === '/api/me') return jsonResponse(200, signedIn);
				if (url === '/api/dashboard') {
					dashboards += 1;
					return jsonResponse(200, emptyDashboard);
				}
				if (url === '/api/brief/overview') {
					overviews += 1;
					return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
				}
				return jsonResponse(404, { ok: false });
			});
			const shown = render(DashboardHome);
			await vi.advanceTimersByTimeAsync(0);
			expect(await screen.findByRole('heading', { name: "What's moving" })).toBeVisible();
			expect(dashboards).toBe(1);
			await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
			expect(dashboards).toBe(2);
			// The header's overview is read again too (once, through the page's load).
			expect(overviews).toBeGreaterThanOrEqual(2);
			vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
			document.dispatchEvent(new Event('visibilitychange'));
			await vi.advanceTimersByTimeAsync(0);
			expect(dashboards).toBe(3);
			shown.unmount();
			await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
			expect(dashboards).toBe(3);
		} finally {
			vi.restoreAllMocks();
			vi.useRealTimers();
		}
	});

	it('keeps the last good dashboard when a 5-minute re-check fails, and signs out on a 401 (NEWS-366)', async () => {
		vi.useFakeTimers();
		let dashboardStatus = 200;
		// NEWS-383: the feed keeps its last list through a failed re-check.
		const item = {
			id: 'b-keep',
			occurredAt: new Date(Date.now() - 60_000).toISOString(),
			headline: 'Kept headline',
			label: 'reported',
			sourceName: null,
			via: null,
			url: null,
			storyId: null,
			entryId: null,
			private: false,
		};
		try {
			install(({ url }) => {
				if (url === '/api/me') return jsonResponse(200, signedIn);
				if (url === '/api/dashboard') {
					return dashboardStatus === 200
						? jsonResponse(200, { ...emptyDashboard, breaking: [item] })
						: jsonResponse(dashboardStatus, { ok: false });
				}
				if (url === '/api/brief/overview') return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
				return jsonResponse(404, { ok: false });
			});
			render(DashboardHome);
			await vi.advanceTimersByTimeAsync(0);
			expect(await screen.findByRole('heading', { name: "What's moving" })).toBeVisible();
			expect(screen.getByText('Kept headline')).toBeVisible();
			// NEWS-462: a lost read retries by itself while the tab is visible; this test is about the 5-minute re-check alone.
			vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
			dashboardStatus = 503;
			await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
			expect(screen.getByRole('heading', { name: "What's moving" })).toBeVisible();
			expect(screen.getByText('Kept headline')).toBeVisible();
			expect(screen.queryByText('data unavailable')).toBeNull();
			dashboardStatus = 401;
			await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
			expect(screen.getByRole('link', { name: 'Sign in to see the dashboard' })).toBeVisible();
		} finally {
			vi.restoreAllMocks();
			vi.useRealTimers();
		}
	});

	it('skips the background re-check while a Follow reload is in flight (NEWS-366)', async () => {
		vi.useFakeTimers();
		let dashboards = 0;
		let releaseReload = null as (() => void) | null;
		try {
			install(async ({ url, method }) => {
				if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' } });
				if (url === '/api/dashboard') {
					dashboards += 1;
					if (dashboards === 2) await new Promise<void>((resolve) => (releaseReload = resolve));
					return jsonResponse(200, { ...emptyDashboard, developing: [iranTalks] });
				}
				if (url === '/api/stories/s1/follow-state' && method === 'PUT') {
					return jsonResponse(200, { ok: true, state: 'follow', updatedAt: '2026-11-26T15:00:00.000Z' });
				}
				if (url === '/api/brief/overview') return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
				return jsonResponse(404, { ok: false });
			});
			render(DashboardHome);
			await vi.advanceTimersByTimeAsync(0);
			const follow = await screen.findByRole('button', { name: 'Follow Iran talks' });
			await fireEvent.click(follow);
			await vi.advanceTimersByTimeAsync(0);
			expect(dashboards).toBe(2);
			// The 5-minute tick lands while the Follow reload is held: no second dashboard read.
			await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
			expect(dashboards).toBe(2);
			releaseReload?.();
			await vi.advanceTimersByTimeAsync(0);
			// With the foreground load done, the next tick re-reads again.
			await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
			expect(dashboards).toBe(3);
		} finally {
			vi.restoreAllMocks();
			vi.useRealTimers();
		}
	});

	it('starts no re-check on a tab-visible event while the Follow request is held (NEWS-369)', async () => {
		vi.useFakeTimers();
		const reads = { me: 0, dashboard: 0, overview: 0 };
		let releaseFollow = null as (() => void) | null;
		try {
			install(async ({ url, method }) => {
				if (url === '/api/me') {
					reads.me += 1;
					return jsonResponse(200, { ok: true, user: { id: 'user-1' } });
				}
				if (url === '/api/dashboard') {
					reads.dashboard += 1;
					return jsonResponse(200, { ...emptyDashboard, developing: [iranTalks] });
				}
				if (url === '/api/stories/s1/follow-state' && method === 'PUT') {
					await new Promise<void>((resolve) => (releaseFollow = resolve));
					return jsonResponse(200, { ok: true, state: 'follow', updatedAt: '2026-11-26T15:00:00.000Z' });
				}
				if (url === '/api/brief/overview') {
					reads.overview += 1;
					return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
				}
				return jsonResponse(404, { ok: false });
			});
			render(DashboardHome);
			await vi.advanceTimersByTimeAsync(0);
			const follow = await screen.findByRole('button', { name: 'Follow Iran talks' });
			const before = { ...reads };
			await fireEvent.click(follow);
			await vi.advanceTimersByTimeAsync(0);
			// The tab becomes visible while the Follow request is held: no re-check starts.
			vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
			document.dispatchEvent(new Event('visibilitychange'));
			await vi.advanceTimersByTimeAsync(0);
			expect(reads).toEqual(before);
			releaseFollow?.();
			await vi.advanceTimersByTimeAsync(0);
			// After Follow, the one foreground reload reads each once, not twice.
			expect(reads.me).toBe(before.me + 1);
			expect(reads.dashboard).toBe(before.dashboard + 1);
		} finally {
			vi.restoreAllMocks();
			vi.useRealTimers();
		}
	});

	it('re-reads the overview on a failed background dashboard read, and holds one re-check at a time (NEWS-366)', async () => {
		vi.useFakeTimers();
		let dashboardStatus = 200;
		let overviews = 0;
		let releaseOverview = null as (() => void) | null;
		let holdOverview = false;
		try {
			install(async ({ url }) => {
				if (url === '/api/me') return jsonResponse(200, signedIn);
				if (url === '/api/dashboard') {
					return dashboardStatus === 200 ? jsonResponse(200, emptyDashboard) : jsonResponse(dashboardStatus, { ok: false });
				}
				if (url === '/api/brief/overview') {
					overviews += 1;
					if (holdOverview) await new Promise<void>((resolve) => (releaseOverview = resolve));
					return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
				}
				return jsonResponse(404, { ok: false });
			});
			render(DashboardHome);
			await vi.advanceTimersByTimeAsync(0);
			expect(await screen.findByRole('heading', { name: "What's moving" })).toBeVisible();
			const afterLoad = overviews;
			// NEWS-462: a lost read retries by itself while the tab is visible; this test is about the 5-minute re-check alone.
			vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
			dashboardStatus = 503;
			await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
			expect(screen.getByRole('heading', { name: "What's moving" })).toBeVisible();
			expect(overviews).toBeGreaterThan(afterLoad);

			// The re-check waits for the overview read, so a tab-visible event during it adds none.
			dashboardStatus = 200;
			holdOverview = true;
			const beforeHeld = overviews;
			await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
			expect(overviews).toBe(beforeHeld + 1);
			vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
			document.dispatchEvent(new Event('visibilitychange'));
			await vi.advanceTimersByTimeAsync(0);
			expect(overviews).toBe(beforeHeld + 1);
			holdOverview = false;
			releaseOverview?.();
			await vi.advanceTimersByTimeAsync(0);
		} finally {
			vi.restoreAllMocks();
			vi.useRealTimers();
		}
	});

	it('settles a refresh POST that does not succeed instead of leaving Refreshing up', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const finishedAt = '2026-11-12T19:10:00.000Z';
		let posts = 0;
		let overviews = 0;
		try {
			install(({ url, method }) => {
				if (url === '/api/me') return jsonResponse(200, signedIn);
				if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
				if (url === '/api/brief/overview') {
					overviews += 1;
					if (posts === 0) {
						return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
					}
					if (overviews === 2) {
						return jsonResponse(
							200,
							overviewBody({ keysOn: true, running: true, runningSince: SINCE_AT }),
						);
					}
					return jsonResponse(
						200,
						overviewBody({
							keysOn: true,
							running: false,
							last: { ok: true, completedAt: finishedAt },
						}),
					);
				}
				if (url === '/api/fetch' && method === 'POST') {
					posts += 1;
					return jsonResponse(502, { ok: false });
				}
				return jsonResponse(404, { ok: false });
			});

			render(DashboardHome);
			expect(await screen.findByText('No fetch yet')).toBeVisible();
			await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
			await vi.waitFor(() => expect(overviews).toBe(2));
			expect(screen.getByRole('button', { name: 'Refreshing…' })).toBeDisabled();
			await vi.advanceTimersByTimeAsync(REFRESH_POLL_MS);
			expect(await screen.findByText('Last fetch succeeded')).toBeVisible();
			expect(within(header()).getByText(localTime(finishedAt))).toHaveAttribute('datetime', finishedAt);
			expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
			expect(posts).toBe(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it.each([
		['a refresh POST that never started', 502],
		['a refresh POST that is rejected', 500],
	])('shows Refresh failed for %s', async (_name, status) => {
		install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
			}
			if (url === '/api/fetch' && method === 'POST') return jsonResponse(status, { ok: false });
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);
		await fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
		expect(await screen.findByText('Refresh failed. Try again.')).toBeVisible();
		await fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
		expect(await screen.findByText('Refresh failed. Try again.')).toBeVisible();
	});

	describe('Refresh failed after a later run (NEWS-291)', () => {
		function failThenLoad(laterRun: () => { ok: boolean; completedAt: string } | null) {
			let failed = false;
			install(({ url, method }) => {
				if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' }, admin: true });
				if (url === '/api/dashboard') return jsonResponse(200, { ...emptyDashboard, developing: [iranTalks] });
				if (url === '/api/brief/overview') {
					return jsonResponse(
						200,
						overviewBody({ keysOn: true, running: false, last: failed ? laterRun() : null }),
					);
				}
				if (url === '/api/fetch' && method === 'POST') {
					failed = true;
					return jsonResponse(502, { ok: false });
				}
				if (url === '/api/stories/s1/follow-state' && method === 'PUT') {
					return jsonResponse(200, { ok: true, state: 'follow', updatedAt: '2026-11-26T15:00:00.000Z' });
				}
				return jsonResponse(404, { ok: false });
			});
		}

		it('clears the message when a later load shows a successful run that ended after the failure', async () => {
			let later: { ok: boolean; completedAt: string } | null = null;
			failThenLoad(() => later);
			render(DashboardHome);
			await fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
			expect(await screen.findByText('Refresh failed. Try again.')).toBeVisible();
			later = { ok: true, completedAt: new Date(Date.now() + 60_000).toISOString() };
			await fireEvent.click(screen.getByRole('button', { name: 'Follow Iran talks' }));
			expect(await screen.findByText('Last fetch succeeded')).toBeVisible();
			await vi.waitFor(() =>
				expect(screen.queryByText('Refresh failed. Try again.')).not.toBeInTheDocument(),
			);
		});

		it('keeps the message while no newer successful run has been reported, by the server clock', async () => {
			// The last successful run known at the failure is the baseline; the browser clock is not used.
			// The server clock runs ten minutes ahead of the browser's, so this run looks "later" to Date.now().
			const known = { ok: true, completedAt: new Date(Date.now() + 600_000).toISOString() };
			install(({ url, method }) => {
				if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' }, admin: true });
				if (url === '/api/dashboard') return jsonResponse(200, { ...emptyDashboard, developing: [iranTalks] });
				if (url === '/api/brief/overview') return jsonResponse(200, overviewBody({ keysOn: true, running: false, last: known }));
				if (url === '/api/fetch' && method === 'POST') return jsonResponse(502, { ok: false });
				if (url === '/api/stories/s1/follow-state' && method === 'PUT') {
					return jsonResponse(200, { ok: true, state: 'follow', updatedAt: '2026-11-26T15:00:00.000Z' });
				}
				return jsonResponse(404, { ok: false });
			});
			render(DashboardHome);
			await fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
			expect(await screen.findByText('Refresh failed. Try again.')).toBeVisible();
			await fireEvent.click(screen.getByRole('button', { name: 'Follow Iran talks' }));
			await flushPaint();
			await flushPaint();
			expect(screen.getByText('Refresh failed. Try again.')).toBeVisible();
		});
	});

	it('fills the Topics heatmap from the overview and the reader topic states, hidden topics left out (NEWS-386)', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				return jsonResponse(200, {
					...overviewBody({ keysOn: false, running: false }),
					topics: [
						{ topicId: 'israel', name: 'Israel politics', level: 'core', shown: 6, filteredOut: 41, lastNewAt: null, keywords: [] },
						{ topicId: 'fed', name: 'Fed & rates', level: 'watch', shown: 0, filteredOut: 12, lastNewAt: null, keywords: [] },
						{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 9, filteredOut: 63, lastNewAt: null, keywords: [] },
					],
				});
			}
			if (url === '/api/topic-states') {
				return jsonResponse(200, { ok: true, states: [{ topicId: 'iran', state: 'hide' }, { topicId: 'fed', state: 'follow' }] });
			}
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);
		const list = await screen.findByRole('list', { name: 'Topics' });
		const names = [...list.querySelectorAll('.name')].map((el) => el.textContent);
		expect(names).toEqual(['Fed & rates', 'Israel politics']);
		expect(block(/^Topics/).getByText('6 shown · 41 out')).toBeVisible();
		expect(screen.getByRole('link', { name: 'Open Israel politics' })).toHaveAttribute('href', '/shell/topics/israel');
		expect(screen.getByRole('link', { name: 'All topics ›' })).toHaveAttribute('href', '/shell/topics');
		expect(screen.queryByText('Iran war')).not.toBeInTheDocument();
		// The old list's hidden line and Unhide stay on All topics.
		expect(screen.queryByRole('button', { name: 'Show' })).not.toBeInTheDocument();
	});

	it('paints the first view with My topics in when the topic states land within the wait: no neutral tiles (NEWS-410)', async () => {
		let tilesSeen = 0;
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				return jsonResponse(200, {
					...overviewBody({ keysOn: false, running: false }),
					topics: [{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 9, filteredOut: 63, lastNewAt: null, keywords: [] }],
				});
			}
			if (url === '/api/topic-states') {
				return new Promise<Response>((resolve) =>
					setTimeout(() => resolve(jsonResponse(200, { ok: true, states: [] })), 200),
				);
			}
			return jsonResponse(404, { ok: false });
		});
		const { container } = render(DashboardHome);
		const observer = new MutationObserver(() => {
			tilesSeen += container.querySelectorAll('[data-testid="topics-heatmap"] [data-skeleton="tile"]').length;
		});
		observer.observe(container, { childList: true, subtree: true });
		await screen.findByRole('heading', { name: /^Topics/ });
		expect(await block(/^Topics/).findByTitle('Iran war')).toBeVisible();
		observer.disconnect();
		expect(tilesSeen).toBe(0);
	});

	it('keeps the Topics heatmap to neutral tiles until the reader topic states land, past the first view\'s wait (NEWS-386, NEWS-410)', async () => {
		let releaseStates: (() => void) | null = null;
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				return jsonResponse(200, {
					...overviewBody({ keysOn: false, running: false }),
					topics: [{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 9, filteredOut: 63, lastNewAt: null, keywords: [] }],
				});
			}
			if (url === '/api/topic-states') {
				return new Promise<Response>((resolve) => {
					releaseStates = () => resolve(jsonResponse(200, { ok: true, states: [{ topicId: 'iran', state: 'hide' }] }));
				});
			}
			return jsonResponse(404, { ok: false });
		});

		const { container } = render(DashboardHome);
		// The first view waits up to 1.5 s for the states (NEWS-410), then paints with neutral tiles.
		await screen.findByRole('heading', { name: /^Topics/ }, { timeout: 3000 });
		await vi.waitFor(() => expect(releaseStates).not.toBeNull());
		const topics = container.querySelector('[data-area="topics"]');
		expect(topics?.querySelectorAll('[data-skeleton="tile"]').length).toBeGreaterThan(0);
		expect(topics?.textContent).not.toContain('Iran war');
		(releaseStates as unknown as () => void)();
		expect(await block(/^Topics/).findByText('Nothing new: no topic shown an item in 2 days.')).toBeVisible();
		expect(container.textContent).not.toContain('Iran war');
		// The first read, past the wait, fills the heatmap: the states are read once.
		expect(mock.calls.filter((call) => call.url === '/api/topic-states')).toHaveLength(1);
	});

	it('waits for My topics when the overview lands after the dashboard, as on a real reload (NEWS-410)', async () => {
		let tilesSeen = 0;
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				return new Promise<Response>((resolve) =>
					setTimeout(
						() =>
							resolve(
								jsonResponse(200, {
									...overviewBody({ keysOn: false, running: false }),
									topics: [{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 9, filteredOut: 63, lastNewAt: null, keywords: [] }],
								}),
							),
						300,
					),
				);
			}
			if (url === '/api/topic-states') return jsonResponse(200, { ok: true, states: [] });
			return jsonResponse(404, { ok: false });
		});
		const { container } = render(DashboardHome);
		const observer = new MutationObserver(() => {
			tilesSeen += container.querySelectorAll('[data-testid="topics-heatmap"] [data-skeleton="tile"]').length;
		});
		observer.observe(container, { childList: true, subtree: true });
		await screen.findByRole('heading', { name: /^Topics/ }, { timeout: 3000 });
		expect(await block(/^Topics/).findByTitle('Iran war')).toBeVisible();
		observer.disconnect();
		expect(tilesSeen).toBe(0);
		expect(mock.calls.filter((call) => call.url === '/api/topic-states')).toHaveLength(1);
	});

	it('shows the login line, not Refresh failed, when the refresh POST is 401', async () => {
		install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
			if (url === '/api/brief/overview') {
				return jsonResponse(200, overviewBody({ keysOn: true, running: false }));
			}
			if (url === '/api/fetch' && method === 'POST') return jsonResponse(401, { ok: false });
			return jsonResponse(404, { ok: false });
		});

		render(DashboardHome);
		await fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
		const login = await screen.findByRole('link', { name: 'Log in on Topics to refresh' });
		expect(login).toHaveAttribute('href', '/shell/sign-in');
		expect(login.closest('[role="alert"]')).not.toBeNull();
		expect(screen.queryByText('Refresh failed. Try again.')).not.toBeInTheDocument();
	});
});

describe('dashboard layout pieces (NEWS-340)', () => {
	const fresh = { ...iranTalks, id: 'n1', title: 'Fresh', newCount: 2 };
	const stale = { ...iranTalks, id: 'n0', title: 'Stale', newCount: 0, followState: 'follow' as const };
	const updates = {
		storiesAt: '2026-11-12T21:00:00.000Z',
		cfpAt: '2026-11-12T21:02:00.000Z',
		alertsAt: null,
	};

	function serveHome(account: boolean, dashboard: Record<string, unknown> = {}) {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: account ? { id: 'user-1' } : null });
			if (url === '/api/me/settings') return optedInSettings();
			if (url === '/api/dashboard') {
				return jsonResponse(200, { ...emptyDashboard, developing: [fresh, stale], updates, ...dashboard });
			}
			if (url === '/api/brief/overview') {
				return jsonResponse(200, {
					...overviewBody({ keysOn: true, running: false, last: { ok: true, completedAt: FETCH_AT } }),
					refresh: {
						running: false,
						runningSince: null,
						last: { ok: true, completedAt: FETCH_AT },
						nextAt: '2026-11-13T14:00:00.000Z',
					},
				});
			}
			return jsonResponse(404, { ok: false });
		});
	}

	// The shared test setup stubs localStorage with no-op mocks; these tests need it to keep values.
	let stored: Map<string, string>;
	beforeEach(() => {
		stored = new Map();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => stored.get(key) ?? null,
			setItem: (key: string, value: string) => void stored.set(key, value),
			removeItem: (key: string) => void stored.delete(key),
			clear: () => stored.clear(),
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('narrows Developing with the switch and remembers it in this browser', async () => {
		serveHome(true);
		const first = render(DashboardHome);
		const toggle = await screen.findByRole('switch', { name: 'Only trackers with news' });
		expect(screen.getByRole('article', { name: 'Stale' })).toBeVisible();
		await fireEvent.click(toggle);
		expect(screen.queryByRole('article', { name: 'Stale' })).toBeNull();
		expect(screen.getByRole('article', { name: 'Fresh' })).toBeVisible();
		first.unmount();

		render(DashboardHome);
		expect(await screen.findByRole('switch', { name: 'Only trackers with news' })).toHaveAttribute(
			'aria-checked',
			'true',
		);
		expect(screen.queryByRole('article', { name: 'Stale' })).toBeNull();
	});

	it('hides the switch for the password-only sign-in', async () => {
		window.localStorage.setItem('informed-news:only-trackers-with-news', 'true');
		serveHome(false);
		render(DashboardHome);
		expect(await screen.findByRole('heading', { name: "What's moving" })).toBeVisible();
		expect(screen.queryByRole('switch')).toBeNull();
	});

	it('shows the update times, the next run and a green dot after a successful run', async () => {
		serveHome(true);
		render(DashboardHome);
		const stories = (await screen.findByText('Stories updated')).closest('.part') as HTMLElement;
		const time = within(stories).getByText(localTime(updates.storiesAt));
		// NEWS-390: the wide-screen label rides beside it; CSS shows one of the two.
		expect(within(stories).getByText('Updated')).toHaveClass('lbl-short');
		expect(time).toHaveAttribute('datetime', updates.storiesAt);
		expect(within(header()).getByText('CFP', { selector: '.lbl-long' })).toBeVisible();
		expect(within(header()).getByText('next', { selector: '.lbl-long' })).toBeVisible();
		expect(within(header()).queryByText('weather alerts')).toBeNull();
		expect(header().querySelector('.dot')).toHaveAttribute('data-state', 'ok');
	});

	it('counts the CFP +N on the trackers line and links it to the CFP block', async () => {
		serveHome(true, {
			cfp: {
				items: [{ id: 'c1', roundupAt: '2026-11-12T21:00:00.000Z', title: 'One', url: null, topic: null, sourceName: null, status: null }],
				newCount: 1,
				readUpTo: null,
				footer: null,
			},
		});
		render(DashboardHome);
		const pill = await screen.findByRole('link', { name: 'CFP roundups +1' });
		expect(pill).toHaveAttribute('href', '#cfp');
		expect(document.getElementById('cfp')).not.toBeNull();
	});
});

describe('one action rule across the Developing and Quiet boxes (NEWS-310, NEWS-292)', () => {
	it('ends a Quiet "Hidden. Undo" line when you act in Developing', async () => {
		const calm = { ...iranTalks, id: 'q1', title: 'Calm', readUpTo: '2026-11-26T15:00:00.000Z' };
		const busy = { ...iranTalks, id: 'd1', title: 'Busy', newCount: 1 };
		const mine = followedFiller;
		let hidden = false;
		install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' } });
			if (url === '/api/me/settings') return optedInSettings();
			if (url === '/api/dashboard') {
				return jsonResponse(200, {
					...emptyDashboard,
					developing: [busy, mine],
					quiet: hidden ? [] : [calm],
					hidden: hidden ? [{ id: 'q1', title: 'Calm' }] : [],
				});
			}
			if (url.endsWith('/follow-state') && method === 'PUT') {
				if (url.includes('q1')) hidden = true;
				return jsonResponse(200, { ok: true, state: 'hide', updatedAt: '2026-11-26T15:00:00.000Z' });
			}
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		// Quiet is folded in the rail since NEWS-382; the reader opens it first.
		await fireEvent.click(await screen.findByText(/^Quiet · no change since you read them/));
		await fireEvent.click(await screen.findByRole('button', { name: 'Hide Calm' }));
		expect(await screen.findByRole('button', { name: 'Undo hiding Calm' })).toBeVisible();
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Busy' }));
		await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Undo hiding Calm' })).toBeNull());
	});
});

describe('one Home for every account (NEWS-459)', () => {
	const tester = { ok: true, user: { id: 'u-tester' }, admin: false };
	const operator = { ok: true, user: { id: 'u-phil' }, admin: true };
	const settings = (panels: Record<string, boolean>) => ({ ok: true, panels });
	const testerPanels = { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true };
	const followed = { ...iranTalks, followState: 'follow' as const, newCount: 2, latestEntryAt: '2026-12-01T10:00:00.000Z' };
	const item = (id: string, storyId: string | null) => ({
		id,
		occurredAt: '2026-12-01T09:00:00.000Z',
		headline: `Headline ${id}`,
		label: 'reported',
		sourceName: null,
		via: null,
		url: null,
		storyId,
		entryId: null,
		private: false,
	});

	function serve(me: unknown, panels: unknown, dashboard: unknown) {
		return install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, me);
			if (url === '/api/me/settings') return panels === null ? jsonResponse(503, { ok: false }) : jsonResponse(200, panels);
			if (url === '/api/dashboard') return jsonResponse(200, dashboard);
			return jsonResponse(404, { ok: false });
		});
	}

	// The shared test setup stubs localStorage with no-op mocks; the remembered choice needs a real store.
	beforeEach(() => {
		const stored = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => stored.get(key) ?? null,
			setItem: (key: string, value: string) => void stored.set(key, value),
			removeItem: (key: string) => void stored.delete(key),
			clear: () => stored.clear(),
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('titles the story box "Stories · following first"', async () => {
		serve(tester, settings(testerPanels), emptyDashboard);
		render(DashboardHome);
		expect(await screen.findByRole('heading', { name: 'Stories · following first' })).toBeVisible();
		expect(screen.queryByRole('heading', { name: 'Developing' + ' stories' })).not.toBeInTheDocument();
	});

	it('never shows Morning to an account whose settings do not list it, even if the dashboard sent it', async () => {
		serve(tester, settings(testerPanels), emptyDashboard);
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Stories · following first' });
		expect(screen.queryByRole('heading', { name: 'Morning' })).not.toBeInTheDocument();
	});

	it('shows Morning to the operator when it is on, and hides it when the operator turns it off', async () => {
		serve(operator, settings({ ...testerPanels, morning: true }), emptyDashboard);
		render(DashboardHome);
		expect(await screen.findByRole('heading', { name: 'Morning' })).toBeVisible();
		cleanup();
		active?.restore();
		serve(operator, settings({ ...testerPanels, morning: false }), emptyDashboard);
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Stories · following first' });
		expect(screen.queryByRole('heading', { name: 'Morning' })).not.toBeInTheDocument();
	});

	it('keeps Morning for the admin when there are no settings to read', async () => {
		serve(operator, null, emptyDashboard);
		render(DashboardHome);
		expect(await screen.findByRole('heading', { name: 'Morning' })).toBeVisible();
	});

	it('draws Home when the dashboard sends no Morning at all (another account, NEWS-446)', async () => {
		const { morning: _morning, ...noMorning } = emptyDashboard;
		serve(tester, settings(testerPanels), noMorning);
		render(DashboardHome);
		expect(await screen.findByRole('heading', { name: 'Stories · following first' })).toBeVisible();
		expect(screen.queryByText('data unavailable')).not.toBeInTheDocument();
	});

	it('draws no Morning strip, Weather pill or Market read when the dashboard leaves Morning out, whatever the settings say (NEWS-446)', async () => {
		const { morning: _morning, ...noMorning } = emptyDashboard;
		const mock = serve(operator, settings({ ...testerPanels, morning: true }), {
			...noMorning,
			trackers: { stories: [], weather: null },
		});
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Stories · following first' });
		await flushPaint();
		expect(screen.queryByRole('heading', { name: 'Morning' })).not.toBeInTheDocument();
		expect(document.querySelector('[data-area="morning"]')).toBeNull();
		expect(screen.queryByRole('link', { name: /Weather/ })).not.toBeInTheDocument();
		expect(mock.calls.some((call) => call.url.startsWith('/api/morning/'))).toBe(false);
		expect(document.querySelector('.dash .grid')?.getAttribute('style') ?? '').not.toContain('morning');
	});

	it('lays the grid out for the panels drawn, so a hidden panel leaves no empty row (NEWS-459)', async () => {
		serve(tester, settings({ ...testerPanels, moving: false }), emptyDashboard);
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Stories · following first' });
		const grid = document.querySelector<HTMLElement>('.dash .grid');
		const style = grid?.getAttribute('style') ?? '';
		expect(style).toContain("--areas-wide: 'trackers trackers' 'developing right'");
		expect(style).toContain('--rows-wide: auto 1fr');
		expect(style).toContain("--areas-narrow: 'trackers' 'developing' 'topics' 'cfp' 'quiet'");
	});

	it('keeps the last good settings when a later settings read fails, so a hidden panel stays hidden (NEWS-459)', async () => {
		let settingsReads = 0;
		install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, tester);
			if (url === '/api/me/settings') {
				settingsReads += 1;
				return settingsReads === 1 ? jsonResponse(200, settings({ ...testerPanels, cfp: false })) : jsonResponse(503, { ok: false });
			}
			if (url === '/api/dashboard') return jsonResponse(200, { ...emptyDashboard, developing: [iranTalks, followedFiller] });
			if (url === '/api/stories/s1/follow-state' && method === 'PUT') {
				return jsonResponse(200, { ok: true, state: 'follow', updatedAt: '2026-12-18T15:00:00.000Z' });
			}
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Stories · following first' });
		expect(screen.queryByRole('heading', { name: /^CFP/ })).not.toBeInTheDocument();
		// Follow reloads Home; this time the settings read fails.
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Iran talks' }));
		await vi.waitFor(() => expect(settingsReads).toBeGreaterThanOrEqual(2));
		await flushPaint();
		expect(screen.queryByRole('heading', { name: /^CFP/ })).not.toBeInTheDocument();
	});

	it('leaves out a panel the settings turn off', async () => {
		serve(tester, settings({ ...testerPanels, cfp: false }), emptyDashboard);
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Stories · following first' });
		expect(screen.queryByRole('heading', { name: /^CFP/ })).not.toBeInTheDocument();
	});

	it('What\'s moving starts on Yours for an account that follows something, and All shows the rest', async () => {
		serve(tester, settings(testerPanels), {
			...emptyDashboard,
			developing: [followed],
			breaking: [item('b-mine', 's1'), item('b-other', 'elsewhere')],
		});
		const first = render(DashboardHome);
		const moving = await screen.findByRole('heading', { name: "What's moving · yours" });
		const feed = within(moving.closest('section') as HTMLElement);
		expect(await feed.findByText('Headline b-mine')).toBeVisible();
		expect(feed.queryByText('Headline b-other')).not.toBeInTheDocument();
		expect(feed.getByRole('button', { name: 'Yours' })).toHaveAttribute('aria-pressed', 'true');
		await fireEvent.click(feed.getByRole('button', { name: 'All' }));
		expect(await feed.findByText('Headline b-other')).toBeVisible();
		expect(screen.getByRole('heading', { name: "What's moving" })).toBeVisible();
		first.unmount();

		// Remembered in this browser.
		render(DashboardHome);
		const again = await screen.findByRole('heading', { name: "What's moving" });
		expect(within(again.closest('section') as HTMLElement).getByRole('button', { name: 'All' })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
	});

	it('an empty Yours says so and offers All (NEWS-459)', async () => {
		const quietFollow = { ...iranTalks, followState: 'follow' as const };
		serve(tester, settings(testerPanels), { ...emptyDashboard, quiet: [quietFollow], breaking: [item('b-other', 'elsewhere')] });
		render(DashboardHome);
		const moving = await screen.findByRole('heading', { name: "What's moving · yours" });
		const feed = within(moving.closest('section') as HTMLElement);
		expect(feed.getByText(/Nothing new in the stories you follow/)).toBeVisible();
		expect(feed.queryByText('nothing yet')).not.toBeInTheDocument();
		await fireEvent.click(feed.getByRole('button', { name: 'Show all' }));
		expect(await feed.findByText('Headline b-other')).toBeVisible();
		expect(feed.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
	});

	it('starts on All for an account that follows nothing', async () => {
		serve(tester, settings(testerPanels), { ...emptyDashboard, breaking: [item('b-other', 'elsewhere')] });
		render(DashboardHome);
		const moving = await screen.findByRole('heading', { name: /What's moving/ });
		const feed = within(moving.closest('section') as HTMLElement);
		expect(await feed.findByText('Headline b-other')).toBeVisible();
		expect(feed.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
	});
});
