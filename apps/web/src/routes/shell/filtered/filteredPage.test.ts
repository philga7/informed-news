import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import FilteredPage from './+page.svelte';

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;

const ITEM = {
	articleId: 'a1',
	title: 'A muted story',
	url: 'https://example.com/a1',
	publisherDomain: 'example.com',
	publishedAt: '2026-12-01T12:00:00.000Z',
	sourceKind: 'search',
	reason: 'clickbait',
	group: 'clickbait',
	final: true,
	stage: 'headline',
	mutedBy: null,
	topics: [{ id: 't1', name: 'Iran' }],
	duplicateOf: null,
	triagedAt: '2026-12-01T12:05:00.000Z',
};

function filtered(scope: 'last' | 'window') {
	return {
		ok: true,
		scope,
		run: {
			at: '2026-12-01T12:05:00.000Z',
			skipped: false,
			candidates: 10,
			kept: 9,
			dropped: 1,
			byReason: { clickbait: 1 },
			jev: { budget: 0, used: 0, errors: 0 },
			summaryBudget: 0,
			errors: [],
		},
		counts: { clickbait: 1 },
		items: [ITEM],
	};
}

afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
});

describe('/shell/filtered', () => {
	it('loads the last run with the session and lists what was filtered, by reason', async () => {
		active = installBriefFetchMock(({ url }) => {
			const scope = new URL(url, 'http://x').searchParams.get('scope') === 'window' ? 'window' : 'last';
			return jsonResponse(200, filtered(scope));
		});
		render(FilteredPage);
		expect(await screen.findByRole('link', { name: 'A muted story' })).toHaveAttribute(
			'href',
			'https://example.com/a1',
		);
		// ShellFrame reads the header's status first (NEWS-340); the page's read is the triage list.
		const pageCalls = active.calls.filter((c) => c.url.startsWith('/api/triage/'));
		expect(pageCalls[0]).toMatchObject({ url: '/api/triage/filtered?scope=last', credentials: 'include' });
		expect(screen.getByTestId('filtered-reasons')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/shell');
		expect(screen.getByRole('link', { name: 'Topics' })).not.toHaveAttribute('aria-current');
		expect(screen.getByRole('link', { name: '← Back to All topics' })).toHaveAttribute('href', '/shell/topics');
	});

	it('loads the wider window when it is chosen', async () => {
		active = installBriefFetchMock(({ url }) => {
			const scope = new URL(url, 'http://x').searchParams.get('scope') === 'window' ? 'window' : 'last';
			return jsonResponse(200, filtered(scope));
		});
		render(FilteredPage);
		await screen.findByRole('link', { name: 'A muted story' });
		const buttons = screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'false');
		await fireEvent.click(buttons[0]);
		await screen.findByRole('link', { name: 'A muted story' });
		expect(active.calls.map((c) => c.url)).toContain('/api/triage/filtered?scope=window');
	});

	it('signed out, asks to sign in and come back here, with no counts or scopes (NEWS-365)', async () => {
		window.history.replaceState(null, '', '/shell/filtered');
		try {
			active = installBriefFetchMock(() => jsonResponse(401, { ok: false }));
			render(FilteredPage);
			expect(await screen.findByRole('link', { name: 'Sign in to see filtered stories' })).toHaveAttribute(
				'href',
				'/shell/sign-in?next=%2Fshell%2Ffiltered',
			);
			expect(screen.queryByTestId('filtered-run')).not.toBeInTheDocument();
			expect(screen.queryByTestId('filtered-reasons')).not.toBeInTheDocument();
			expect(screen.queryByRole('group', { name: 'Scope' })).not.toBeInTheDocument();
		} finally {
			window.history.replaceState(null, '', '/');
		}
	});

	it('shows the load error when the server fails', async () => {
		active = installBriefFetchMock(() => jsonResponse(500, { ok: false }));
		render(FilteredPage);
		expect(await screen.findByRole('alert')).toHaveTextContent('Filtered stories could not be loaded right now.');
	});
});
