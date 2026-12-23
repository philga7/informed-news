import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { page } from '$app/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import TopicsPage from './TopicsPage.svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
	replaceState: vi.fn(),
}));

function setPath(path: string): void {
	page.url.href = `http://localhost${path}`;
}

function story(id: string, title: string) {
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
		{ topicId: 'israel', name: 'Israel politics', level: 'core', storyIds: ['s1'], moreIds: ['s2'] },
		{ topicId: 'iran', name: 'Iran war', level: 'core', storyIds: ['s3'], moreIds: [] },
	],
	quiet: [{ id: 'fed', name: 'Fed & rates', level: 'watch' }],
	topics: [
		{ topicId: 'israel', name: 'Israel politics', level: 'core', shown: 2, filteredOut: 41, lastNewAt: null, keywords: ['Knesset'] },
		{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 1, filteredOut: 63, lastNewAt: null, keywords: [] },
		{ topicId: 'fed', name: 'Fed & rates', level: 'watch', shown: 0, filteredOut: 12, lastNewAt: null, keywords: [] },
	],
	signedIn: true,
	keysOn: false,
	version: '0.71.0',
};

/** What the server says signed out (NEWS-365): the version only, and every other Brief route is a 401. */
const SIGNED_OUT = { ok: true, version: '0.71.0', signedIn: false };

/** The page's text and links name no topic, count or story, and offer no control over them. */
function expectNoTopics(container: HTMLElement): void {
	expect(container.innerHTML).not.toMatch(/Israel politics|Iran war|Fed & rates|Fed &amp; rates|Committee grants|Strike near/);
	expect(container.textContent).not.toMatch(/\d+ (shown|stories|story|filtered out)/);
	expect(screen.queryByRole('navigation', { name: 'Topics' })).toBeNull();
	expect(screen.queryByRole('complementary', { name: 'My topics' })).toBeNull();
	for (const name of [/^Follow/, /^Hide/, 'Brief settings', 'Add story', 'Approved', 'Filtered', 'All']) {
		expect(screen.queryByRole('button', { name })).toBeNull();
	}
}

function serve(
	options: { signedIn?: boolean; states?: { topicId: string; state: string }[]; writeStatus?: number; hold?: Promise<void> } = {},
) {
	const signedIn = options.signedIn ?? true;
	const writes: { url: string; method: string; body: unknown }[] = [];
	const mock = installBriefFetchMock(async ({ url, method, body }) => {
		if (!signedIn) return url === '/api/brief/overview' ? jsonResponse(200, SIGNED_OUT) : jsonResponse(401, { ok: false });
		if (url === '/api/batches/latest') return jsonResponse(200, { id: 'batch-1' });
		if (url === '/api/batches/batch-1/categories') {
			return jsonResponse(200, { categories: [{ id: 'world', categoryName: 'Brief' }] });
		}
		if (url.startsWith('/api/batches/batch-1/categories/world/stories')) {
			return jsonResponse(200, {
				stories: [story('s1', 'Committee grants a request'), story('s2', 'Speaker vote set'), story('s3', 'Strike near Hormuz')],
			});
		}
		if (url === '/api/brief/overview') return jsonResponse(200, OVERVIEW);
		if (url === '/api/topic-states') return jsonResponse(200, { ok: true, states: options.states ?? [] });
		if (url.includes('/follow-state')) {
			writes.push({ url, method, body });
			if (options.hold) await options.hold;
			return options.writeStatus === undefined ? jsonResponse(200, { ok: true }) : jsonResponse(options.writeStatus, { ok: false });
		}
		return jsonResponse(404, { ok: false });
	});
	return { ...mock, writes };
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	setPath('/');
});

describe('All topics', () => {
	it('shows every topic section, pills, and Follow and Hide beside each heading', async () => {
		setPath('/shell/topics');
		serve();
		render(TopicsPage, { props: {} });
		expect(await screen.findByRole('heading', { name: 'All topics' })).toBeTruthy();
		await screen.findByText('Committee grants a request');
		expect(screen.getByText('Strike near Hormuz')).toBeTruthy();
		const pills = screen.getByRole('navigation', { name: 'Topics' });
		expect(within(pills).getAllByRole('link').map((a) => a.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			'All 3',
			'Israel politics 2',
			'Iran war 1',
			'Fed & rates 0',
		]);
		expect(screen.getByText('3 stories · last two days')).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Follow Israel politics' })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Hide topic Iran war' })).toBeTruthy();
	});

	it('leaves a hidden topic out, and Hide topic hides one at once', async () => {
		setPath('/shell/topics');
		const { writes } = serve({ states: [{ topicId: 'iran', state: 'hide' }] });
		render(TopicsPage, { props: {} });
		await screen.findByText('Committee grants a request');
		expect(screen.queryByText('Strike near Hormuz')).toBeNull();
		expect(screen.getByText('1 hidden topic', { exact: false })).toBeTruthy();

		await fireEvent.click(screen.getByRole('button', { name: 'Hide topic Israel politics' }));
		await waitFor(() => expect(screen.queryByText('Committee grants a request')).toBeNull());
		expect(writes).toEqual([{ url: '/api/topics/israel/follow-state', method: 'PUT', body: { state: 'hide' } }]);
	});

	it('a failed write puts the state back and says so', async () => {
		setPath('/shell/topics');
		serve({ writeStatus: 503 });
		render(TopicsPage, { props: {} });
		await screen.findByText('Committee grants a request');
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Iran war' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Could not save that');
		expect(screen.getByRole('button', { name: 'Follow Iran war' })).toBeTruthy();
	});

	it('signed out: a sign-in prompt back to here, no topics, and no read the server refuses (NEWS-365)', async () => {
		setPath('/shell/topics');
		const { calls } = serve({ signedIn: false });
		const { container } = render(TopicsPage, { props: {} });
		const link = await screen.findByRole('link', { name: 'Sign in to see your topics' });
		expect(link.getAttribute('href')).toBe('/shell/sign-in?next=%2Fshell%2Ftopics');
		expect(screen.getByRole('heading', { name: 'All topics' })).toBeTruthy();
		expectNoTopics(container);
		const urls = calls.map((call) => call.url);
		expect(urls.filter((url) => url.startsWith('/api/batches') || url === '/api/topic-states')).toEqual([]);
	});

	it('names no topic an older server still sends signed out (NEWS-365)', async () => {
		setPath('/shell/topics');
		installBriefFetchMock(({ url }) =>
			url === '/api/brief/overview' ? jsonResponse(200, { ...OVERVIEW, signedIn: false }) : jsonResponse(401, { ok: false }),
		);
		const { container } = render(TopicsPage, { props: {} });
		await screen.findByRole('link', { name: 'Sign in to see your topics' });
		expectNoTopics(container);
	});

	it('an API that does not answer is not a sign-in prompt (NEWS-365)', async () => {
		for (const answer of [() => jsonResponse(503, { ok: false }), () => Promise.reject(new TypeError('down'))]) {
			setPath('/shell/topics');
			installBriefFetchMock(answer);
			render(TopicsPage, { props: {} });
			expect(await screen.findByText('My topics could not be loaded.')).toBeTruthy();
			expect(screen.queryByRole('link', { name: /Sign in/ })).toBeNull();
			cleanup();
			vi.unstubAllGlobals();
		}
	});

	it('a session that ends before the Brief is read gives way to the sign-in prompt (NEWS-365)', async () => {
		setPath('/shell/topics');
		let ended = false;
		installBriefFetchMock(({ url }) => {
			if (ended) return url === '/api/brief/overview' ? jsonResponse(200, SIGNED_OUT) : jsonResponse(401, { ok: false });
			if (url === '/api/brief/overview') return jsonResponse(200, OVERVIEW);
			if (url === '/api/topic-states') {
				ended = true;
				return jsonResponse(200, { ok: true, states: [] });
			}
			return jsonResponse(404, { ok: false });
		});
		const { container } = render(TopicsPage, { props: {} });
		await screen.findByRole('link', { name: 'Sign in to see your topics' });
		expectNoTopics(container);
	});
});

describe('a topic page', () => {
	it('shows only that topic, its counts, and Follow and Hide topic', async () => {
		setPath('/shell/topics/israel');
		const { writes } = serve();
		render(TopicsPage, { props: { topicId: 'israel' } });
		expect(await screen.findByRole('heading', { name: 'Israel politics', level: 2 })).toBeTruthy();
		await screen.findByText('Committee grants a request');
		expect(screen.queryByText('Strike near Hormuz')).toBeNull();
		expect(screen.getByText(/2 shown · 41 filtered out/, { selector: '.sub' })).toBeTruthy();
		expect(screen.getByText('Stories · last two days')).toBeTruthy();
		const pills = screen.getByRole('navigation', { name: 'Topics' });
		expect(within(pills).getByRole('link', { current: 'page' }).textContent).toContain('Israel politics');

		await fireEvent.click(screen.getByRole('button', { name: 'Follow Israel politics' }));
		const following = await screen.findByRole('button', { name: 'Follow Israel politics' });
		await waitFor(() => expect(following.getAttribute('aria-pressed')).toBe('true'));
		expect(following.textContent).toBe('Following');
		expect(writes[0]).toEqual({ url: '/api/topics/israel/follow-state', method: 'PUT', body: { state: 'follow' } });
	});

	it('in single-page mode it still lists only that topic', async () => {
		localStorage.setItem('singlePageMode', 'sequential');
		try {
			setPath('/shell/topics/iran');
			serve();
			render(TopicsPage, { props: { topicId: 'iran' } });
			await screen.findByText('Strike near Hormuz');
			expect(screen.queryByText('Committee grants a request')).toBeNull();
		} finally {
			localStorage.removeItem('singlePageMode');
		}
	});

	it('?story= opens that story, under More too', async () => {
		setPath('/shell/topics/israel?story=s2');
		serve();
		render(TopicsPage, { props: { topicId: 'israel' } });
		const card = await screen.findByText('Speaker vote set');
		await waitFor(() => expect(card.closest('[data-linked-story="true"]')).not.toBeNull());
	});

	it('a hidden topic still opens, marked Hidden, with Show topic', async () => {
		setPath('/shell/topics/iran');
		serve({ states: [{ topicId: 'iran', state: 'hide' }] });
		render(TopicsPage, { props: { topicId: 'iran' } });
		await screen.findByText('Strike near Hormuz');
		expect(screen.getByText('Hidden')).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Show topic Iran war' })).toBeTruthy();
	});

	it('a quiet topic says nothing is new', async () => {
		setPath('/shell/topics/fed');
		serve();
		render(TopicsPage, { props: { topicId: 'fed' } });
		expect(await screen.findByText('No new stories for this topic in the last two days.')).toBeTruthy();
	});

	it('an unknown topic says so and links to All topics', async () => {
		setPath('/shell/topics/nope');
		serve();
		render(TopicsPage, { props: { topicId: 'nope' } });
		expect(await screen.findByRole('heading', { name: 'Topic not found' })).toBeTruthy();
		expect(screen.getByRole('link', { name: 'See all topics' }).getAttribute('href')).toBe('/shell/topics');
	});

	it('signed out: the prompt returns to this address with its query, the same for a topic that does not exist (NEWS-365)', async () => {
		for (const id of ['israel', 'nope']) {
			setPath(`/shell/topics/${id}?story=s1`);
			serve({ signedIn: false });
			const { container } = render(TopicsPage, { props: { topicId: id } });
			const link = await screen.findByRole('link', { name: 'Sign in to see this topic' });
			expect(link.getAttribute('href')).toBe(`/shell/sign-in?next=%2Fshell%2Ftopics%2F${id}%3Fstory%3Ds1`);
			expect(screen.queryByText('Topic not found')).toBeNull();
			expect(document.title).toBe('Topics · Informed News');
			expectNoTopics(container);
			cleanup();
			vi.unstubAllGlobals();
		}
	});
});

describe('a topic page when a write fails', () => {
	it('puts back only that topic, keeping a change made to another one meanwhile', async () => {
		setPath('/shell/topics');
		let release: (ok: boolean) => void = () => {};
		installBriefFetchMock(({ url }) => {
			if (url === '/api/batches/latest') return jsonResponse(200, { id: 'batch-1' });
			if (url === '/api/batches/batch-1/categories') {
				return jsonResponse(200, { categories: [{ id: 'world', categoryName: 'Brief' }] });
			}
			if (url.startsWith('/api/batches/batch-1/categories/world/stories')) {
				return jsonResponse(200, { stories: [story('s1', 'Committee grants a request'), story('s3', 'Strike near Hormuz')] });
			}
			if (url === '/api/brief/overview') return jsonResponse(200, OVERVIEW);
			if (url === '/api/topic-states') return jsonResponse(200, { ok: true, states: [] });
			if (url === '/api/topics/iran/follow-state') {
				return new Promise((resolve) => {
					release = (ok) => resolve(ok ? jsonResponse(200, { ok: true }) : jsonResponse(503, { ok: false }));
				});
			}
			if (url === '/api/topics/israel/follow-state') return jsonResponse(200, { ok: true });
			return jsonResponse(404, { ok: false });
		});
		render(TopicsPage, { props: {} });
		await screen.findByText('Strike near Hormuz');
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Iran war' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Israel politics' }));
		release(false);
		expect(await screen.findByRole('alert')).toHaveTextContent('Could not save that');
		expect(screen.getByRole('button', { name: 'Follow Israel politics' }).getAttribute('aria-pressed')).toBe('true');
		expect(screen.getByRole('button', { name: 'Follow Iran war' }).getAttribute('aria-pressed')).toBe('false');
	});

	it('a failed first write does not undo a later change to the same topic', async () => {
		setPath('/shell/topics');
		const pending: ((ok: boolean) => void)[] = [];
		installBriefFetchMock(({ url, body }) => {
			if (url === '/api/batches/latest') return jsonResponse(200, { id: 'batch-1' });
			if (url === '/api/batches/batch-1/categories') {
				return jsonResponse(200, { categories: [{ id: 'world', categoryName: 'Brief' }] });
			}
			if (url.startsWith('/api/batches/batch-1/categories/world/stories')) {
				return jsonResponse(200, { stories: [story('s1', 'Committee grants a request'), story('s3', 'Strike near Hormuz')] });
			}
			if (url === '/api/brief/overview') return jsonResponse(200, OVERVIEW);
			if (url === '/api/topic-states') return jsonResponse(200, { ok: true, states: [] });
			if (url === '/api/topics/iran/follow-state') {
				if ((body as { state?: string } | undefined)?.state === 'hide') return jsonResponse(200, { ok: true });
				return new Promise((resolve) => {
					pending.push((ok) => resolve(ok ? jsonResponse(200, { ok: true }) : jsonResponse(503, { ok: false })));
				});
			}
			return jsonResponse(404, { ok: false });
		});
		render(TopicsPage, { props: {} });
		await screen.findByText('Strike near Hormuz');
		await fireEvent.click(screen.getByRole('button', { name: 'Follow Iran war' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Hide topic Iran war' }));
		await waitFor(() => expect(screen.queryByText('Strike near Hormuz')).toBeNull());
		pending[0]?.(false);
		expect(await screen.findByRole('alert')).toHaveTextContent('Could not save that');
		expect(screen.queryByText('Strike near Hormuz')).toBeNull();
	});
});

describe('the tab title (NEWS-372)', () => {
	it('All topics is "Topics · Informed News"', async () => {
		setPath('/shell/topics');
		serve();
		render(TopicsPage, { props: {} });
		await screen.findByText('Committee grants a request');
		expect(document.title).toBe('Topics · Informed News');
	});

	it('a topic page is "Topics · Informed News" until it loads, then "<name> · Topics · Informed News"', async () => {
		setPath('/shell/topics/israel');
		serve();
		render(TopicsPage, { props: { topicId: 'israel' } });
		expect(document.title).toBe('Topics · Informed News');
		await screen.findByText('Committee grants a request');
		expect(document.title).toBe('Israel politics · Topics · Informed News');
	});
});

describe('a topic page re-check while a write is pending (NEWS-374)', () => {
	for (const [label, button] of [
		['Follow', 'Follow Israel politics'],
		['Hide', 'Hide topic Israel politics'],
	] as const) {
		it(`starts no re-check read on a tab return while ${label} is held, then reads once`, async () => {
			setPath('/shell/topics/israel');
			let release: () => void = () => {};
			const hold = new Promise<void>((resolve) => (release = resolve));
			const { calls, writes } = serve({ hold });
			render(TopicsPage, { props: { topicId: 'israel' } });
			await screen.findByText('Committee grants a request');
			await waitFor(() => expect(screen.getByRole('button', { name: button })).toBeTruthy());
			const reads = (url: string) => calls.filter((call) => call.url === url).length;
			const watched = ['/api/brief/overview', '/api/dashboard/updates', '/api/me', '/api/topic-states'];
			const before = watched.map(reads);

			await fireEvent.click(screen.getByRole('button', { name: button }));
			await waitFor(() => expect(writes).toHaveLength(1));
			document.dispatchEvent(new Event('visibilitychange'));
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(watched.map(reads)).toEqual(before);

			release();
			await new Promise((resolve) => setTimeout(resolve, 100));
			// Dropped, not replayed: the skipped re-check does not run when the write resolves.
			expect(watched.map(reads)).toEqual(before);
		});
	}
});
