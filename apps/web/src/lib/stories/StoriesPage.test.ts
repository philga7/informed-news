import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { replaceState } from '$app/navigation';
import { page } from '$app/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import StoriesPage from './StoriesPage.svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
	replaceState: vi.fn(),
}));

function at(path: string): void {
	page.url.href = `http://localhost${path}`;
}

function story(id: string, partial: Record<string, unknown> = {}) {
	return {
		id,
		title: `Story ${id}`,
		role: 'hub',
		status: 'developing',
		nowSummary: null,
		latestEntryAt: '2026-12-06T21:00:00.000Z',
		latestEntryPrecision: 'time',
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

const ELECTIONS = { id: 'el', name: 'Elections' };
const STORIES = {
	ok: true,
	stories: [
		story('a', { newCount: 2, readUpTo: '2026-12-05T22:00:00.000Z', categories: [ELECTIONS], nowSummary: 'Certified result stands.' }),
		story('b', { status: 'active', newCount: 1 }),
		story('c', { role: 'branch', hubId: 'b', hubTitle: 'Story b', status: 'developing' }),
		story('d', { status: 'stalled', readUpTo: '2026-12-06T21:00:00.000Z', categories: [ELECTIONS] }),
	],
	hidden: [{ id: 'h', title: 'Hidden one' }],
	categories: [
		{ id: 'el', name: 'Elections', count: 2 },
		{ id: 'ec', name: 'Economy', count: 0 },
	],
};

function install(stories: unknown = STORIES, me: { status: number; body: unknown } = { status: 200, body: { ok: true, user: { id: 'u1' } } }) {
	return installBriefFetchMock(({ url }) => {
		if (url === '/api/me') return jsonResponse(me.status, me.body);
		if (url === '/api/stories') return jsonResponse(200, stories);
		return jsonResponse(404, { ok: false });
	});
}

function titles(): string[] {
	return screen.queryAllByRole('article').map((article) => within(article).getAllByRole('link')[0]?.textContent ?? '');
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('Stories page (NEWS-341)', () => {
	it('lists every story in the server order with the counts, and Stories is the current nav link', async () => {
		at('/shell/stories');
		install();
		render(StoriesPage);
		expect(await screen.findByText('Story a')).toBeVisible();
		expect(titles()).toEqual(['Story a', 'Story b', 'Story c', 'Story d']);
		expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '4 stories · 2 with news')).toBeVisible();
		expect(screen.getByRole('link', { name: 'Stories' })).toHaveAttribute('aria-current', 'page');
		expect(screen.getByRole('button', { name: 'All 4' })).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByRole('button', { name: 'Elections 2' })).toBeVisible();
		// The server puts followed stories first (NEWS-405); the heading says so.
		expect(screen.getByRole('heading', { name: 'All stories · followed first, then most recently updated' })).toBeVisible();
	});

	it('draws a branch with its own status and its parent, and a read story as nothing new', async () => {
		at('/shell/stories');
		install();
		render(StoriesPage);
		const branch = (await screen.findByText('Story c')).closest('article');
		if (!(branch instanceof HTMLElement)) throw new Error('no branch row');
		expect(within(branch).getByText('Developing')).toBeVisible();
		expect(within(branch).queryByText('Branch')).not.toBeInTheDocument();
		expect(within(branch).getByRole('link', { name: 'Story b' })).toHaveAttribute('href', '/shell/story/b');
		const read = screen.getByText('Story d').closest('article');
		if (!(read instanceof HTMLElement)) throw new Error('no read row');
		expect(within(read).getByText('nothing new')).toBeVisible();
		const news = screen.getByText('Story a').closest('article');
		if (!(news instanceof HTMLElement)) throw new Error('no news row');
		expect(within(news).getByText('+2 new')).toBeVisible();
		expect(within(news).getByText(/^read up to /)).toBeVisible();
		expect(within(news).getByRole('button', { name: 'Follow Story a' })).toBeVisible();
		expect(within(news).getByRole('button', { name: 'Hide Story a' })).toBeVisible();
	});

	it('filters by category, status and news, and says when nothing matches', async () => {
		at('/shell/stories');
		install();
		render(StoriesPage);
		await screen.findByText('Story a');
		await fireEvent.click(screen.getByRole('button', { name: 'Elections 2' }));
		expect(titles()).toEqual(['Story a', 'Story d']);
		await fireEvent.click(screen.getByRole('button', { name: 'Stalled' }));
		expect(titles()).toEqual(['Story d']);
		await fireEvent.click(screen.getByRole('button', { name: 'Any' }));
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Only with news' }));
		expect(titles()).toEqual(['Story a']);
		await fireEvent.click(screen.getByRole('button', { name: 'Economy 0' }));
		expect(titles()).toEqual([]);
		expect(screen.getByText('No stories match.')).toBeVisible();
	});

	it('opens with the category from ?category= chosen', async () => {
		at('/shell/stories?category=el');
		install();
		render(StoriesPage);
		await screen.findByText('Story a');
		expect(screen.getByRole('button', { name: 'Elections 2' })).toHaveAttribute('aria-pressed', 'true');
		expect(titles()).toEqual(['Story a', 'Story d']);
	});

	it('shows the hidden foot with Unhide', async () => {
		at('/shell/stories');
		const mock = install();
		render(StoriesPage);
		await screen.findByText('Story a');
		await fireEvent.click(screen.getByRole('button', { name: 'show' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Unhide Hidden one' }));
		await vi.waitFor(() =>
			expect(mock.calls.some((call) => call.url === '/api/stories/h/follow-state' && call.method === 'DELETE')).toBe(true),
		);
	});

	it('signed out, links to sign in and back to this page', async () => {
		at('/shell/stories?category=el');
		install(STORIES, { status: 401, body: { ok: false } });
		render(StoriesPage);
		const link = await screen.findByRole('link', { name: 'Sign in to see the stories' });
		expect(link).toHaveAttribute('href', `/shell/sign-in?next=${encodeURIComponent('/shell/stories?category=el')}`);
		expect(screen.queryByRole('article')).not.toBeInTheDocument();
	});

	it('has no Follow or Hide without an account', async () => {
		at('/shell/stories');
		install(STORIES, { status: 200, body: { ok: true, user: null } });
		render(StoriesPage);
		await screen.findByText('Story a');
		expect(screen.queryByRole('button', { name: 'Follow Story a' })).not.toBeInTheDocument();
	});
});

describe('Stories page: writing private stories (NEWS-343)', () => {
	const MINE = {
		...STORIES,
		stories: [story('a', { private: true, mine: true }), story('b'), story('c', { private: true, mine: false })],
	};

	it('an email sign-in gets "New private story" in the heading line, and "Mine" narrows to its own private stories', async () => {
		at('/shell/stories');
		install(MINE);
		render(StoriesPage);
		const link = await screen.findByRole('link', { name: 'New private story' });
		expect(link).toHaveAttribute('href', '/shell/stories/new');
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Mine' }));
		expect(titles()).toEqual(['Story a']);
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Mine' }));
		expect(titles()).toEqual(['Story a', 'Story b', 'Story c']);
	});

	it('the password-only sign-in and a sign-in with no account get no button; no account gets no Mine', async () => {
		at('/shell/stories');
		install(MINE, { status: 200, body: { ok: true, user: { id: 'op' }, passwordOnly: true } });
		render(StoriesPage);
		expect(await screen.findByText('Story a')).toBeVisible();
		expect(screen.queryByRole('link', { name: 'New private story' })).toBeNull();
		expect(screen.getByRole('checkbox', { name: 'Mine' })).toBeVisible();
		cleanup();
		install(MINE, { status: 200, body: { ok: true, user: null } });
		render(StoriesPage);
		expect(await screen.findByText('Story a')).toBeVisible();
		expect(screen.queryByRole('link', { name: 'New private story' })).toBeNull();
		expect(screen.queryByRole('checkbox', { name: 'Mine' })).toBeNull();
	});
});

describe('Stories page: closed stories (NEWS-404)', () => {
	const CLOSED = story('z', {
		status: 'closed',
		closedAt: '2026-12-12T12:00:00.000Z',
		latestEntryAt: '2026-12-11T12:00:00.000Z',
		nowSummary: 'Talks ended without a signed text.',
	});

	function installClosed() {
		return installBriefFetchMock(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' } });
			if (url === '/api/stories') return jsonResponse(200, { ...STORIES, closedCount: 1 });
			if (url === '/api/stories?closed=1') {
				return jsonResponse(200, { ...STORIES, stories: [...STORIES.stories, CLOSED], closedCount: 1 });
			}
			return jsonResponse(404, { ok: false });
		});
	}

	it('leaves closed stories out until Include closed is checked, which keeps ?closed=1 in the address', async () => {
		at('/shell/stories');
		const mock = installClosed();
		render(StoriesPage);
		const toggle = await screen.findByRole('checkbox', { name: 'Include closed (1)' });
		expect(toggle).not.toBeChecked();
		expect(screen.queryByText('Story z')).toBeNull();

		await fireEvent.click(toggle);
		expect(await screen.findByText('Story z')).toBeVisible();
		expect(mock.calls.map((call) => call.url)).toContain('/api/stories?closed=1');
		expect(vi.mocked(replaceState)).toHaveBeenLastCalledWith('/shell/stories?closed=1', {});

		const row = screen.getByText('Story z').closest('article') as HTMLElement;
		expect(within(row).getByText('Closed', { selector: '.badge' })).toHaveAttribute('data-status', 'closed');
		expect(within(row).getByText('Closed Sat Dec 12')).toBeVisible();
		expect(row).toHaveTextContent('FINAL Talks ended without a signed text.');

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Include closed (1)' }));
		expect(vi.mocked(replaceState)).toHaveBeenLastCalledWith('/shell/stories', {});
	});

	it('opens with Include closed checked from ?closed=1', async () => {
		at('/shell/stories?closed=1');
		const mock = installClosed();
		render(StoriesPage);
		expect(await screen.findByText('Story z')).toBeVisible();
		expect(screen.getByRole('checkbox', { name: 'Include closed (1)' })).toBeChecked();
		expect(mock.calls.map((call) => call.url)).not.toContain('/api/stories');
	});
});

