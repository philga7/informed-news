import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import DashboardHome from '$lib/dashboard/DashboardHome.svelte';
import AdminAgentsPage from './AdminAgentsPage.svelte';
import { dayText, feedsProblem, readFeeds, readingText, rowsText, stateText, type Feed, type FeedSource } from './feeds';

/** NEWS-551: how each feed's runs are going, on Agents and Home, for the admin alone. */

// Local times, so the words are the same in every zone.
const local = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute).toISOString();
const NOW = new Date(2026, 11, 30, 17, 0);

const EIA: FeedSource = {
	name: 'EIA', publisher: 'U.S. Energy Information Administration', termsUrl: 'https://www.eia.gov/about/copyrights_reuse.php',
	checkedOn: '2026-12-30', credit: 'Name EIA with the publication date.', limits: null, audience: 'all',
};
const YAHOO: FeedSource = { name: 'Yahoo Finance', publisher: 'Yahoo', termsUrl: null, checkedOn: '2026-12-30', credit: null, limits: 'No terms were found.', audience: 'unsettled' };
const feed = (over: Partial<Feed>): Feed => ({
	id: 'eia', name: 'EIA figure', state: 'ok', reportedAt: local(12, 30, 13), failingSince: null, failureReason: null,
	lastGoodAt: local(12, 30, 13), rows: 314, atLeast: 52, coversTo: '2026-12-25', sources: [EIA], ...over,
});
const NO_READING = { lastGoodAt: null, rows: null, atLeast: null, coversTo: null };
const FAILING = feed({ id: 'bls', name: 'BLS figure', state: 'failing', failingSince: local(12, 29, 13, 30), failureReason: 'BLS did not answer' });
const STOPPED = feed({ id: 'weather', name: 'Weather', state: 'stopped', reportedAt: local(12, 28, 5, 5) });
const UNREAD = feed({ id: 'market', name: 'Market', state: 'unread', lastGoodAt: local(12, 22, 6, 45) });
const WAITING = feed({ id: 'market', name: 'Market', state: 'waiting', reportedAt: null, ...NO_READING, sources: [YAHOO] });

const emptyDashboard = {
	ok: true, developing: [], quiet: [], hidden: [], categories: [], trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null }, breaking: [], cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

let active: ReturnType<typeof installBriefFetchMock> | null = null;
function install(options: { admin?: boolean; feeds?: () => Response } = {}) {
	active = installBriefFetchMock((call) => {
		if (call.url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: options.admin ?? true });
		if (call.url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
		if (call.url === '/api/admin/agents') return jsonResponse(200, { ok: true, agents: [] });
		if (call.url === '/api/admin/missing-links') return jsonResponse(200, { ok: true, stories: [] });
		if (call.url === '/api/admin/feeds') return options.feeds?.() ?? jsonResponse(200, { ok: true, feeds: [FAILING, STOPPED, WAITING, feed({})] });
		return jsonResponse(404, { ok: false });
	});
	return active;
}

afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
	vi.unstubAllGlobals();
});

describe('the words', () => {
	it('says each state', () => {
		expect(stateText(feed({}), NOW)).toBe('OK');
		expect(stateText(FAILING, NOW)).toBe('Failing since Dec 29: BLS did not answer');
		expect(stateText(STOPPED, NOW)).toBe('Not running since Dec 28');
		expect(stateText(UNREAD, NOW)).toBe('No reading since Dec 22');
		expect(stateText(WAITING, NOW)).toBe('No report yet');
		expect(stateText({ ...WAITING, reportedAt: local(12, 30, 6) }, NOW)).toBe('No reading yet');
	});

	it('gives the last reading, its rows and the date it covers', () => {
		expect(readingText(local(12, 30, 13), NOW)).toBe('Today, 1:00 PM');
		expect(readingText(local(12, 28, 13, 30), NOW)).toBe('Dec 28, 1:30 PM');
		expect(rowsText(feed({}))).toBe('314 (at least 52)');
		expect(dayText('2026-12-25', NOW)).toBe('Dec 25');
		expect(dayText('2025-12-25', NOW)).toBe('Dec 25, 2025');
		expect([readingText(null), rowsText(WAITING), dayText(null)]).toEqual(['–', '–', '–']);
	});

	it("gives Home one line for the feeds with a problem, and none when there is none", () => {
		expect(feedsProblem([WAITING, feed({})], NOW)).toBeNull();
		expect(feedsProblem([STOPPED, feed({})], NOW)).toBe('Weather feed has not run since Dec 28');
		expect(feedsProblem([UNREAD, feed({})], NOW)).toBe('Market feed has not read its source since Dec 22');
		expect(feedsProblem([FAILING, WAITING], NOW)).toBe('BLS figure feed has been failing since Dec 29');
		expect(feedsProblem([FAILING, STOPPED, feed({})], NOW)).toBe('2 feeds have a problem: BLS figure, Weather');
	});

	it('is null when the read fails, as on a server that has no feeds yet', async () => {
		install({ feeds: () => jsonResponse(404, { ok: false }) });
		expect(await readFeeds()).toBeNull();
	});

	it('drops a terms link that is not https', async () => {
		install({ feeds: () => jsonResponse(200, { ok: true, feeds: [feed({ sources: [{ ...EIA, termsUrl: 'javascript:alert(1)' }] })] }) });
		expect((await readFeeds())?.[0].sources[0].termsUrl).toBeNull();
	});
});

describe('the Feeds box on Agents', () => {
	it("lists the feeds as sent, and a row opens to its source's record", async () => {
		install();
		render(AdminAgentsPage);
		const box = await screen.findByRole('region', { name: 'Feeds' });
		await within(box).findByText('EIA figure');
		const rows = [...box.querySelectorAll<HTMLElement>('[data-feed]')];
		expect(rows.map((row) => row.dataset.feed)).toEqual(['bls', 'weather', 'market', 'eia']);
		expect(rows[0]).toHaveTextContent(/Failing since .*: BLS did not answer/);
		const eia = rows[3];
		await fireEvent.click(eia.querySelector('summary')!);
		expect(eia).toHaveTextContent('Name EIA with the publication date.');
		expect(eia).toHaveTextContent('All readers');
		expect(eia).toHaveTextContent(/checked Dec 30/);
		expect(within(eia).getByRole('link', { name: 'Read the terms' })).toHaveAttribute('href', EIA.termsUrl);
		expect(rows[2]).toHaveTextContent('Not settled. Settle before other readers');
		expect(rows[2]).toHaveTextContent('None found, checked');
	});

	it('says data unavailable when the feeds cannot be read, and keeps the agents', async () => {
		install({ feeds: () => jsonResponse(503, { ok: false }) });
		render(AdminAgentsPage);
		const box = await screen.findByRole('region', { name: 'Feeds' });
		expect(await within(box).findByText('data unavailable')).toBeInTheDocument();
		expect(await screen.findByText('No agents yet.')).toBeInTheDocument();
	});
});

describe('the line on Home', () => {
	const line = () => document.querySelector<HTMLElement>('[data-feeds-line]');

	it('names the feeds with a problem and links to the box', async () => {
		install();
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Market brief' });
		expect(line()).toHaveTextContent('2 feeds have a problem: BLS figure, Weather.');
		expect(within(line()!).getByRole('link', { name: 'See feeds' })).toHaveAttribute('href', '/shell/admin/agents#feeds');
	});

	it('is not drawn when every feed is fine, or when the read fails', async () => {
		for (const feeds of [() => jsonResponse(200, { ok: true, feeds: [feed({}), WAITING] }), () => jsonResponse(404, { ok: false })]) {
			install({ feeds });
			render(DashboardHome);
			await screen.findByRole('heading', { name: 'Market brief' });
			expect(line()).toBeNull();
			cleanup();
			active?.restore();
		}
	});

	it('is never asked for by a reader', async () => {
		const mock = install({ admin: false });
		render(DashboardHome);
		await vi.waitFor(() => expect(mock.calls.some((call) => call.url === '/api/dashboard')).toBe(true));
		expect(mock.calls.some((call) => call.url === '/api/admin/feeds')).toBe(false);
		expect(line()).toBeNull();
	});
});
