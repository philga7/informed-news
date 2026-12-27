import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, visit } from '../../tests/app-state.svelte';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import SettingsPage from '$lib/settings/SettingsPage.svelte';
import StoriesPage from '$lib/stories/StoriesPage.svelte';
import TopicsPage from '$lib/topics/TopicsPage.svelte';
import FilteredPage from '../../routes/shell/filtered/+page.svelte';
import StoryPage from '../../routes/shell/story/[id]/+page.svelte';

/**
 * NEWS-512: the reader pages that show signed-in content check the session again when their tab
 * becomes visible. Only a 401 from `/api/me` swaps the page for the signed-out view it already has.
 */

vi.mock('$app/state', () => import('../../tests/app-state.svelte'));
vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => {}),
	replaceState: vi.fn(),
	pushState: vi.fn(),
	beforeNavigate: vi.fn(),
	afterNavigate: vi.fn(),
}));

/** What the server says to a read: signed in, session over, failing, or no answer at all. */
type Session = 'in' | 'ended' | 'unavailable' | 'error' | 'offline';

const OVERVIEW = {
	ok: true,
	filteredOut: 3,
	notices: [],
	sections: [{ topicId: 'israel', name: 'Israel politics', level: 'core', storyIds: ['s1'], moreIds: [] }],
	quiet: [],
	topics: [
		{ topicId: 'israel', name: 'Israel politics', level: 'core', shown: 1, filteredOut: 41, lastNewAt: null, keywords: [] },
	],
	signedIn: true,
	keysOn: false,
	version: '0.71.0',
};

const BRIEF_STORY = {
	id: 's1',
	cluster_number: 1,
	category: 'Brief',
	title: 'Committee grants a request',
	short_summary: 'Summary.',
	informed_article_id: 's1',
	articles: [],
	domains: [],
	sources: [],
};

const TRACKED = {
	id: 'a',
	title: 'Harbor inquiry',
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
};

const TIMELINE = {
	ok: true,
	id: 'a',
	title: 'Harbor inquiry',
	role: 'hub',
	status: 'developing',
	nowSummary: 'Hearings resume Monday.',
	nowUpdatedAt: null,
	cadence: null,
	hubId: null,
	hubTitle: null,
	categories: [],
	private: false,
	hasAccount: true,
	followState: null,
	readUpTo: null,
	lastOpenedAt: null,
	unchangedNote: null,
	earlierSummary: null,
	entries: [],
};

const FILTERED = {
	ok: true,
	scope: 'last',
	run: null,
	counts: { clickbait: 1 },
	items: [
		{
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
			topics: [{ id: 'israel', name: 'Israel politics' }],
			duplicateOf: null,
			triagedAt: '2026-12-01T12:05:00.000Z',
		},
	],
};

const PANELS = { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true };

function signedInAnswer(url: string): Response {
	if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1', email: 'riley@example.com' }, admin: false });
	if (url === '/api/brief/overview') return jsonResponse(200, OVERVIEW);
	if (url === '/api/topic-states') return jsonResponse(200, { ok: true, states: [] });
	if (url === '/api/batches/latest') return jsonResponse(200, { id: 'b1' });
	if (url === '/api/batches/b1/categories') return jsonResponse(200, { categories: [{ id: 'world', categoryName: 'Brief' }] });
	if (url.startsWith('/api/batches/b1/categories/world/stories')) return jsonResponse(200, { stories: [BRIEF_STORY] });
	if (url.startsWith('/api/triage/filtered')) return jsonResponse(200, FILTERED);
	if (url === '/api/stories') return jsonResponse(200, { ok: true, stories: [TRACKED], hidden: [], categories: [] });
	if (url === '/api/stories/a/timeline') return jsonResponse(200, TIMELINE);
	if (url === '/api/me/settings') return jsonResponse(200, { ok: true, panels: PANELS });
	return jsonResponse(404, { ok: false });
}

function serve() {
	const server: { session: Session; hold: Record<string, Promise<void>> } = { session: 'in', hold: {} };
	const mock = installBriefFetchMock(async ({ url }) => {
		const held = server.hold[url];
		// The answer is the one for the moment the request was made, however late it lands.
		const answer = ((): Response | null => {
			switch (server.session) {
				case 'in':
					return signedInAnswer(url);
				case 'ended':
					// Signed out, the overview is a 200 that says so; everything else is refused.
					return url === '/api/brief/overview'
						? jsonResponse(200, { ok: true, version: '0.71.0', signedIn: false })
						: jsonResponse(401, { ok: false });
				case 'unavailable':
					return jsonResponse(503, { ok: false });
				case 'error':
					return jsonResponse(500, { ok: false });
				case 'offline':
					return null;
			}
		})();
		await held;
		if (answer === null) throw new TypeError('Failed to fetch');
		return answer;
	});
	return Object.assign(server, mock);
}

function setVisibility(state: DocumentVisibilityState): void {
	vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
	document.dispatchEvent(new Event('visibilitychange'));
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 40));

type Case = {
	name: string;
	path: string;
	component: Component<Record<string, never>> | Component<{ topicId?: string | null }>;
	props?: { topicId: string };
	/** Signed-in text on the page, which must be gone after a sign-out. */
	content: string;
	signIn: string;
	/** The page's own read that shows `content`, held to test a late answer. */
	lateRead: string;
};

const CASES: Case[] = [
	{
		name: 'All topics',
		path: '/shell/topics',
		component: TopicsPage,
		content: 'Committee grants a request',
		signIn: 'Sign in to see your topics',
		lateRead: '/api/topic-states',
	},
	{
		name: 'a topic page',
		path: '/shell/topics/israel',
		component: TopicsPage,
		props: { topicId: 'israel' },
		content: 'Committee grants a request',
		signIn: 'Sign in to see this topic',
		lateRead: '/api/topic-states',
	},
	{
		name: 'Filtered',
		path: '/shell/filtered',
		component: FilteredPage,
		content: 'A muted story',
		signIn: 'Sign in to see filtered stories',
		lateRead: '/api/triage/filtered?scope=last',
	},
	{
		name: 'Stories',
		path: '/shell/stories',
		component: StoriesPage,
		content: 'Harbor inquiry',
		signIn: 'Sign in to see the stories',
		lateRead: '/api/stories',
	},
	{
		name: 'the story page',
		path: '/shell/story/a',
		component: StoryPage,
		content: 'Harbor inquiry',
		signIn: 'Sign in to see this story',
		lateRead: '/api/stories/a/timeline',
	},
	{
		name: 'Settings',
		path: '/shell/settings',
		component: SettingsPage,
		content: 'riley@example.com',
		signIn: 'Sign in to change your settings',
		lateRead: '/api/me',
	},
];

function mount(entry: Case): HTMLElement {
	visit(`http://localhost${entry.path}`);
	// Filtered builds its sign-in link from the browser's own address.
	window.history.replaceState(null, '', entry.path);
	page.params = entry.path.startsWith('/shell/story/') ? { id: 'a' } : {};
	const { container } = render(entry.component as Component<{ topicId?: string }>, { props: entry.props ?? {} });
	return container;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	page.params = {};
	visit('http://localhost/');
	window.history.replaceState(null, '', '/');
});

/** The page under the header: the header's clock and update times may change by themselves. */
function body(container: HTMLElement): string {
	return [...container.querySelectorAll('.dash > *:not(header)')].map((el) => el.outerHTML).join('');
}

function expectSignedOut(container: HTMLElement, entry: Case): void {
	const next = encodeURIComponent(entry.path);
	expect(screen.getByRole('link', { name: entry.signIn })).toHaveAttribute('href', `/shell/sign-in?next=${next}`);
	expect(container.innerHTML).not.toMatch(
		/Israel politics|Committee grants|A muted story|Harbor inquiry|Hearings resume|riley@example\.com|Home panels/,
	);
	expect(container.textContent).not.toMatch(/\d+ (shown|stories|story|filtered out)/);
	expect(screen.queryByRole('complementary', { name: 'My topics' })).toBeNull();
	// The header reads as it does signed out: no Search, Settings or update times.
	expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
	expect(container.querySelector('[data-header-settings]')).toBeNull();
	expect(container.querySelector('header .status')).toBeNull();
}

describe.each(CASES)('$name, when its tab becomes visible (NEWS-512)', (entry) => {
	async function open() {
		const server = serve();
		const container = mount(entry);
		await waitFor(() => expect(container.textContent).toContain(entry.content));
		await screen.findByRole('button', { name: 'Search' });
		await settle();
		const before = server.calls.length;
		return { server, container, since: () => server.calls.slice(before).map((call) => call.url) };
	}

	it('shows its signed-out view when the session has ended, after one session read', async () => {
		const { server, container, since } = await open();
		server.session = 'ended';
		setVisibility('visible');
		await screen.findByRole('link', { name: entry.signIn });
		await settle();
		expectSignedOut(container, entry);
		expect(since().filter((url) => url === '/api/me')).toHaveLength(1);
	});

	it('takes the header with it, however late the header hears of the sign-out', async () => {
		const { server, container } = await open();
		server.session = 'ended';
		server.hold = { '/api/brief/overview': new Promise(() => {}) };
		setVisibility('visible');
		await screen.findByRole('link', { name: entry.signIn });
		expectSignedOut(container, entry);
	});

	it('changes nothing while still signed in, and does not load the page again', async () => {
		const { container, since } = await open();
		const html = body(container);
		const nodes = [...container.querySelectorAll('*')];
		setVisibility('visible');
		await settle();
		expect(since().filter((url) => url === '/api/me')).toHaveLength(1);
		expect(since().filter((url) => !['/api/me', '/api/brief/overview', '/api/dashboard/updates'].includes(url))).toEqual([]);
		expect(body(container)).toBe(html);
		expect(nodes.every((node) => node.isConnected)).toBe(true);
	});

	it.each(['unavailable', 'error', 'offline'] as const)('changes nothing when the check is %s', async (failing) => {
		const { server, container, since } = await open();
		const html = body(container);
		server.session = failing;
		setVisibility('visible');
		await settle();
		expect(since()).toContain('/api/me');
		expect(body(container)).toBe(html);
		expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
	});

	it('makes no check while hidden, only once it is visible', async () => {
		const { server, container, since } = await open();
		server.session = 'ended';
		setVisibility('hidden');
		await settle();
		expect(since()).toEqual([]);
		expect(container.textContent).toContain(entry.content);
		setVisibility('visible');
		await screen.findByRole('link', { name: entry.signIn });
	});

	it('stays signed out when a page read from before the sign-out lands late', async () => {
		const server = serve();
		let release = (): void => {};
		server.hold = { [entry.lateRead]: new Promise<void>((resolve) => (release = resolve)) };
		const container = mount(entry);
		await waitFor(() => expect(server.calls.map((call) => call.url)).toContain(entry.lateRead));
		await settle();
		server.hold = {};
		server.session = 'ended';
		setVisibility('visible');
		await screen.findByRole('link', { name: entry.signIn });
		// With no later read to put the page right, content that came back would stay.
		server.session = 'unavailable';
		release();
		await settle();
		expectSignedOut(container, entry);
	});

	it('stops checking once it is closed', async () => {
		const { since } = await open();
		cleanup();
		const closed = since().length;
		setVisibility('visible');
		await settle();
		expect(since().slice(closed)).toEqual([]);
	});
});
