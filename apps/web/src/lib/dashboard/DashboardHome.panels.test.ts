import { cleanup, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import DashboardHome from './DashboardHome.svelte';

/** NEWS-518: the Stories and Quiet panels are opt-in, so a followed story is not listed three times. */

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
		categories: [],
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
		story('s1', 'Iran talks', { followState: 'follow', newCount: 2 }),
		story('s2', 'Grid outage', { latestEntryAt: '2026-12-02T10:00:00.000Z' }),
	],
	quiet: [story('q1', 'Budget vote', { followState: 'follow', readUpTo: '2026-12-01T10:00:00.000Z' })],
	hidden: [],
	categories: [],
	trackers: { stories: [{ id: 's1', title: 'Iran talks', newCount: 2 }], weather: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

const account = { ok: true, user: { id: 'u1' }, admin: false };
/** What the server answers for an account that has chosen nothing. */
const DEFAULTS = { trackers: true, moving: true, stories: false, topics: true, cfp: true, quiet: false };

let restore: (() => void) | null = null;

function serve(options: { me?: unknown; panels?: Record<string, boolean> | null; body?: Record<string, unknown> } = {}) {
	const { me = account, panels = DEFAULTS, body = dashboard } = options;
	restore = installBriefFetchMock(({ url }) => {
		if (url === '/api/me') return jsonResponse(200, me);
		if (url === '/api/dashboard') return jsonResponse(200, body);
		if (url === '/api/me/settings' && panels !== null) return jsonResponse(200, { ok: true, panels });
		return jsonResponse(503, { ok: false });
	}).restore;
}

afterEach(() => {
	cleanup();
	restore?.();
	restore = null;
});

const area = (name: string) => document.querySelector<HTMLElement>(`[data-area="${name}"]`);
const ready = () => screen.findByText(/trackers? ha(s|ve) news/);
const storiesHeading = () => screen.queryByRole('heading', { name: 'Stories · following first' });
const quietHeading = () => screen.queryByRole('heading', { name: /^Quiet/ });

describe('Home without the Stories and Quiet panels (NEWS-518)', () => {
	it("shows a followed story with news in the trackers line and What's moving only", async () => {
		serve();
		render(DashboardHome);
		await ready();
		expect(within(area('trackers')!).getByRole('link', { name: 'Iran talks +2' })).toBeVisible();
		expect(within(area('moving')!).getByRole('link', { name: 'Iran talks' })).toBeVisible();
		expect(screen.getAllByRole('link', { name: /Iran talks/ })).toHaveLength(2);
		expect(storiesHeading()).toBeNull();
		expect(quietHeading()).toBeNull();
		expect(screen.queryByText('Budget vote')).toBeNull();
	});

	it('links to the Stories page where the panel would be', async () => {
		serve();
		render(DashboardHome);
		await ready();
		const link = within(area('developing')!).getByRole('link', { name: 'Browse all stories ›' });
		expect(link).toHaveAttribute('href', '/shell/stories');
	});

	it('leaves out "Only trackers with news", which narrows only the Stories panel', async () => {
		serve();
		render(DashboardHome);
		await ready();
		expect(screen.queryByRole('switch')).toBeNull();
		cleanup();
		restore?.();
		serve({ panels: { ...DEFAULTS, stories: true } });
		render(DashboardHome);
		expect(await screen.findByRole('switch', { name: 'Only trackers with news' })).toBeVisible();
	});

	it('leaves them out when there are no settings: a failed read, or a sign-in with no account', async () => {
		serve({ panels: null });
		render(DashboardHome);
		await ready();
		expect(storiesHeading()).toBeNull();
		expect(quietHeading()).toBeNull();
		cleanup();
		restore?.();
		serve({ me: { ok: true, user: null, admin: true }, panels: null });
		render(DashboardHome);
		await ready();
		expect(storiesHeading()).toBeNull();
		expect(quietHeading()).toBeNull();
		expect(screen.getByRole('link', { name: 'Browse all stories ›' })).toBeVisible();
	});

	it('draws each one the account turned on', async () => {
		serve({ panels: { ...DEFAULTS, stories: true } });
		render(DashboardHome);
		await ready();
		expect(storiesHeading()).toBeVisible();
		expect(quietHeading()).toBeNull();
		expect(screen.queryByRole('link', { name: 'Browse all stories ›' })).toBeNull();
		cleanup();
		restore?.();
		serve({ panels: { ...DEFAULTS, quiet: true } });
		render(DashboardHome);
		await ready();
		expect(storiesHeading()).toBeNull();
		expect(quietHeading()).toBeVisible();
	});

	it('still offers the "Your stories" box to an account that follows nothing', async () => {
		serve({ body: { ...dashboard, developing: [story('s2', 'Grid outage')], quiet: [], trackers: { stories: [], weather: null } } });
		render(DashboardHome);
		expect(await screen.findByRole('heading', { name: 'Your stories · 0 new' })).toBeVisible();
		await waitFor(() => expect(screen.getByRole('button', { name: 'Follow Grid outage' })).toBeVisible());
		expect(storiesHeading()).toBeNull();
		expect(quietHeading()).toBeNull();
		// The box has its own link to the Stories page.
		expect(screen.queryByRole('link', { name: 'Browse all stories ›' })).toBeNull();
	});
});
