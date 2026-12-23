import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import SourcesPage from '$lib/sources/SourcesPage.svelte';
import StoriesPage from '$lib/stories/StoriesPage.svelte';
import TopicsPage from '$lib/topics/TopicsPage.svelte';
import { visit } from '../../tests/app-state.svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
	replaceState: vi.fn(),
}));

vi.mock('$app/state', () => import('../../tests/app-state.svelte'));

/**
 * NEWS-363: static skeletons on Stories, Sources, All topics and topic pages while their
 * first read is out, reusing NEWS-362's Skeleton and LoadingStatus.
 */

type Handler = (url: string, method: string) => Response | Promise<Response> | undefined;

/** A response held until `release` runs. */
function held(response: () => Response) {
	let release: () => void = () => {};
	const promise = new Promise<Response>((resolve) => {
		release = () => resolve(response());
	});
	return { promise, release: () => release() };
}

let restore: (() => void) | null = null;

function serve(handler: Handler) {
	const mock = installBriefFetchMock(({ url, method }) => handler(url, method) ?? jsonResponse(404, { ok: false }));
	restore = mock.restore;
	return mock;
}

afterEach(() => {
	cleanup();
	restore?.();
	restore = null;
	vi.unstubAllGlobals();
	visit('http://localhost/');
});

/** Every request a page made, by method and URL: loading reads, never writes (read places stay put). */
function onlyReads(calls: { method: string; url: string }[]): void {
	expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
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
		newCount: 1,
		readUpTo: '2026-12-05T22:00:00.000Z',
		categories: [],
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
		...partial,
	};
}

const STORIES = { ok: true, stories: [story('a'), story('b')], hidden: [], categories: [] };
const ME = { ok: true, user: { id: 'u1' } };

describe('Stories while it loads (NEWS-363)', () => {
	it('draws skeleton filter pill rows and list rows under the real heading, with one status line', async () => {
		visit('http://localhost/shell/stories');
		const me = held(() => jsonResponse(200, ME));
		const mock = serve((url) => (url === '/api/me' ? me.promise : undefined));
		const { container } = render(StoriesPage);
		expect(screen.getByRole('heading', { name: 'Stories' })).toBeInTheDocument();
		const skeleton = container.querySelector('[data-skeleton-page="stories"]');
		expect(skeleton).not.toBeNull();
		expect(skeleton).toHaveAttribute('aria-hidden', 'true');
		expect(skeleton?.querySelectorAll('[data-skeleton-part="pill-row"]')).toHaveLength(2);
		expect(skeleton?.querySelectorAll('[data-skeleton-part="row"]')).toHaveLength(3);
		// Nothing a reader owns or a clock decides is drawn: no story text, no times.
		expect(skeleton?.textContent?.trim()).toBe('');
		expect(skeleton?.querySelector('time')).toBeNull();
		expect(screen.getAllByRole('status')).toHaveLength(1);
		expect(screen.getByRole('status')).toHaveTextContent('Loading…');
		onlyReads(mock.calls);
		me.release();
	});

	it('gives way to the list, writing no read place on the way', async () => {
		visit('http://localhost/shell/stories');
		const list = held(() => jsonResponse(200, STORIES));
		const mock = serve((url) => {
			if (url === '/api/me') return jsonResponse(200, ME);
			if (url === '/api/stories') return list.promise;
		});
		const { container } = render(StoriesPage);
		expect(container.querySelector('[data-skeleton-page="stories"]')).not.toBeNull();
		list.release();
		await screen.findByText('Story a');
		expect(container.querySelector('[data-skeleton-page]')).toBeNull();
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
		onlyReads(mock.calls);
	});

	it('is replaced by the sign-in link when signed out', async () => {
		visit('http://localhost/shell/stories');
		const me = held(() => jsonResponse(401, { ok: false }));
		serve((url) => (url === '/api/me' ? me.promise : undefined));
		const { container } = render(StoriesPage);
		expect(container.querySelector('[data-skeleton-page="stories"]')).not.toBeNull();
		me.release();
		await screen.findByRole('link', { name: 'Sign in to see the stories' });
		expect(container.querySelector('[data-skeleton-page]')).toBeNull();
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	it('keeps the error text when the read fails', async () => {
		visit('http://localhost/shell/stories');
		serve((url) => {
			if (url === '/api/me') return jsonResponse(200, ME);
			if (url === '/api/stories') return jsonResponse(500, {});
		});
		const { container } = render(StoriesPage);
		await screen.findByText('data unavailable');
		expect(container.querySelector('[data-skeleton-page]')).toBeNull();
	});

	it('a reload after Hide keeps the list and shows no skeleton', async () => {
		visit('http://localhost/shell/stories');
		let reads = 0;
		const second = held(() => jsonResponse(200, STORIES));
		serve((url, method) => {
			if (url === '/api/me') return jsonResponse(200, ME);
			if (url === '/api/stories') return ++reads === 1 ? jsonResponse(200, STORIES) : second.promise;
			if (method !== 'GET') return jsonResponse(200, { ok: true });
		});
		const { container } = render(StoriesPage);
		await screen.findByText('Story a');
		await fireEvent.click(screen.getAllByRole('button', { name: /^Hide/ })[0]!);
		await waitFor(() => expect(reads).toBe(2));
		expect(container.querySelector('[data-skeleton-page]')).toBeNull();
		expect(screen.getByText('Story b')).toBeInTheDocument();
		second.release();
	});
});

const RECENT = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

function sources(range: '30d' | 'all', names: string[]) {
	return {
		ok: true,
		range,
		outlets: names.map((name) => ({
			name,
			group: null,
			citations: 2,
			stories: 1,
			lastCitedAt: RECENT,
			lastCitedPrecision: 'time',
			articles: [],
		})),
	};
}

describe('Sources while it loads (NEWS-363)', () => {
	it('draws skeleton outlet rows under the real heading and range buttons, with one status line', () => {
		visit('http://localhost/shell/sources');
		const first = held(() => jsonResponse(200, sources('30d', ['Ynet'])));
		const mock = serve((url) => (url.startsWith('/api/sources') ? first.promise : undefined));
		const { container } = render(SourcesPage);
		expect(screen.getByRole('heading', { name: 'Sources' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Last 30 days' })).toBeInTheDocument();
		const skeleton = container.querySelector('[data-skeleton-page="sources"]');
		expect(skeleton).not.toBeNull();
		expect(skeleton).toHaveAttribute('aria-hidden', 'true');
		expect(skeleton?.querySelectorAll('[data-skeleton-part="row"]')).toHaveLength(4);
		expect(skeleton?.textContent?.trim()).toBe('');
		expect(skeleton?.querySelector('time')).toBeNull();
		expect(screen.getAllByRole('status')).toHaveLength(1);
		onlyReads(mock.calls);
		first.release();
	});

	it('a range switch shows no skeleton: the old list stays until the new one arrives', async () => {
		visit('http://localhost/shell/sources');
		const all = held(() => jsonResponse(200, sources('all', ['Haaretz'])));
		serve((url) => {
			if (url === '/api/sources?range=30d') return jsonResponse(200, sources('30d', ['Ynet']));
			if (url === '/api/sources?range=all') return all.promise;
		});
		const { container } = render(SourcesPage);
		await screen.findByText('Ynet');
		await fireEvent.click(screen.getByRole('button', { name: 'All time' }));
		expect(container.querySelector('[data-skeleton-page]')).toBeNull();
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
		expect(screen.getByText('Ynet')).toBeInTheDocument();
		all.release();
		await screen.findByText('Haaretz');
		expect(screen.queryByText('Ynet')).not.toBeInTheDocument();
	});

	it('is replaced by the sign-in link when signed out', async () => {
		visit('http://localhost/shell/sources');
		const first = held(() => jsonResponse(401, { ok: false }));
		serve((url) => (url.startsWith('/api/sources') ? first.promise : undefined));
		const { container } = render(SourcesPage);
		expect(container.querySelector('[data-skeleton-page="sources"]')).not.toBeNull();
		first.release();
		await screen.findByRole('link', { name: 'Sign in to see your sources' });
		expect(container.querySelector('[data-skeleton-page]')).toBeNull();
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	it('keeps the error text when the read fails', async () => {
		visit('http://localhost/shell/sources');
		serve((url) => (url.startsWith('/api/sources') ? jsonResponse(500, {}) : undefined));
		const { container } = render(SourcesPage);
		await screen.findByText('data unavailable');
		expect(container.querySelector('[data-skeleton-page]')).toBeNull();
	});
});

function briefStory(id: string, title: string) {
	return {
		id,
		cluster_number: 1,
		category: 'Brief',
		title,
		short_summary: 'Summary.',
		informed_article_id: id,
		articles: [],
		domains: [],
		sources: [],
	};
}

const OVERVIEW = {
	ok: true,
	filteredOut: 3,
	notices: [],
	sections: [
		{ topicId: 'israel', name: 'Israel politics', level: 'core', storyIds: ['s1'], moreIds: [] },
		{ topicId: 'iran', name: 'Iran war', level: 'core', storyIds: ['s3'], moreIds: [] },
	],
	quiet: [],
	topics: [
		{ topicId: 'israel', name: 'Israel politics', level: 'core', shown: 1, filteredOut: 41, lastNewAt: null, keywords: [] },
		{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 1, filteredOut: 63, lastNewAt: null, keywords: [] },
	],
	signedIn: true,
	keysOn: false,
	version: '0.79.0',
};

/** The Brief's reads, with each part optionally held. */
function serveTopics(
	options: {
		overview?: Promise<Response>;
		states?: Promise<Response>;
		batch?: Promise<Response>;
		signedIn?: boolean;
		hidden?: string[];
	} = {},
) {
	return serve((url) => {
		if (url === '/api/brief/overview') {
			const body = options.signedIn === false ? { ok: true, version: '0.79.0', signedIn: false } : OVERVIEW;
			return options.overview ?? jsonResponse(200, body);
		}
		if (url === '/api/topic-states') {
			return (
				options.states ??
				jsonResponse(200, { ok: true, states: (options.hidden ?? []).map((topicId) => ({ topicId, state: 'hide' })) })
			);
		}
		if (url === '/api/batches/latest') return options.batch ?? jsonResponse(200, { id: 'batch-1' });
		if (url === '/api/batches/batch-1/categories') {
			return jsonResponse(200, { categories: [{ id: 'world', categoryName: 'Brief' }] });
		}
		if (url.startsWith('/api/batches/batch-1/categories/world/stories')) {
			return jsonResponse(200, { stories: [briefStory('s1', 'Committee grants a request'), briefStory('s3', 'Strike near Hormuz')] });
		}
	});
}

const TOPIC_NAMES = /Israel politics|Iran war/;

describe('All topics while it loads (NEWS-363)', () => {
	it('draws neutral pills, Brief cards and the My topics column, with no topic names or Follow', () => {
		visit('http://localhost/shell/topics');
		const overview = held(() => jsonResponse(200, OVERVIEW));
		const mock = serveTopics({ overview: overview.promise });
		const { container } = render(TopicsPage, { props: {} });
		expect(screen.getByRole('heading', { name: 'All topics' })).toBeInTheDocument();
		const skeleton = container.querySelector('[data-skeleton-page="topics"]');
		expect(skeleton).not.toBeNull();
		expect(skeleton?.querySelector('[data-skeleton-part="pills"]')).not.toBeNull();
		expect(skeleton?.querySelectorAll('[data-skeleton-part="card"]').length).toBeGreaterThan(0);
		expect(container.querySelector('[data-skeleton-part="side"]')).not.toBeNull();
		for (const part of container.querySelectorAll('[data-skeleton-part]')) {
			expect(part.closest('[aria-hidden="true"]')).not.toBeNull();
		}
		expect(container.textContent).not.toMatch(TOPIC_NAMES);
		expect(screen.queryByRole('button', { name: /^Follow/ })).not.toBeInTheDocument();
		expect(screen.getAllByRole('status')).toHaveLength(1);
		onlyReads(mock.calls);
		overview.release();
	});

	it('waits for the reader’s topic states: a hidden topic never flashes', async () => {
		visit('http://localhost/shell/topics');
		const states = held(() => jsonResponse(200, { ok: true, states: [{ topicId: 'iran', state: 'hide' }] }));
		const { calls } = serveTopics({ states: states.promise });
		const { container } = render(TopicsPage, { props: {} });
		await waitFor(() => expect(calls.some((call) => call.url === '/api/topic-states')).toBe(true));
		// The overview is in, the states are not: still neutral, still no names.
		expect(container.querySelector('[data-skeleton-page="topics"]')).not.toBeNull();
		expect(container.textContent).not.toMatch(TOPIC_NAMES);
		states.release();
		await screen.findByText('Committee grants a request');
		expect(container.querySelector('nav[aria-label="Topics"]')?.textContent).not.toMatch(/Iran war/);
		expect(screen.queryByText('Strike near Hormuz')).not.toBeInTheDocument();
	});

	it('keeps the Brief cards’ skeleton until the Brief’s own read lands, with one status line throughout', async () => {
		visit('http://localhost/shell/topics');
		const batch = held(() => jsonResponse(200, { id: 'batch-1' }));
		serveTopics({ batch: batch.promise });
		const { container } = render(TopicsPage, { props: {} });
		// My topics and the pills are in; the Brief is still reading.
		await screen.findByRole('navigation', { name: 'Topics' });
		expect(container.querySelector('[data-skeleton-page="topics"]')).toBeNull();
		expect(container.querySelector('[data-skeleton-part="side"]')).toBeNull();
		expect(container.querySelectorAll('[data-skeleton-part="card"]').length).toBeGreaterThan(0);
		expect(screen.getAllByRole('status')).toHaveLength(1);
		batch.release();
		await screen.findByText('Committee grants a request');
		expect(container.querySelector('[data-skeleton-part]')).toBeNull();
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	it('a failed Brief read still ends the wait: no skeleton or "Loading…" is left behind', async () => {
		visit('http://localhost/shell/topics');
		serveTopics({ batch: Promise.resolve(jsonResponse(500, {})) });
		const { container } = render(TopicsPage, { props: {} });
		await screen.findByRole('navigation', { name: 'Topics' });
		await waitFor(() => expect(container.querySelector('[data-skeleton-part]')).toBeNull());
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	it('signed out: the skeleton gives way to the sign-in link', async () => {
		visit('http://localhost/shell/topics');
		serveTopics({ signedIn: false });
		const { container } = render(TopicsPage, { props: {} });
		await screen.findByRole('link', { name: /Sign in/ });
		await waitFor(() => expect(container.querySelector('[data-skeleton-part]')).toBeNull());
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});
});

describe('a topic page while it loads (NEWS-363)', () => {
	it('draws a neutral title, Brief cards and the side column, without the topic name or Follow', () => {
		visit('http://localhost/shell/topics/iran');
		const overview = held(() => jsonResponse(200, OVERVIEW));
		serveTopics({ overview: overview.promise });
		const { container } = render(TopicsPage, { props: { topicId: 'iran' } });
		const skeleton = container.querySelector('[data-skeleton-page="topic"]');
		expect(skeleton).not.toBeNull();
		expect(skeleton?.querySelector('[data-skeleton-part="title"]')).not.toBeNull();
		expect(skeleton?.querySelectorAll('[data-skeleton-part="card"]').length).toBeGreaterThan(0);
		expect(container.querySelector('[data-skeleton-part="side"]')).not.toBeNull();
		expect(screen.queryByRole('heading', { name: 'Topic' })).not.toBeInTheDocument();
		expect(container.textContent).not.toMatch(TOPIC_NAMES);
		expect(screen.queryByRole('button', { name: /^Follow/ })).not.toBeInTheDocument();
		expect(screen.getAllByRole('status')).toHaveLength(1);
		overview.release();
	});

	it('a pill to another topic waits for that Brief again, with one status line', async () => {
		visit('http://localhost/shell/topics/iran');
		let batches = 0;
		const second = held(() => jsonResponse(200, { id: 'batch-1' }));
		serveTopics({});
		const base = globalThis.fetch;
		vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
			String(input) === '/api/batches/latest' && ++batches === 2 ? second.promise : base(input, init),
		);
		const { container, rerender } = render(TopicsPage, { props: { topicId: 'iran' } });
		await screen.findByText('Strike near Hormuz');
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
		visit('http://localhost/shell/topics/israel');
		await rerender({ topicId: 'israel' });
		await waitFor(() => expect(batches).toBe(2));
		expect(container.querySelectorAll('[data-skeleton-part="card"]').length).toBeGreaterThan(0);
		expect(screen.getAllByRole('status')).toHaveLength(1);
		second.release();
		await screen.findByText('Committee grants a request');
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	it('a pill switch before the first topic’s Brief lands: that late read does not end the new wait', async () => {
		visit('http://localhost/shell/topics/iran');
		let batches = 0;
		const first = held(() => jsonResponse(200, { id: 'batch-1' }));
		const second = held(() => jsonResponse(200, { id: 'batch-1' }));
		serveTopics({});
		const base = globalThis.fetch;
		vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
			if (String(input) !== '/api/batches/latest') return base(input, init);
			batches += 1;
			return batches === 1 ? first.promise : second.promise;
		});
		const { rerender } = render(TopicsPage, { props: { topicId: 'iran' } });
		await waitFor(() => expect(batches).toBe(1));
		visit('http://localhost/shell/topics/israel');
		await rerender({ topicId: 'israel' });
		await waitFor(() => expect(batches).toBe(2));
		// The first topic's read lands late, on the Brief that is gone.
		first.release();
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(screen.getAllByRole('status')).toHaveLength(1);
		second.release();
		await screen.findByText('Committee grants a request');
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	it('a hidden topic still opens, after the skeleton, marked Hidden', async () => {
		visit('http://localhost/shell/topics/iran');
		serveTopics({ hidden: ['iran'] });
		const { container } = render(TopicsPage, { props: { topicId: 'iran' } });
		expect(await screen.findByRole('heading', { name: 'Iran war' })).toBeInTheDocument();
		expect(screen.getByText('Hidden')).toBeInTheDocument();
		await screen.findByText('Strike near Hormuz');
		expect(container.querySelector('[data-skeleton-part]')).toBeNull();
	});
});

describe('the page skeletons are static (NEWS-363)', () => {
	it('add no animation or transition to the three pages', () => {
		for (const file of ['stories/StoriesPage.svelte', 'sources/SourcesPage.svelte', 'topics/TopicsPage.svelte']) {
			const source = readFileSync(join(import.meta.dirname, '..', file), 'utf8');
			const css = source.slice(source.indexOf('<style>'));
			expect(css, file).not.toMatch(/animation|@keyframes/);
		}
	});
});
