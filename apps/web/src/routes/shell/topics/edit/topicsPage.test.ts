import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import type { Topic } from '$lib/topics/topics';
import TopicsPage from './+page.svelte';

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;

function topic(id: string, name: string, overrides: Partial<Topic> = {}): Topic {
	return {
		id,
		name,
		kind: 'desired',
		level: 'core',
		description: '',
		keywords: [],
		searchQuery: '',
		sections: [],
		notes: '',
		createdAt: '2026-12-01T00:00:00.000Z',
		updatedAt: '2026-12-01T00:00:00.000Z',
		...overrides,
	};
}

const IRAN = topic('t1', 'Iran', { description: 'Talks and strikes', keywords: ['tehran'] });
const CHIPS = topic('t2', 'Chips', { level: 'watch' });
const SPORTS = topic('t3', 'Sports', { kind: 'undesired', level: null });
const RULE = { id: 'm1', keyword: 'horoscope', source: 'example.com', createdAt: '2026-12-01T00:00:00.000Z' };

/** `admin` is what /api/me says (NEWS-445); the admin unless a test says otherwise. */
type State = { topics: Topic[]; rules: (typeof RULE)[]; signedIn: boolean; admin?: boolean };

function install(state: State): Mock {
	const mock = installBriefFetchMock(({ url, method, body }) => {
		if (url === '/api/login') {
			state.signedIn = true;
			return jsonResponse(200, { ok: true });
		}
		if (url === '/api/logout') return jsonResponse(200, { ok: true });
		if (!state.signedIn) return jsonResponse(401, { ok: false });
		if (url === '/api/me') return jsonResponse(200, { ok: true, user: null, admin: state.admin ?? true });
		if (url === '/api/topics' && method === 'GET') return jsonResponse(200, { ok: true, topics: state.topics });
		if (url === '/api/brief/mutes' && method === 'GET') return jsonResponse(200, { ok: true, rules: state.rules });
		if (url === '/api/topics' && method === 'POST') {
			state.topics = [...state.topics, topic('t9', (body as { name: string }).name)];
			return jsonResponse(200, { ok: true, topics: state.topics });
		}
		if (url.startsWith('/api/topics/') && method === 'PATCH') {
			const id = decodeURIComponent(url.slice('/api/topics/'.length));
			state.topics = state.topics.map((t) => (t.id === id ? { ...t, ...(body as object) } : t));
			return jsonResponse(200, { ok: true, topics: state.topics });
		}
		if (url.startsWith('/api/topics/') && method === 'DELETE') {
			const id = decodeURIComponent(url.slice('/api/topics/'.length));
			state.topics = state.topics.filter((t) => t.id !== id);
			return jsonResponse(200, { ok: true, topics: state.topics });
		}
		if (url === '/api/brief/mutes' && method === 'POST') {
			state.rules = [...state.rules, { ...RULE, id: 'm2', ...(body as object) }];
			return jsonResponse(200, { ok: true, rules: state.rules });
		}
		if (url.startsWith('/api/brief/mutes/') && method === 'DELETE') {
			state.rules = [];
			return jsonResponse(200, { ok: true, rules: state.rules });
		}
		return jsonResponse(404, { ok: false });
	});
	active = mock;
	return mock;
}

afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
	vi.unstubAllGlobals();
});

describe('/shell/topics/edit', () => {
	it('lists topics by Core, Watch and Undesired, with the mute rules, and loads with the session', async () => {
		const mock = install({ topics: [IRAN, CHIPS, SPORTS], rules: [RULE], signedIn: true });
		render(TopicsPage);

		const core = await screen.findByRole('region', { name: /^Core/ });
		expect(within(core).getByText('Iran')).toBeInTheDocument();
		expect(within(core).getByText('tehran')).toBeInTheDocument();
		expect(within(screen.getByRole('region', { name: /^Watch/ })).getByText('Chips')).toBeInTheDocument();
		expect(within(screen.getByRole('region', { name: /^Undesired/ })).getByText('Sports')).toBeInTheDocument();
		expect(screen.getByText('horoscope')).toBeInTheDocument();

		const gets = mock.calls.filter((c) => c.method === 'GET');
		// ShellFrame reads the header's status and times (NEWS-340); the page's own reads are these.
		// /api/me says whether this reader is the admin (NEWS-445).
		const pageGets = gets.filter(
			(c) => c.url !== '/api/brief/overview' && c.url !== '/api/dashboard/updates' && c.url !== '/api/me',
		);
		expect(gets.some((c) => c.url === '/api/me')).toBe(true);
		expect(pageGets.map((c) => c.url).sort()).toEqual(['/api/brief/mutes', '/api/topics']);
		expect(gets.every((c) => c.credentials === 'include')).toBe(true);
	});

	it('gives a signed-in reader who is not the admin no topic or mute forms (NEWS-445)', async () => {
		const mock = install({ topics: [IRAN, SPORTS], rules: [RULE], signedIn: true, admin: false });
		render(TopicsPage);
		await screen.findByRole('button', { name: 'Log out' });
		expect(screen.queryByRole('region', { name: 'Add topic' })).toBeNull();
		expect(screen.queryByRole('region', { name: /^Core/ })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Move to Watch' })).toBeNull();
		expect(screen.queryByText('horoscope')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
		expect(mock.calls.some((c) => c.method !== 'GET')).toBe(false);
	});

	it('has the shell header with Home and Topics links and links to the filtered page', async () => {
		install({ topics: [IRAN], rules: [], signedIn: true });
		render(TopicsPage);
		await screen.findByText('Iran');
		expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/shell');
		expect(screen.getByRole('link', { name: '← Back to All topics' })).toHaveAttribute('href', '/shell/topics');
		expect(screen.getByRole('link', { name: 'Topics' })).toHaveAttribute('href', '/shell/topics');
		expect(screen.getByRole('link', { name: 'Topics' })).toHaveAttribute('aria-current', 'page');
		expect(screen.getByRole('link', { name: 'See what was filtered out' })).toHaveAttribute(
			'href',
			'/shell/filtered',
		);
	});

	it('signed out, shows the MVP password form and a link to the email sign-in page', async () => {
		install({ topics: [IRAN], rules: [], signedIn: false });
		render(TopicsPage);
		await screen.findByLabelText('MVP password');
		expect(screen.getByRole('link', { name: 'Sign in with your email and password' })).toHaveAttribute(
			'href',
			'/shell/sign-in',
		);
	});

	it('signs in with the password alone, then loads the topics', async () => {
		const state: State = { topics: [IRAN], rules: [], signedIn: false };
		const mock = install(state);
		render(TopicsPage);
		await fireEvent.input(await screen.findByLabelText('MVP password'), { target: { value: 'pw' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
		await screen.findByText('Iran');
		const login = mock.calls.find((c) => c.url === '/api/login');
		expect(login?.body).toEqual({ password: 'pw' });
		expect(login?.credentials).toBe('include');
	});

	it('shows the server text when the password is refused', async () => {
		installBriefFetchMock(({ url }) =>
			url === '/api/login' ? jsonResponse(401, { ok: false, error: 'Invalid password' }) : jsonResponse(401, { ok: false }),
		);
		render(TopicsPage);
		await fireEvent.input(await screen.findByLabelText('MVP password'), { target: { value: 'bad' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Invalid password');
	});

	it('adds a topic and shows it', async () => {
		const mock = install({ topics: [], rules: [], signedIn: true });
		render(TopicsPage);
		const form = (await screen.findByRole('region', { name: 'Add topic' })) as HTMLElement;
		await fireEvent.input(within(form).getByLabelText('Name'), { target: { value: 'Semiconductors' } });
		await fireEvent.click(within(form).getByRole('button', { name: 'Add topic' }));
		await screen.findByText('Semiconductors');
		const post = mock.calls.find((c) => c.url === '/api/topics' && c.method === 'POST');
		expect(post?.body).toMatchObject({ name: 'Semiconductors', kind: 'desired', level: 'watch' });
	});

	it('moves a topic to Watch', async () => {
		const mock = install({ topics: [IRAN], rules: [], signedIn: true });
		render(TopicsPage);
		await fireEvent.click(await screen.findByRole('button', { name: 'Move to Watch' }));
		await waitFor(() => expect(mock.calls.some((c) => c.method === 'PATCH')).toBe(true));
		const patch = mock.calls.find((c) => c.method === 'PATCH');
		expect(patch?.url).toBe('/api/topics/t1');
		expect(patch?.body).toEqual({ level: 'watch' });
		await waitFor(() =>
			expect(within(screen.getByRole('region', { name: /^Watch/ })).getByText('Iran')).toBeInTheDocument(),
		);
	});

	it('edits a topic and saves it', async () => {
		const mock = install({ topics: [IRAN], rules: [], signedIn: true });
		render(TopicsPage);
		await fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
		const article = screen.getByRole('article', { name: 'Iran' });
		await fireEvent.input(within(article).getByLabelText('Name'), { target: { value: 'Iran talks' } });
		await fireEvent.click(within(article).getByRole('button', { name: 'Save' }));
		await screen.findByRole('article', { name: 'Iran talks' });
		expect(mock.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ name: 'Iran talks' });
	});

	it('removes a topic only after the confirm', async () => {
		const mock = install({ topics: [IRAN], rules: [], signedIn: true });
		const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
		render(TopicsPage);
		await fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
		expect(mock.calls.some((c) => c.method === 'DELETE')).toBe(false);

		confirm.mockReturnValue(true);
		await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
		await waitFor(() => expect(screen.queryByText('Iran')).not.toBeInTheDocument());
		expect(mock.calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/topics/t1');
		confirm.mockRestore();
	});

	it('adds and deletes a mute rule', async () => {
		const mock = install({ topics: [], rules: [], signedIn: true });
		render(TopicsPage);
		await fireEvent.input(await screen.findByLabelText('Keyword'), { target: { value: 'horoscope' } });
		await fireEvent.input(screen.getByLabelText('Source (optional)'), { target: { value: 'example.com' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
		await screen.findByText('horoscope');
		expect(mock.calls.find((c) => c.url === '/api/brief/mutes' && c.method === 'POST')?.body).toEqual({
			keyword: 'horoscope',
			source: 'example.com',
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
		await waitFor(() => expect(screen.queryByText('horoscope')).not.toBeInTheDocument());
		expect(mock.calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/brief/mutes/m2');
	});

	it('logs out and goes back to the password form', async () => {
		const mock = install({ topics: [IRAN], rules: [], signedIn: true });
		render(TopicsPage);
		await fireEvent.click(await screen.findByRole('button', { name: 'Log out' }));
		await screen.findByLabelText('MVP password');
		expect(mock.calls.some((c) => c.url === '/api/logout' && c.method === 'POST')).toBe(true);
	});

	it('clears the signed-in hint when it logs out (NEWS-457)', async () => {
		const map = new Map<string, string>([['informed-news:signed-in', 'true']]);
		vi.stubGlobal('localStorage', {
			getItem: (k: string) => map.get(k) ?? null,
			setItem: (k: string, v: string) => void map.set(k, v),
			removeItem: (k: string) => void map.delete(k),
		} as Storage);
		try {
			install({ topics: [IRAN], rules: [], signedIn: true });
			render(TopicsPage);
			await fireEvent.click(await screen.findByRole('button', { name: 'Log out' }));
			await screen.findByLabelText('MVP password');
			expect(map.has('informed-news:signed-in')).toBe(false);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
