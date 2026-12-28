import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { page, visit } from '../../tests/app-state.svelte';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import DashboardHome from '$lib/dashboard/DashboardHome.svelte';
import FirstRunPage from '$lib/firstRun/FirstRunPage.svelte';
import MorningPage from '$lib/morning/MorningPage.svelte';
import SettingsPage from '$lib/settings/SettingsPage.svelte';
import SourcesPage from '$lib/sources/SourcesPage.svelte';
import StoriesPage from '$lib/stories/StoriesPage.svelte';
import TopicsPage from '$lib/topics/TopicsPage.svelte';
import FilteredPage from '../../routes/shell/filtered/+page.svelte';
import StoryPage from '../../routes/shell/story/[id]/+page.svelte';
import { reloadPage } from './reloadPage';

/**
 * NEWS-512, NEWS-527: the reader pages that show signed-in content check the session again when
 * their tab becomes visible. A 401 from `/api/me` swaps the page for the signed-out view it already
 * has, and a 200 for another account reloads it. Nothing else changes the page.
 */

vi.mock('./reloadPage', () => ({ reloadPage: vi.fn() }));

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

const SOURCES = {
	ok: true,
	range: '30d',
	outlets: [
		{
			name: 'Harbor Gazette',
			group: null,
			citations: 4,
			stories: 1,
			lastCitedAt: '2026-12-06T21:00:00.000Z',
			lastCitedPrecision: 'time',
			articles: [],
		},
	],
};

function morning(card: string, date: string) {
	return {
		ok: true,
		card,
		requestedDate: date,
		date,
		asOf: false,
		item: { id: `m-${card}`, body: `The ${card} short version.`, link: null, postedAt: '2026-11-12T12:00:00.000Z', data: null },
		writtenBy: { name: 'News Desk Bot' },
		prevDate: null,
		nextDate: null,
		sameDay: {},
		recentDays: ['2026-11-12'],
	};
}

const DASHBOARD = {
	ok: true,
	developing: [TRACKED],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	breaking: [
		{
			id: 'b1',
			occurredAt: new Date().toISOString(),
			headline: 'Harbor reopens',
			label: 'reported',
			sourceName: null,
			via: null,
			url: null,
			storyId: null,
			entryId: null,
			private: false,
		},
	],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

const PANELS = { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true };

/** `/api/me` for one account, or for a password-only session with none. */
function me(account: string | null) {
	return { ok: true, user: account === null ? null : { id: account, email: 'riley@example.com' }, admin: false };
}

function signedInAnswer(url: string, account: string | null): Response {
	if (url === '/api/me') return jsonResponse(200, me(account));
	if (url === '/api/dashboard') return jsonResponse(200, DASHBOARD);
	if (url.startsWith('/api/sources?')) return jsonResponse(200, SOURCES);
	if (url.startsWith('/api/morning/')) return jsonResponse(200, morning(url.split('/')[3] ?? '', url.split('/')[4] ?? ''));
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
	const server: { session: Session; account: string | null; hold: Record<string, Promise<void>> } = {
		session: 'in',
		account: 'u1',
		hold: {},
	};
	const mock = installBriefFetchMock(async ({ url }) => {
		const held = server.hold[url];
		// The answer is the one for the moment the request was made, however late it lands.
		const answer = ((): Response | null => {
			if (url.endsWith('/follow-state')) return jsonResponse(200, { ok: true, state: 'follow' });
			switch (server.session) {
				case 'in':
					return signedInAnswer(url, server.account);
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
	/** The page's own reads, each held in turn to test a late answer. */
	lateReads: string[];
	/** `/api/me` reads on load, as before NEWS-527: the page's own, the header's, or the Brief's. */
	loadReads: number;
	/** The first-run page has no shell header. */
	noHeader?: true;
};

const CASES: Case[] = [
	{
		name: 'All topics',
		path: '/shell/topics',
		component: TopicsPage,
		content: 'Committee grants a request',
		signIn: 'Sign in to see your topics',
		lateReads: ['/api/topic-states'],
		loadReads: 2,
	},
	{
		name: 'a topic page',
		path: '/shell/topics/israel',
		component: TopicsPage,
		props: { topicId: 'israel' },
		content: 'Committee grants a request',
		signIn: 'Sign in to see this topic',
		lateReads: ['/api/topic-states'],
		loadReads: 2,
	},
	{
		name: 'Filtered',
		path: '/shell/filtered',
		component: FilteredPage,
		content: 'A muted story',
		signIn: 'Sign in to see filtered stories',
		lateReads: ['/api/triage/filtered?scope=last'],
		loadReads: 1,
	},
	{
		name: 'Stories',
		path: '/shell/stories',
		component: StoriesPage,
		content: 'Harbor inquiry',
		signIn: 'Sign in to see the stories',
		lateReads: ['/api/me', '/api/stories'],
		loadReads: 2,
	},
	{
		name: 'the story page',
		path: '/shell/story/a',
		component: StoryPage,
		content: 'Harbor inquiry',
		signIn: 'Sign in to see this story',
		lateReads: ['/api/me', '/api/stories/a/timeline', '/api/stories/a/rail'],
		loadReads: 1,
	},
	{
		name: 'Settings',
		path: '/shell/settings',
		component: SettingsPage,
		content: 'riley@example.com',
		signIn: 'Sign in to change your settings',
		lateReads: ['/api/me', '/api/me/settings'],
		loadReads: 2,
	},
	{
		name: 'Sources',
		path: '/shell/sources',
		component: SourcesPage,
		content: 'Harbor Gazette',
		signIn: 'Sign in to see your sources',
		lateReads: ['/api/sources?range=30d'],
		loadReads: 1,
	},
	{
		name: 'the Morning detail page',
		path: '/shell/morning/bluf/2026-11-12',
		component: MorningPage,
		content: 'The bluf short version.',
		signIn: 'Sign in to see the Morning page',
		lateReads: ['/api/morning/bluf/2026-11-12', '/api/morning/weather/2026-11-12'],
		loadReads: 1,
	},
	{
		name: 'the first-run page',
		path: '/shell/welcome',
		component: FirstRunPage,
		content: 'Harbor inquiry',
		signIn: 'Sign in to pick stories',
		lateReads: ['/api/me', '/api/dashboard', '/api/topic-states'],
		loadReads: 1,
		noHeader: true,
	},
];

function mount(entry: Case): HTMLElement {
	visit(`http://localhost${entry.path}`);
	// Filtered builds its sign-in link from the browser's own address.
	window.history.replaceState(null, '', entry.path);
	page.params = entry.path.startsWith('/shell/story/')
		? { id: 'a' }
		: entry.path.startsWith('/shell/morning/')
			? { card: 'bluf', date: '2026-11-12' }
			: {};
	const { container } = render(entry.component as Component<{ topicId?: string }>, { props: entry.props ?? {} });
	return container;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.mocked(reloadPage).mockClear();
	vi.mocked(goto).mockClear();
	vi.unstubAllGlobals();
	page.params = {};
	visit('http://localhost/');
	window.history.replaceState(null, '', '/');
});

/** The page under the header: the header's clock and update times may change by themselves. */
function body(container: HTMLElement): string {
	const parts = [...container.querySelectorAll('.dash > *:not(header), .page')];
	expect(parts.length).toBeGreaterThan(0);
	return parts.map((el) => el.outerHTML).join('');
}

function expectSignedOut(container: HTMLElement, entry: Case): void {
	const next = encodeURIComponent(entry.path);
	expect(screen.getByRole('link', { name: entry.signIn })).toHaveAttribute('href', `/shell/sign-in?next=${next}`);
	expect(container.innerHTML).not.toMatch(
		/Israel politics|Committee grants|A muted story|Harbor inquiry|Hearings resume|Harbor Gazette|short version|News Desk Bot|Pick the stories|riley@example\.com|Home panels/,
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
		if (!entry.noHeader) await screen.findByRole('button', { name: 'Search' });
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
		expect(reloadPage).not.toHaveBeenCalled();
	});

	it('reloads once, however often you come back, when another account is signed in (NEWS-527)', async () => {
		const { server, container, since } = await open();
		server.account = 'u2';
		setVisibility('visible');
		await settle();
		expect(reloadPage).toHaveBeenCalledTimes(1);
		// The page itself reads nothing for the other account: the reload does.
		expect(since().filter((url) => !['/api/me', '/api/brief/overview', '/api/dashboard/updates'].includes(url))).toEqual([]);
		expect(container.textContent).toContain(entry.content);
		setVisibility('visible');
		await settle();
		expect(reloadPage).toHaveBeenCalledTimes(1);
	});

	it('reloads when the account gives way to a password-only session (NEWS-527)', async () => {
		const { server } = await open();
		server.account = null;
		setVisibility('visible');
		await settle();
		expect(reloadPage).toHaveBeenCalledTimes(1);
	});

	it('learns the account from the reads it already makes on load (NEWS-527)', async () => {
		const { server } = await open();
		expect(server.calls.filter((call) => call.url === '/api/me')).toHaveLength(entry.loadReads);
	});

	it.each(['unavailable', 'error', 'offline'] as const)('changes nothing when the check is %s', async (failing) => {
		const { server, container, since } = await open();
		const html = body(container);
		server.session = failing;
		setVisibility('visible');
		await settle();
		expect(since()).toContain('/api/me');
		expect(body(container)).toBe(html);
		if (!entry.noHeader) expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
		expect(reloadPage).not.toHaveBeenCalled();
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

	it.each(entry.lateReads.flatMap((read) => [[read, 'content'] as const, [read, 'a failure'] as const]))(
		'stays signed out when its %s read from before the sign-out lands late with %s',
		async (lateRead, outcome) => {
			const server = serve();
			let release = (): void => {};
			let fail = (): void => {};
			server.hold = {
				[lateRead]: new Promise<void>((resolve, reject) => {
					release = resolve;
					fail = () => reject(new TypeError('Failed to fetch'));
				}),
			};
			const container = mount(entry);
			await waitFor(() => expect(server.calls.map((call) => call.url)).toContain(lateRead));
			await settle();
			server.hold = {};
			server.session = 'ended';
			setVisibility('visible');
			await screen.findByRole('link', { name: entry.signIn });
			// With no later read to put the page right, content that came back would stay.
			server.session = 'unavailable';
			const asked = server.calls.length;
			if (outcome === 'content') release();
			else fail();
			await settle();
			expectSignedOut(container, entry);
			expect(goto).not.toHaveBeenCalled();
			// Nor does the late answer start the page's next read.
			expect(server.calls.slice(asked).map((call) => call.url)).toEqual([]);
		},
	);

	it('stops checking once it is closed', async () => {
		const { since } = await open();
		cleanup();
		const closed = since().length;
		setVisibility('visible');
		await settle();
		expect(since().slice(closed)).toEqual([]);
	});
});

describe('a page whose account is not known at load (NEWS-527)', () => {
	it('takes the first good check as its account, and reloads only for a later different one', async () => {
		const entry = CASES.find(({ name }) => name === 'Sources')!;
		const server = serve();
		// The header's own read fails; the page's list does not.
		server.hold = { '/api/me': Promise.reject(new TypeError('Failed to fetch')) };
		server.hold['/api/me']?.catch(() => {});
		const container = mount(entry);
		await waitFor(() => expect(container.textContent).toContain(entry.content));
		await settle();
		server.hold = {};
		server.account = 'u2';
		setVisibility('visible');
		await settle();
		expect(reloadPage).not.toHaveBeenCalled();
		server.account = 'u3';
		setVisibility('visible');
		await settle();
		expect(reloadPage).toHaveBeenCalledTimes(1);
	});
});

describe('Home, when its tab becomes visible (NEWS-527)', () => {
	async function open(account: string | null = 'u1') {
		const server = serve();
		server.account = account;
		visit('http://localhost/shell');
		const { container } = render(DashboardHome);
		await waitFor(() => expect(container.textContent).toContain('Harbor reopens'));
		await settle();
		const before = server.calls.length;
		return { server, container, since: () => server.calls.slice(before).map((call) => call.url) };
	}

	it.each([
		['another account', 'u1', 'u2'],
		['no account', 'u1', null],
		['an account after none', null, 'u2'],
	])('reloads once for %s, and reads no dashboard for it', async (_name, first, next) => {
		const { server, since } = await open(first);
		server.account = next;
		setVisibility('visible');
		await settle();
		expect(reloadPage).toHaveBeenCalledTimes(1);
		expect(since().filter((url) => url === '/api/me')).toHaveLength(1);
		expect(since()).not.toContain('/api/dashboard');
		setVisibility('visible');
		await settle();
		expect(reloadPage).toHaveBeenCalledTimes(1);
	});

	it('does not reload for the same account, a 503 or a failed read', async () => {
		const { server, container } = await open();
		for (const session of ['in', 'unavailable', 'offline', 'in'] as const) {
			server.session = session;
			setVisibility('visible');
			await settle();
			expect(container.textContent).toContain('Harbor reopens');
		}
		expect(reloadPage).not.toHaveBeenCalled();
	});

	it('stays signed out when an older dashboard read lands after a newer one was refused', async () => {
		const { server, container, since } = await open();
		let release = (): void => {};
		server.hold = { '/api/dashboard': new Promise<void>((resolve) => (release = resolve)) };
		setVisibility('visible');
		await waitFor(() => expect(since()).toContain('/api/dashboard'));
		server.hold = {};
		server.session = 'ended';
		// A Follow loads Home again beside the re-check still out, and that load gets the 401.
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Harbor inquiry' }));
		await screen.findByRole('link', { name: 'Sign in to see the dashboard' });
		server.session = 'unavailable';
		release();
		await settle();
		expect(screen.getByRole('link', { name: 'Sign in to see the dashboard' })).toBeTruthy();
		expect(container.textContent).not.toMatch(/Harbor/);
	});
});

describe('a page closed while its check is out (NEWS-527)', () => {
	it.each([
		['Home', DashboardHome, '/shell'],
		['the first-run page', FirstRunPage, '/shell/welcome'],
	])('%s does not reload the page you went to', async (_name, component, path) => {
		const server = serve();
		visit(`http://localhost${path}`);
		const { container, unmount } = render(component as Component<Record<string, never>>);
		await waitFor(() => expect(container.textContent).toContain('Harbor inquiry'));
		await settle();
		let release = (): void => {};
		server.hold = { '/api/me': new Promise<void>((resolve) => (release = resolve)) };
		server.account = 'u2';
		setVisibility('visible');
		unmount();
		release();
		await settle();
		expect(reloadPage).not.toHaveBeenCalled();
	});
});

describe('Settings opened with a password-only session (NEWS-527)', () => {
	it('reloads when an account is signed in on return', async () => {
		const server = serve();
		server.account = null;
		mount(CASES.find(({ name }) => name === 'Settings')!);
		await screen.findByText(/^Sign in with your email to change your settings/);
		await settle();
		server.account = 'u1';
		setVisibility('visible');
		await settle();
		expect(reloadPage).toHaveBeenCalledTimes(1);
	});
});

describe('the Morning detail page moving to another day (NEWS-527)', () => {
	it("does not draw the first day's other cards on the second day", async () => {
		const server = serve();
		let release = (): void => {};
		server.hold = { '/api/morning/weather/2026-11-12': new Promise<void>((resolve) => (release = resolve)) };
		const container = mount(CASES.find(({ name }) => name === 'the Morning detail page')!);
		await waitFor(() => expect(server.calls.map((call) => call.url)).toContain('/api/morning/weather/2026-11-12'));
		// The next day's other cards never come, so only a late first day could draw one.
		server.hold['/api/morning/weather/2026-11-13'] = new Promise(() => {});
		page.params = { card: 'bluf', date: '2026-11-13' };
		await waitFor(() => expect(server.calls.map((call) => call.url)).toContain('/api/morning/weather/2026-11-13'));
		release();
		await settle();
		expect(container.textContent).toContain('The bluf short version.');
		expect(container.textContent).not.toContain('The weather short version.');
	});
});

describe('Stories closed while its load is still reading who is signed in (NEWS-527)', () => {
	it('does not reload the page you went to', async () => {
		const server = serve();
		let release = (): void => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		const answer = server.fetchMock.getMockImplementation()!;
		// On load the answer for the first account starts to arrive, but its body is slow.
		server.fetchMock.mockImplementation(async (...args) => {
			const response = await answer(...args);
			if (args[0] === '/api/me') response.json = () => held.then(() => me('u1'));
			return response;
		});
		mount(CASES.find(({ name }) => name === 'Stories')!);
		await settle();
		server.fetchMock.mockImplementation(answer);
		// The check answers first, for another account, and then the page closes.
		server.account = 'u2';
		setVisibility('visible');
		await settle();
		cleanup();
		release();
		await settle();
		expect(reloadPage).not.toHaveBeenCalled();
	});
});

describe('the first-run page closed while its load is out (NEWS-527)', () => {
	it('does not send you to Home from the page you went to', async () => {
		const server = serve();
		server.account = null;
		let release = (): void => {};
		server.hold = { '/api/me': new Promise<void>((resolve) => (release = resolve)) };
		mount(CASES.find(({ name }) => name === 'the first-run page')!);
		cleanup();
		release();
		await settle();
		expect(goto).not.toHaveBeenCalled();
	});
});

describe('the first-run page while its follows are saving (NEWS-527)', () => {
	it('makes no check, as for every Follow', async () => {
		const server = serve();
		mount(CASES.find(({ name }) => name === 'the first-run page')!);
		await fireEvent.click(await screen.findByRole('checkbox', { name: /Harbor inquiry/ }));
		let release = (): void => {};
		server.hold = { '/api/stories/a/follow-state': new Promise<void>((resolve) => (release = resolve)) };
		const reads = () => server.calls.filter((call) => call.url === '/api/me').length;
		const before = reads();
		await fireEvent.click(screen.getByRole('button', { name: /^Follow 1/ }));
		setVisibility('visible');
		expect(reads()).toBe(before);
		release();
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/shell'));
		setVisibility('visible');
		expect(reads()).toBe(before + 1);
	});
});
