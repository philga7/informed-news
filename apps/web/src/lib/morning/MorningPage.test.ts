import { cleanup, render, screen, within } from '@testing-library/svelte';
import { page } from '$app/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import MorningPage from './MorningPage.svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
	replaceState: vi.fn(),
}));

const SECTIONS = [
	{ heading: 'Intel', body: 'Washington is pairing talks with force protection.\nTehran denies any talks.', sources: [{ label: 'Reuters', url: 'https://example.com/r' }, { label: 'IRNA' }] },
	{ heading: 'Work', body: 'Gulf shipping risk stays high.', sources: [{ label: 'Bad', url: 'javascript:alert(1)' }] },
	{ heading: 'Indo-Pacific', body: 'Beijing is signaling.' },
	{ heading: 'SOUTHCOM AOR', body: 'Interdictions continue.' },
];

function answer(card: string, over: Record<string, unknown> = {}, data: unknown = null): Record<string, unknown> {
	return {
		ok: true,
		card,
		requestedDate: '2026-11-12',
		date: '2026-11-12',
		asOf: false,
		item: { id: `grok:morning:${card}:2026-11-12`, body: `The ${card} short version.`, link: null, postedAt: '2026-11-12T12:00:00.000Z', data },
		writtenBy: { name: 'News Desk Bot' },
		prevDate: '2026-11-11',
		nextDate: null,
		sameDay: {},
		recentDays: ['2026-11-09', '2026-11-11', '2026-11-12'],
		...over,
	};
}

const WEATHER = {
	unit: 'F',
	issuedAt: '2026-11-12T11:32:00Z',
	days: ['2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16'],
	locations: [
		{ name: 'Jefferson', now: { temp: 52, conditions: 'clear', rainChancePct: 7 }, days: [{ high: 64, low: 54 }, { high: 55, low: 42 }, { high: 55, low: 38 }, { high: 54, low: 32 }, { high: 58, low: 41 }], note: 'Fri night 35, patchy frost (NWS)' },
		{ name: 'Dahlonega', days: [{ high: 57, low: 51 }, { high: 51, low: 40 }, { high: 50, low: 39 }, { high: 53, low: 27 }, { high: 56, low: 35 }], alert: 'Freeze Watch: lows to 29, 2-8 AM Sat' },
	],
};

const MARKET = {
	quotes: [
		{ label: 'S&P', value: 7520.93, changePct: -0.38 },
		{ label: 'Nasdaq', value: 25065.88, changePct: -0.74 },
		{ label: 'VIX', value: 18.65 },
		{ label: 'Dow', value: 48310.12, changePct: -0.21 },
	],
	notes: ['Needs attention: SPG, RSI 79.6, trim candidate.', 'Notable holding: NVDA +3.7% premarket.'],
};

function install(routes: Record<string, [number, unknown]>) {
	return installBriefFetchMock(({ url }) => {
		const hit = routes[url];
		if (hit !== undefined) return jsonResponse(hit[0], hit[1]);
		return jsonResponse(401, { ok: false });
	});
}

function at(card: string, date = '2026-11-12'): void {
	page.params.card = card;
	page.params.date = date;
	page.url.href = `http://localhost/shell/morning/${card}/${date}`;
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('Morning detail page (NEWS-368)', () => {
	it('draws the OSINT page: header, On the card, four sections with sources, the day strip', async () => {
		at('osint');
		install({ '/api/morning/osint/2026-11-12': [200, answer('osint', {}, { watch: 'whether US aircraft return to UK bases.', sections: SECTIONS })] });
		render(MorningPage);
		expect(await screen.findByRole('heading', { level: 1, name: 'OSINT brief · Thu Nov 12' })).toBeVisible();
		expect(screen.getByText(/Posted 7:00 AM ET/)).toHaveTextContent('Posted 7:00 AM ET · by News Desk Bot · grok:morning:osint:2026-11-12 · 4 sections');
		const card = screen.getByRole('region', { name: 'On the card' });
		expect(within(card).getByText('The osint short version.')).toBeVisible();
		expect(within(card).getByText('Watch: whether US aircraft return to UK bases.')).toBeVisible();
		expect(screen.getByText('Desk briefs · 4 sections')).toBeVisible();
		const sections = document.querySelectorAll('[data-section]');
		expect(sections).toHaveLength(4);
		const first = within(sections[0] as HTMLElement);
		expect(first.getByText('Intel')).toBeVisible();
		expect(first.getByText('1 of 4')).toBeVisible();
		expect(first.getByText('Tehran denies any talks.')).toBeVisible();
		expect(first.getByRole('link', { name: /Reuters/ })).toHaveAttribute('href', 'https://example.com/r');
		expect(first.getByText('IRNA').closest('a')).toBeNull();
		expect(within(sections[1] as HTMLElement).getByText('Bad').closest('a')).toBeNull();
		expect(screen.getByRole('link', { name: '← Wed Nov 11' })).toHaveAttribute('href', '/shell/morning/osint/2026-11-11');
		// NEWS-419: the card ended; its past pages say so and promise no next day.
		expect(screen.getByText('The OSINT brief is no longer written. Past ones stay here.')).toBeVisible();
		expect(screen.getByText('none later →')).toBeVisible();
		expect(screen.queryByText(/not yet/)).toBeNull();
		const strip = screen.getByRole('navigation', { name: 'Recent days' });
		const days = within(strip).getAllByRole('link');
		expect(days).toHaveLength(7);
		expect(days[6]).toHaveAttribute('aria-current', 'page');
		expect(days[0]).toHaveAttribute('data-posted', 'false');
		expect(days[3]).toHaveAttribute('data-posted', 'true');
		const pills = within(screen.getByRole('navigation', { name: 'Same day' })).getAllByRole('link');
		expect(pills.map((pill) => pill.textContent?.trim())).toEqual(['OSINT', 'Weather', 'Market']);
		expect(pills[0]).toHaveAttribute('aria-current', 'page');
		expect(pills[1]).toHaveAttribute('href', '/shell/morning/weather/2026-11-12');
		expect(screen.getByRole('link', { name: '← Home' })).toHaveAttribute('href', '/shell');
	});

	it('a missing day shows the latest earlier post with the as-of line; a card with no sections still has a page', async () => {
		at('osint', '2026-11-13');
		install({
			'/api/morning/osint/2026-11-13': [200, answer('osint', { requestedDate: '2026-11-13', date: '2026-11-10', asOf: true, prevDate: '2026-11-09', nextDate: '2026-11-12' })],
		});
		render(MorningPage);
		expect(await screen.findByText('As of Tue Nov 10: no OSINT brief on Fri Nov 13.')).toBeVisible();
		expect(screen.getByRole('heading', { level: 1, name: 'OSINT brief · Tue Nov 10' })).toBeVisible();
		expect(screen.queryByText(/sections/i)).toBeNull();
		expect(screen.getByRole('link', { name: 'Thu Nov 12 →' })).toHaveAttribute('href', '/shell/morning/osint/2026-11-12');
	});

	it('on an as-of day with nothing later, "not yet" names the day after the one asked for', async () => {
		at('weather', '2026-11-14');
		install({ '/api/morning/weather/2026-11-14': [200, answer('weather', { requestedDate: '2026-11-14', date: '2026-11-12', asOf: true, nextDate: null })] });
		render(MorningPage);
		expect(await screen.findByText('Sun Nov 15 → not yet')).toBeVisible();
	});

	it('a date that is not a date is not fetched', async () => {
		at('osint', '..%3F');
		const mock = install({});
		render(MorningPage);
		expect(await screen.findByText('“..%3F” is not a date.')).toBeVisible();
		expect(mock.calls.filter((call) => call.url.startsWith('/api/morning'))).toHaveLength(0);
	});

	it('Weather shows every place and day, alerts in amber, and its written summary', async () => {
		at('weather');
		install({ '/api/morning/weather/2026-11-12': [200, answer('weather', {}, WEATHER)] });
		render(MorningPage);
		const grid = await screen.findByRole('table', { name: /Forecast/ });
		expect(within(grid).getAllByRole('columnheader').map((h) => h.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			'Place',
			'Now',
			'Thu 12',
			'Fri 13',
			'Sat 14',
			'Sun 15',
			'Mon 16',
		]);
		expect(within(grid).getByText('58/41')).toBeVisible();
		expect(within(grid).getByText('52° clear · rain 7%')).toBeVisible();
		expect(within(grid).getByText('Freeze Watch: lows to 29, 2-8 AM Sat')).toHaveAttribute('data-tone', 'alert');
		expect(within(grid).getByText('Fri night 35, patchy frost (NWS)')).toBeVisible();
		expect(screen.getByText('Forecast · 2 places × 5 days · °F')).toBeVisible();
		expect(within(screen.getByRole('region', { name: 'On the card' })).getByText('The weather short version.')).toBeVisible();
	});

	it('Market shows every quote with the card three marked, and every note', async () => {
		at('market');
		install({ '/api/morning/market/2026-11-12': [200, answer('market', {}, MARKET)] });
		render(MorningPage);
		const table = await screen.findByRole('table', { name: /All quotes/ });
		const rows = within(table).getAllByRole('row').slice(1);
		expect(rows.map((row) => [...row.children].map((cell) => cell.textContent?.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' '))).toEqual([
			'S&P on card 7,520.93 -0.38%',
			'Nasdaq on card 25,065.88 -0.74%',
			'VIX on card 18.65',
			'Dow 48,310.12 -0.21%',
		]);
		expect(screen.getByText('All quotes · 4 of 20 max')).toBeVisible();
		expect(screen.getByText('Notes · 2 of 6 max')).toBeVisible();
		expect(screen.getByText('Needs attention: SPG, RSI 79.6, trim candidate.')).toBeVisible();
		expect(screen.getByText('Notable holding: NVDA +3.7% premarket.')).toBeVisible();
	});

	it("BLUF links the other three cards for that day and lists that day's Breaking", async () => {
		at('bluf');
		install({
			'/api/morning/bluf/2026-11-12': [
				200,
				answer('bluf', {
					sameDay: { weather: '2026-11-12', market: '2026-11-11', osint: '2026-11-12' },
					breaking: [
						{ id: 'b2', occurredAt: '2026-11-13T02:00:00.000Z', headline: 'CEC chair partly grants request', label: 'reported', sourceName: 'Israel Hayom', via: null, url: 'https://example.com/ih', storyId: null, entryId: null, private: false },
						{ id: 'b1', occurredAt: '2026-11-12T22:00:00.000Z', headline: 'Strike hit Sirik', label: 'single_outlet', sourceName: 'Reuters', via: 'CFP', url: null, storyId: 's1', entryId: 'e1', private: false },
						{ id: 'b0', occurredAt: '2026-11-12T21:00:00.000Z', headline: 'Quake', label: 'official', sourceName: 'USGS', via: 'Also reported by AP', viaUrl: 'https://ap.example/1', url: 'https://usgs.example/1', storyId: null, entryId: null, private: false, adminOnly: true },
					],
				}),
			],
			'/api/morning/weather/2026-11-12': [200, answer('weather', {}, WEATHER)],
			'/api/morning/market/2026-11-12': [200, answer('market', { date: '2026-11-11', asOf: true }, MARKET)],
			'/api/morning/osint/2026-11-12': [200, answer('osint')],
		});
		render(MorningPage);
		const cards = await screen.findByRole('region', { name: "That day's cards" });
		await vi.waitFor(() => expect(within(cards).getByText('2 places · Freeze Watch: lows to 29, 2-8 AM Sat (Dahlonega)')).toBeVisible());
		expect(within(cards).getByText('latest on file: Wed Nov 11')).toBeVisible();
		expect(within(cards).getByText('The osint short version.')).toBeVisible();
		const open = within(cards).getAllByRole('link', { name: /Open/ });
		expect(open.map((link) => link.getAttribute('href'))).toEqual([
			'/shell/morning/weather/2026-11-12',
			'/shell/morning/market/2026-11-12',
			'/shell/morning/osint/2026-11-12',
		]);
		// NEWS-559: the card ended; its past pages say so and promise no next day.
		expect(screen.getByText('The BLUF is no longer written. Past ones stay here.')).toBeVisible();
		expect(screen.getByText('none later →')).toBeVisible();
		expect(screen.queryByText(/not yet/)).toBeNull();
		const breaking = screen.getByRole('region', { name: /Breaking/ });
		const items = within(breaking).getAllByRole('listitem');
		expect(items[0]).toHaveTextContent('CEC chair partly grants request');
		expect(within(items[0] as HTMLElement).getByRole('link', { name: /Israel Hayom/ })).toHaveAttribute('href', 'https://example.com/ih');
		expect(within(items[1] as HTMLElement).getByRole('link', { name: 'Strike hit Sirik' })).toHaveAttribute('href', '/shell/story/s1?entry=e1');
		// NEWS-553: a second report is a link of its own.
		const quake = within(items[2] as HTMLElement);
		expect(quake.getByRole('link', { name: /^USGS ↗$/ })).toHaveAttribute('href', 'https://usgs.example/1');
		expect(quake.getByRole('link', { name: /^Also reported by AP/ })).toHaveAttribute('href', 'https://ap.example/1');
		expect(quake.getByText('Only you')).toBeVisible();
		expect(within(breaking).getAllByText('Only you')).toHaveLength(1);
	});

	it("on an as-of BLUF page, That day's cards are the shown day's, the day the BLUF was built from", async () => {
		at('bluf', '2026-11-13');
		const mock = install({
			'/api/morning/bluf/2026-11-13': [200, answer('bluf', { requestedDate: '2026-11-13', date: '2026-11-12', asOf: true, breaking: [] })],
			'/api/morning/weather/2026-11-12': [200, answer('weather', {}, WEATHER)],
			'/api/morning/market/2026-11-12': [200, answer('market', {}, MARKET)],
			'/api/morning/osint/2026-11-12': [200, answer('osint')],
		});
		render(MorningPage);
		const cards = await screen.findByRole('region', { name: "That day's cards" });
		await vi.waitFor(() => expect(within(cards).getByText('The osint short version.')).toBeVisible());
		expect(within(cards).queryByText(/latest on file/)).toBeNull();
		expect(mock.calls.filter((call) => call.url.startsWith('/api/morning/') && !call.url.includes('bluf')).map((call) => call.url).sort()).toEqual([
			'/api/morning/market/2026-11-12',
			'/api/morning/osint/2026-11-12',
			'/api/morning/weather/2026-11-12',
		]);
		expect(within(cards).getAllByRole('link', { name: /Open/ })[0]).toHaveAttribute('href', '/shell/morning/weather/2026-11-12');
	});

	it('the stored link shows as Original, only when it is http(s)', async () => {
		at('osint');
		install({ '/api/morning/osint/2026-11-12': [200, answer('osint', { item: { ...(answer('osint').item as object), link: 'https://example.com/post' } })] });
		render(MorningPage);
		expect(await screen.findByRole('link', { name: /Original/ })).toHaveAttribute('href', 'https://example.com/post');
		expect(screen.getByText('yes, one post per day')).toBeVisible();
		cleanup();
		install({ '/api/morning/osint/2026-11-12': [200, answer('osint', { item: { ...(answer('osint').item as object), id: 'grok:morning:osint:2026-11-12:c1' } })] });
		render(MorningPage);
		expect(await screen.findByText('yes; this post corrects an earlier one')).toBeVisible();
		cleanup();
		install({ '/api/morning/osint/2026-11-12': [200, answer('osint', { item: { ...(answer('osint').item as object), link: 'javascript:alert(1)' } })] });
		render(MorningPage);
		await screen.findByRole('heading', { level: 1 });
		expect(screen.queryByRole('link', { name: /Original/ })).toBeNull();
	});

	it('signed out asks to sign in and comes back; not found and unavailable say so', async () => {
		at('osint');
		install({});
		render(MorningPage);
		expect(await screen.findByRole('link', { name: 'Sign in to see the Morning page' })).toHaveAttribute(
			'href',
			'/shell/sign-in?next=%2Fshell%2Fmorning%2Fosint%2F2026-11-12',
		);
		cleanup();
		at('osint', '2030-01-01');
		install({ '/api/morning/osint/2030-01-01': [404, { ok: false, error: 'no morning post on or before that date' }] });
		render(MorningPage);
		expect(await screen.findByText('No OSINT brief on or before Tue Jan 1.')).toBeVisible();
		cleanup();
		at('sports');
		install({});
		render(MorningPage);
		expect(await screen.findByText('There is no Morning card called “sports”.')).toBeVisible();
		cleanup();
		at('osint');
		install({ '/api/morning/osint/2026-11-12': [503, { ok: false, error: 'data unavailable' }] });
		render(MorningPage);
		expect(await screen.findByText('data unavailable')).toBeVisible();
	});
});
