import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse, optedInSettings } from '$lib/brief/fetchMock';
import { REFRESH_RECHECK_MS } from '$lib/shell/refreshWatch';
import DashboardHome from './DashboardHome.svelte';

/** NEWS-462: the unreachable, offline and "went wrong on our side" states on Home. */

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
const account = { ok: true, user: { email: 'a@b.co' }, admin: false };
const iran = {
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

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;
function install(handler: Parameters<typeof installBriefFetchMock>[0]): Mock {
	active = installBriefFetchMock(handler);
	return active;
}
function setOnline(value: boolean): void {
	Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value });
}

const UNREACHABLE = "The news service can't be reached right now.";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	active?.restore();
	active = null;
	setOnline(true);
});

describe('Home failure states (NEWS-462)', () => {
	it.each([
		[502, UNREACHABLE],
		[503, UNREACHABLE],
		[504, UNREACHABLE],
		[500, 'Something went wrong on our side'],
		[501, 'Something went wrong on our side'],
	])('a dashboard %i shows "%s"', async (status, text) => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, account);
			if (url === '/api/dashboard') return jsonResponse(status, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		expect(await screen.findByText(text)).toBeVisible();
		expect(screen.queryByText('data unavailable')).not.toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: /^What's moving/ })).not.toBeInTheDocument();
	});

	it('a dashboard body that will not parse says "went wrong on our side"', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, account);
			if (url === '/api/dashboard') return new Response('<html>oops', { status: 200 });
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		expect(await screen.findByText('Something went wrong on our side')).toBeVisible();
	});

	it('a fetch that throws shows the unreachable state with the header chip', async () => {
		install(({ url }) => {
			if (url === '/api/me') throw new TypeError('Failed to fetch');
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		expect(await screen.findByText(UNREACHABLE)).toBeVisible();
		expect(screen.getByText('Your stories and read places are safe. Try again in a minute or two.')).toBeVisible();
		expect(screen.getByText("● can't reach")).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument();
	});

	it('a failed /api/me gives the same state as a failed dashboard read', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(503, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		expect(await screen.findByText(UNREACHABLE)).toBeVisible();
	});

	it('a 401 is still the sign-in link', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(401, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		expect(await screen.findByRole('link', { name: 'Sign in to see the dashboard' })).toBeVisible();
	});

	it('an offline device says "You\'re offline"', async () => {
		setOnline(false);
		install(() => {
			throw new TypeError('Failed to fetch');
		});
		render(DashboardHome);
		expect(await screen.findByText("You're offline")).toBeVisible();
		expect(screen.queryByText(UNREACHABLE)).not.toBeInTheDocument();
	});

	it('"Try again now" reads again at once and the page comes back', async () => {
		let up = false;
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, account);
			if (url === '/api/dashboard') return up ? jsonResponse(200, emptyDashboard) : jsonResponse(503, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		await screen.findByText(UNREACHABLE);
		up = true;
		await fireEvent.click(screen.getByRole('button', { name: 'Try again now' }));
		expect(await screen.findByRole('heading', { name: /^What's moving/ })).toBeVisible();
		expect(screen.queryByText(UNREACHABLE)).not.toBeInTheDocument();
		expect(mock.calls.filter((call) => call.url === '/api/dashboard')).toHaveLength(2);
	});

	it('tries again by itself after 30s, then 60s, then every 2 minutes', async () => {
		vi.useFakeTimers();
		const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, account);
			if (url === '/api/dashboard') return jsonResponse(503, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		const reads = () => mock.calls.filter((call) => call.url === '/api/dashboard').length;
		render(DashboardHome);
		await vi.advanceTimersByTimeAsync(100);
		expect(reads()).toBe(1);
		expect(screen.getByText(/tried 1 time/)).toBeVisible();
		await vi.advanceTimersByTimeAsync(29_000);
		expect(reads()).toBe(1);
		await vi.advanceTimersByTimeAsync(2_000);
		expect(reads()).toBe(2);
		expect(screen.getByText(/Trying again in 1:0\d · tried 2 times/)).toBeVisible();
		await vi.advanceTimersByTimeAsync(58_000);
		expect(reads()).toBe(2);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(reads()).toBe(3);
		await vi.advanceTimersByTimeAsync(119_000);
		expect(reads()).toBe(3);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(reads()).toBe(4);
		hidden.mockRestore();
	});

	it('does not try again while the tab is hidden', async () => {
		vi.useFakeTimers();
		const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, account);
			if (url === '/api/dashboard') return jsonResponse(503, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		await vi.advanceTimersByTimeAsync(200_000);
		expect(mock.calls.filter((call) => call.url === '/api/dashboard')).toHaveLength(1);
		hidden.mockRestore();
	});

	it('turns Follow off in "Your stories" too when a read is lost on a Home with nothing followed', async () => {
		vi.useFakeTimers();
		const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
		let up = true;
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, account);
			if (url === '/api/dashboard') {
				return up ? jsonResponse(200, { ...emptyDashboard, developing: [iran] }) : jsonResponse(503, { ok: false });
			}
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		await vi.advanceTimersByTimeAsync(2000);
		expect(await screen.findByRole('button', { name: 'Follow Iran talks' })).toBeEnabled();

		up = false;
		await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
		expect(document.querySelector('[data-lost]')).not.toBeNull();
		expect(screen.getByRole('button', { name: 'Follow Iran talks' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Follow Iran talks' })).toHaveAttribute('title');
		hidden.mockRestore();
	});

	it('keeps the last good view with a line, and turns Follow and Hide off, when a read is lost', async () => {
		vi.useFakeTimers();
		const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
		let up = true;
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, account);
			if (url === '/api/me/settings') return optedInSettings();
			if (url === '/api/dashboard') {
				// A followed story keeps Home out of the empty "Your stories" state (NEWS-458).
				const followed = { ...iran, id: 's2', title: 'Gaza truce', followState: 'follow' as const };
				return up ? jsonResponse(200, { ...emptyDashboard, developing: [iran, followed] }) : jsonResponse(503, { ok: false });
			}
			return jsonResponse(404, { ok: false });
		});
		render(DashboardHome);
		await vi.advanceTimersByTimeAsync(2000);
		expect(await screen.findByRole('button', { name: 'Follow Iran talks' })).toBeEnabled();

		up = false;
		await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
		expect(document.querySelector('[data-lost]')).toHaveTextContent(
			/^Can't reach the news service\. Showing what you had at \d{1,2}:\d{2}/,
		);
		expect(screen.getByRole('link', { name: 'Iran talks' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Follow Iran talks' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Hide Iran talks' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Follow Iran talks' })).toHaveAttribute('title');

		up = true;
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await vi.advanceTimersByTimeAsync(100);
		expect(screen.queryByText(/Showing what you had at/)).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Follow Iran talks' })).toBeEnabled();
		hidden.mockRestore();
	});
});
