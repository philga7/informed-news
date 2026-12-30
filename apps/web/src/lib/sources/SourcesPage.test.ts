import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { visit } from '../../tests/app-state.svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import SourcesPage from './SourcesPage.svelte';
import { articleDateLabel, lastCitedLabel } from './sources';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
	replaceState: vi.fn(),
}));

vi.mock('$app/state', () => import('../../tests/app-state.svelte'));

const RECENT = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

function outlet(name: string, citations: number, partial: Record<string, unknown> = {}) {
	return {
		name,
		group: null,
		citations,
		stories: 1,
		lastCitedAt: RECENT,
		lastCitedPrecision: 'time',
		articles: [
			{
				title: `${name} article`,
				url: 'https://example.com/a',
				storyId: 's1',
				storyTitle: 'Election story',
				citedAt: RECENT,
				citedPrecision: 'time',
				note: null,
			},
		],
		...partial,
	};
}

function install(byRange: Record<string, unknown>, status = 200) {
	return installBriefFetchMock(({ url }) => {
		const match = /^\/api\/sources\?range=(30d|all)$/.exec(url);
		if (match) return jsonResponse(status, byRange[match[1] ?? ''] ?? { ok: false });
		return jsonResponse(404, { ok: false });
	});
}

afterEach(() => {
	cleanup();
	visit('http://localhost/shell/sources');
	vi.unstubAllGlobals();
});

describe('Sources page (NEWS-342)', () => {
	it('lists outlets most cited first with group, counts and last cited, opening to the articles', async () => {
		page.url.href = 'http://localhost/shell/sources';
		install({
			'30d': {
				ok: true,
				range: '30d',
				outlets: [
					outlet('Times of Israel', 14, {
						group: 'Israeli outlets',
						stories: 3,
						articles: [
							{
								title: 'Speaker vote set',
								url: 'https://toi.example/speaker',
								storyId: 'story/1',
								storyTitle: 'Election story',
								citedAt: RECENT,
								citedPrecision: 'time',
								note: 'Paywalled',
							},
						],
					}),
					outlet('Small outlet', 1),
				],
			},
		});
		render(SourcesPage);
		const first = (await screen.findByText('Times of Israel')).closest('details');
		if (!(first instanceof HTMLElement)) throw new Error('no outlet row');
		const summary = first.querySelector('summary');
		if (!(summary instanceof HTMLElement)) throw new Error('no summary');
		expect(within(summary).getByText('Israeli outlets')).toBeVisible();
		expect(within(summary).getByText('14 citations')).toBeVisible();
		expect(within(summary).getByText('3 stories')).toBeVisible();
		expect(within(summary).getByText(lastCitedLabel(RECENT, 'time'))).toBeVisible();
		const rows = screen.getAllByRole('group').filter((el) => el.tagName === 'DETAILS');
		expect(rows.map((row) => row.querySelector('.name')?.textContent)).toEqual(['Times of Israel', 'Small outlet']);
		expect(screen.getByText('1 citation')).toBeInTheDocument();
		expect(screen.getByText('1 story')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Sources' })).toHaveAttribute('aria-current', 'page');
		expect(screen.getByText('What was cited, not a rating')).toBeVisible();

		await fireEvent.click(summary);
		const article = within(first).getByRole('link', { name: /Speaker vote set/ });
		expect(article).toHaveAttribute('href', 'https://toi.example/speaker');
		expect(within(first).getByRole('link', { name: 'Election story' })).toHaveAttribute('href', '/shell/story/story%2F1');
		expect(within(first).getByText(/note: Paywalled/)).toBeInTheDocument();
	});

	it('switches between Last 30 days and All time', async () => {
		page.url.href = 'http://localhost/shell/sources';
		const mock = install({
			'30d': { ok: true, range: '30d', outlets: [] },
			all: { ok: true, range: 'all', outlets: [outlet('Old outlet', 4)] },
		});
		render(SourcesPage);
		expect(await screen.findByText('Nothing cited in the last 30 days.')).toBeVisible();
		expect(screen.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute('aria-pressed', 'true');
		await fireEvent.click(screen.getByRole('button', { name: 'All time' }));
		expect(await screen.findByText('Old outlet')).toBeVisible();
		expect(screen.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true');
		expect(mock.calls.map((call) => call.url).filter((url) => url.startsWith('/api/sources'))).toEqual(['/api/sources?range=30d', '/api/sources?range=all']);
	});

	it('signed out, links to sign in and back to this page', async () => {
		page.url.href = 'http://localhost/shell/sources';
		install({}, 401);
		render(SourcesPage);
		expect(await screen.findByRole('link', { name: 'Sign in to see your sources' })).toHaveAttribute(
			'href',
			`/shell/sign-in?next=${encodeURIComponent('/shell/sources')}`,
		);
	});
});

describe('Sources keeps its range and open row in the URL (NEWS-356)', () => {
	const both = {
		'30d': { ok: true, range: '30d', outlets: [outlet('Recent outlet', 2)] },
		all: { ok: true, range: 'all', outlets: [outlet('Old outlet', 4), outlet('Other outlet', 1)] },
	};
	const navOptions = { replaceState: true, noScroll: true, keepFocus: true };

	it('opened with ?range=all it reads range=all and shows All time pressed', async () => {
		page.url.href = 'http://localhost/shell/sources?range=all';
		const mock = install(both);
		render(SourcesPage);
		expect(await screen.findByText('Old outlet')).toBeVisible();
		expect(screen.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute('aria-pressed', 'false');
		expect(mock.calls.map((call) => call.url).filter((url) => url.startsWith('/api/sources'))).toEqual(['/api/sources?range=all']);
	});

	it('an unknown range means 30 days', async () => {
		page.url.href = 'http://localhost/shell/sources?range=bogus';
		install(both);
		render(SourcesPage);
		expect(await screen.findByText('Recent outlet')).toBeVisible();
		expect(screen.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute('aria-pressed', 'true');
	});

	it('choosing All time writes ?range=all replacing the entry, and Last 30 days takes it out', async () => {
		page.url.href = 'http://localhost/shell/sources';
		install(both);
		vi.mocked(goto).mockClear();
		render(SourcesPage);
		await screen.findByText('Recent outlet');
		await fireEvent.click(screen.getByRole('button', { name: 'All time' }));
		expect(goto).toHaveBeenLastCalledWith('/shell/sources?range=all', navOptions);
		await screen.findByText('Old outlet');
		await fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
		expect(goto).toHaveBeenLastCalledWith('/shell/sources', navOptions);
	});

	it('opening a row writes it, closing removes it, and mounting with it shows the row open', async () => {
		page.url.href = 'http://localhost/shell/sources?range=all';
		install(both);
		vi.mocked(goto).mockClear();
		const view = render(SourcesPage);
		await screen.findByText('Old outlet');
		const row = screen.getByText('Other outlet').closest('details');
		if (!(row instanceof HTMLDetailsElement)) throw new Error('no row');
		expect(row.open).toBe(false);
		row.open = true;
		await fireEvent(row, new Event('toggle'));
		expect(goto).toHaveBeenLastCalledWith('/shell/sources?range=all&open=Other+outlet', navOptions);
		row.open = false;
		await fireEvent(row, new Event('toggle'));
		expect(goto).toHaveBeenLastCalledWith('/shell/sources?range=all', navOptions);
		view.unmount();

		page.url.href = 'http://localhost/shell/sources?range=all&open=Other+outlet';
		render(SourcesPage);
		const again = (await screen.findByText('Other outlet')).closest('details');
		expect(again).toHaveAttribute('open');
		expect(screen.getByText('Old outlet').closest('details')).not.toHaveAttribute('open');
	});

	function rowOf(name: string): HTMLDetailsElement {
		const row = screen.getByText(name).closest('details');
		if (!(row instanceof HTMLDetailsElement)) throw new Error(`no row ${name}`);
		return row;
	}

	it('several rows stay open at once, all in the URL, and mounting with them opens them all', async () => {
		page.url.href = 'http://localhost/shell/sources?range=all';
		install(both);
		vi.mocked(goto).mockClear();
		const view = render(SourcesPage);
		await screen.findByText('Old outlet');
		rowOf('Old outlet').open = true;
		await fireEvent(rowOf('Old outlet'), new Event('toggle'));
		rowOf('Other outlet').open = true;
		await fireEvent(rowOf('Other outlet'), new Event('toggle'));
		expect(goto).toHaveBeenLastCalledWith('/shell/sources?range=all&open=Old+outlet&open=Other+outlet', navOptions);
		rowOf('Old outlet').open = false;
		await fireEvent(rowOf('Old outlet'), new Event('toggle'));
		expect(goto).toHaveBeenLastCalledWith('/shell/sources?range=all&open=Other+outlet', navOptions);
		view.unmount();

		page.url.href = 'http://localhost/shell/sources?range=all&open=Old+outlet&open=Other+outlet';
		render(SourcesPage);
		await screen.findByText('Old outlet');
		expect(rowOf('Old outlet')).toHaveAttribute('open');
		expect(rowOf('Other outlet')).toHaveAttribute('open');
	});

	it('an open name that is not in the loaded list is taken out of the address', async () => {
		page.url.href = 'http://localhost/shell/sources?range=all&open=Gone+outlet&open=Other+outlet';
		install(both);
		vi.mocked(goto).mockClear();
		render(SourcesPage);
		await screen.findByText('Old outlet');
		expect(goto).toHaveBeenLastCalledWith('/shell/sources?range=all&open=Other+outlet', navOptions);
		expect(rowOf('Other outlet')).toHaveAttribute('open');
	});

	it('the header Sources link, which goes to the bare address, resets to 30 days with every row closed', async () => {
		page.url.href = 'http://localhost/shell/sources?range=all&open=Other+outlet';
		const mock = install(both);
		render(SourcesPage);
		await screen.findByText('Old outlet');
		expect(rowOf('Other outlet')).toHaveAttribute('open');
		visit('http://localhost/shell/sources');
		expect(await screen.findByText('Recent outlet')).toBeVisible();
		expect(screen.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute('aria-pressed', 'true');
		expect(mock.calls.map((call) => call.url).filter((url) => url.startsWith('/api/sources'))).toEqual(['/api/sources?range=all', '/api/sources?range=30d']);
	});

	it('after the header link, a row opened before the reset is written to the address again', async () => {
		visit('http://localhost/shell/sources');
		install(both);
		vi.mocked(goto).mockClear();
		render(SourcesPage);
		await screen.findByText('Recent outlet');
		rowOf('Recent outlet').open = true;
		await fireEvent(rowOf('Recent outlet'), new Event('toggle'));
		// The header link wins before that write lands.
		visit('http://localhost/shell/sources');
		await vi.waitFor(() => expect(rowOf('Recent outlet').open).toBe(false));
		await fireEvent(rowOf('Recent outlet'), new Event('toggle'));
		vi.mocked(goto).mockClear();
		rowOf('Recent outlet').open = true;
		await fireEvent(rowOf('Recent outlet'), new Event('toggle'));
		expect(goto).toHaveBeenLastCalledWith('/shell/sources?open=Recent+outlet', navOptions);
	});
});

describe('Sources dates (NEWS-342)', () => {
	it('shows a weekday and clock within the week, a month and day before, and a UTC date for a day entry', () => {
		const now = new Date('2026-12-12T12:00:00.000Z');
		expect(lastCitedLabel('2026-12-11T12:00:00.000Z', 'time', now)).toMatch(/^[A-Z][a-z]{2} \d{1,2}:\d{2}\s?[AP]M$/);
		expect(lastCitedLabel('2026-11-08T12:00:00.000Z', 'time', now)).toBe('Nov 8');
		expect(lastCitedLabel('2026-12-11T00:00:00.000Z', 'day', now)).toBe('Dec 11');
		expect(articleDateLabel('2026-11-12T00:00:00.000Z', 'day', now)).toBe('Thu Nov 12');
	});
});

describe('Sources dates outside the current year (NEWS-355)', () => {
	const now = new Date('2026-06-15T12:00:00.000Z');

	it('an article date in a past year shows the year; one in the current year does not', () => {
		expect(articleDateLabel('2025-11-08T12:00:00.000Z', 'time', now)).toBe('Sat Nov 8, 2025');
		expect(articleDateLabel('2026-03-04T12:00:00.000Z', 'time', now)).toBe('Wed Mar 4');
		expect(articleDateLabel('2025-07-01T00:00:00.000Z', 'day', now)).toBe('Tue Jul 1, 2025');
		expect(articleDateLabel('2026-02-02T00:00:00.000Z', 'day', now)).toBe('Mon Feb 2');
	});

	it('a last-cited date in a past year shows the year too', () => {
		expect(lastCitedLabel('2025-11-08T12:00:00.000Z', 'time', now)).toBe('Nov 8, 2025');
		expect(lastCitedLabel('2025-07-01T00:00:00.000Z', 'day', now)).toBe('Jul 1, 2025');
		expect(lastCitedLabel('2026-03-04T12:00:00.000Z', 'time', now)).toBe('Mar 4');
	});
});
