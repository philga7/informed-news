import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import FirstRunPage from './FirstRunPage.svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
}));

function story(id: string, title: string, over: Record<string, unknown> = {}) {
	return {
		id,
		title,
		role: 'hub' as const,
		status: 'developing' as const,
		nowSummary: `Now ${title}`,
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
		story('a', 'Alpha', { latestEntryAt: '2026-12-05T10:00:00.000Z', categories: [{ id: 'me', name: 'Middle East' }], status: 'active' }),
		story('b', 'Bravo', { latestEntryAt: '2026-12-04T10:00:00.000Z' }),
		story('c', 'Charlie', { latestEntryAt: '2026-12-03T10:00:00.000Z' }),
		story('d', 'Delta', { latestEntryAt: '2026-12-02T10:00:00.000Z' }),
		story('e', 'Echo', { latestEntryAt: '2026-12-01T10:00:00.000Z' }),
		story('a1', 'Alpha branch', { role: 'branch', hubId: 'a' }),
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
		{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 1, filteredOut: 0, lastNewAt: null, keywords: [] },
		{ topicId: 'fed', name: 'Fed & rates', level: 'core', shown: 1, filteredOut: 0, lastNewAt: null, keywords: [] },
	],
};

let restore: (() => void) | null = null;
let failIds = new Set<string>();

function serve(me: unknown = { ok: true, user: { id: 'u1' }, admin: false }) {
	const mock = installBriefFetchMock(({ url, method }) => {
		if (url === '/api/me') return me === 401 ? jsonResponse(401, { ok: false }) : jsonResponse(200, me);
		if (url === '/api/dashboard') return jsonResponse(200, dashboard);
		if (url === '/api/brief/overview') return jsonResponse(200, overview);
		if (url === '/api/topic-states') return jsonResponse(200, { ok: true, states: [] });
		if (url.endsWith('/follow-state') && method === 'PUT') {
			const id = url.split('/')[3] ?? '';
			return failIds.has(id) ? jsonResponse(503, { ok: false }) : jsonResponse(200, { ok: true, state: 'follow' });
		}
		return jsonResponse(404, { ok: false });
	});
	restore = mock.restore;
	return mock;
}

beforeEach(() => {
	vi.mocked(goto).mockClear();
	window.sessionStorage.clear();
	failIds = new Set();
});

afterEach(() => {
	cleanup();
	restore?.();
	restore = null;
});

describe('the first sign-in picker (NEWS-458)', () => {
	it('lists the newest-updated hubs, four at first, with category pills and a Show all', async () => {
		serve();
		render(FirstRunPage);
		await screen.findByRole('heading', { name: 'Pick the stories you want to follow' });
		const rows = screen.getAllByRole('checkbox').map((box) => box.closest('label')?.querySelector('.title')?.textContent);
		// Four stories, then the topics' checkboxes (no title).
		expect(rows.slice(0, 4)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta']);
		expect(screen.getByText(/\+ 1 more/)).toBeVisible();
		expect(screen.getByRole('button', { name: 'All 5' })).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByRole('button', { name: 'Elections 4' })).toBeVisible();
		await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
		expect(screen.getByText('Echo')).toBeVisible();
		await fireEvent.click(screen.getByRole('button', { name: 'Middle East 1' }));
		expect(screen.queryByText('Echo')).not.toBeInTheDocument();
		expect(screen.getByText('Alpha')).toBeVisible();
		expect(screen.getByText('1 branch', { exact: false })).toBeVisible();
	});

	it('follows each picked story and topic with the existing routes, then goes to Home', async () => {
		const mock = serve();
		render(FirstRunPage);
		await screen.findByRole('heading', { name: 'Pick the stories you want to follow' });
		const go = screen.getByRole('button', { name: /^Follow \d+ and go to Home$/ });
		expect(go).toBeDisabled();
		await fireEvent.click(screen.getByText('Alpha'));
		await fireEvent.click(screen.getByText('Bravo'));
		await fireEvent.click(screen.getByLabelText('Iran war'));
		expect(screen.getByText('2 stories · 1 topic')).toBeVisible();
		expect(screen.getByRole('button', { name: 'Follow 2 and go to Home' })).toBeEnabled();
		await fireEvent.click(screen.getByRole('button', { name: 'Follow 2 and go to Home' }));
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/shell'));
		const writes = mock.calls.filter((call) => call.method === 'PUT').map((call) => call.url).sort();
		expect(writes).toEqual(['/api/stories/a/follow-state', '/api/stories/b/follow-state', '/api/topics/iran/follow-state']);
	});

	it('stays, says so, and retries only what failed', async () => {
		const mock = serve();
		failIds = new Set(['b']);
		render(FirstRunPage);
		await screen.findByRole('heading', { name: 'Pick the stories you want to follow' });
		await fireEvent.click(screen.getByText('Alpha'));
		await fireEvent.click(screen.getByText('Bravo'));
		await fireEvent.click(screen.getByRole('button', { name: 'Follow 2 and go to Home' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Follow failed. Try again.');
		expect(goto).not.toHaveBeenCalled();
		failIds = new Set();
		await fireEvent.click(screen.getByRole('button', { name: 'Follow 1 and go to Home' }));
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/shell'));
		expect(mock.calls.filter((call) => call.url === '/api/stories/a/follow-state')).toHaveLength(1);
	});

	it('Skip for now goes to Home and is remembered for this session', async () => {
		serve();
		render(FirstRunPage);
		await fireEvent.click(await screen.findByRole('button', { name: 'Skip for now' }));
		expect(goto).toHaveBeenCalledWith('/shell');
		expect(window.sessionStorage.getItem('informed-news:first-run-skipped')).toBe('true');
	});

	it('sends the operator to Home without drawing the picker', async () => {
		serve({ ok: true, user: { id: 'phil' }, admin: true });
		render(FirstRunPage);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/shell', { replaceState: true }));
		expect(screen.queryByRole('heading', { name: 'Pick the stories you want to follow' })).not.toBeInTheDocument();
	});

	it('offers sign-in when signed out', async () => {
		serve(401);
		render(FirstRunPage);
		const link = await screen.findByRole('link', { name: 'Sign in to pick stories' });
		expect(link).toHaveAttribute('href', '/shell/sign-in?next=%2Fshell%2Fwelcome');
		expect(within(document.body).queryByRole('checkbox')).not.toBeInTheDocument();
	});
});
