import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import AdminCategoriesPage from './AdminCategoriesPage.svelte';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const CATEGORIES = [
	{ id: 'world', name: 'World', sort: 0 },
	{ id: 'middle-east', name: 'Middle East', sort: 1 },
];
const IRAN = { id: 't1', name: 'Iran war', kind: 'desired', level: 'core', description: '', keywords: [], searchQuery: '', sections: [], notes: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };

type Call = { url: string; method: string; body: unknown };

function install(options: { admin?: boolean; add?: (call: Call) => Response; list?: () => Response } = {}) {
	let categories = CATEGORIES;
	return installBriefFetchMock((call) => {
		if (call.url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: options.admin ?? true });
		if (call.url === '/api/admin/categories' && call.method === 'GET') return options.list?.() ?? jsonResponse(200, { ok: true, categories });
		if (call.url === '/api/admin/categories' && call.method === 'POST') {
			if (options.add) return options.add(call);
			const body = call.body as { id: string; name: string };
			categories = [...categories, { id: body.id, name: body.name, sort: categories.length }];
			return jsonResponse(201, { ok: true, category: categories[categories.length - 1] });
		}
		if (call.url === '/api/topics' && call.method === 'GET') return jsonResponse(200, { ok: true, topics: [IRAN] });
		if (call.url === '/api/brief/mutes') return jsonResponse(200, { ok: true, rules: [] });
		if (call.url === '/api/brief/overview') return jsonResponse(200, { ok: true, signedIn: true, keysOn: true, refresh: { running: false, last: null } });
		if (call.url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: null });
		return jsonResponse(404, { ok: false });
	});
}

describe('AdminCategoriesPage gate (NEWS-465)', () => {
	it('gives a reader the not-found words and reads neither categories nor topics', async () => {
		const mock = install({ admin: false });
		render(AdminCategoriesPage);
		await waitFor(() => expect(document.querySelector('[data-admin-denied]')).not.toBeNull());
		expect(screen.queryByRole('heading', { name: 'Categories & topics' })).toBeNull();
		expect(mock.calls.some((call) => call.url.startsWith('/api/admin/categories') || call.url === '/api/topics')).toBe(false);
	});
});

describe('AdminCategoriesPage (NEWS-465)', () => {
	it('marks Categories & topics as the current tab', async () => {
		install();
		render(AdminCategoriesPage);
		const nav = await screen.findByRole('navigation', { name: 'Admin' });
		expect(within(nav).getByRole('link', { name: /^Categories/ })).toHaveAttribute('aria-current', 'page');
	});

	it('lists the story categories in order, with the Add form and its rules', async () => {
		install();
		render(AdminCategoriesPage);
		expect(await screen.findByRole('heading', { level: 1, name: 'Categories & topics' })).toBeInTheDocument();
		const list = await screen.findByRole('list', { name: 'Story categories' });
		const rows = within(list).getAllByRole('listitem');
		expect(rows.map((row) => row.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['0 World world', '1 Middle East middle-east']);
		expect(screen.getByRole('heading', { name: 'Story categories · 2' })).toBeInTheDocument();
		expect(screen.getByLabelText('Id')).toBeInTheDocument();
		expect(screen.getByLabelText('Name')).toBeInTheDocument();
		expect(screen.getByText(/lowercase-hyphen id; a name or id already in use is refused; it goes last/)).toBeInTheDocument();
	});

	it('adds a category and shows it at the end', async () => {
		const mock = install();
		render(AdminCategoriesPage);
		const list = await screen.findByRole('list', { name: 'Story categories' });
		const form = list.parentElement!.querySelector('form')!;
		await fireEvent.input(within(form).getByLabelText('Id'), { target: { value: ' economy ' } });
		await fireEvent.input(within(form).getByLabelText('Name'), { target: { value: 'Economy' } });
		await fireEvent.click(within(form).getByRole('button', { name: 'Add' }));
		await screen.findByText('economy');
		expect(mock.calls.find((call) => call.method === 'POST')?.body).toEqual({ id: 'economy', name: 'Economy' });
		expect((within(form).getByLabelText('Id') as HTMLInputElement).value).toBe('');
		expect(screen.getByRole('heading', { name: 'Story categories · 3' })).toBeInTheDocument();
	});

	it('says the list may be stale, not that the add failed, when the list cannot be read after an add', async () => {
		let reads = 0;
		install({ list: () => (reads++ === 0 ? jsonResponse(200, { ok: true, categories: CATEGORIES }) : jsonResponse(503, { ok: false })) });
		render(AdminCategoriesPage);
		const list = await screen.findByRole('list', { name: 'Story categories' });
		const form = list.parentElement!.querySelector('form')!;
		await fireEvent.input(within(form).getByLabelText('Id'), { target: { value: 'economy' } });
		await fireEvent.input(within(form).getByLabelText('Name'), { target: { value: 'Economy' } });
		await fireEvent.click(within(form).getByRole('button', { name: 'Add' }));
		await waitFor(() => expect(document.querySelector('[data-list-error]')).not.toBeNull());
		// The add went through: the form is empty, and the error is not under the Add button.
		expect((within(form).getByLabelText('Id') as HTMLInputElement).value).toBe('');
		expect(form.parentElement!.querySelector('form + [role="alert"]')).toBeNull();
	});

	it('shows the server words for a refusal and keeps what was typed', async () => {
		install({ add: () => jsonResponse(409, { ok: false, error: 'a category with id world already exists' }) });
		render(AdminCategoriesPage);
		const list = await screen.findByRole('list', { name: 'Story categories' });
		const form = list.parentElement!.querySelector('form')!;
		await fireEvent.input(within(form).getByLabelText('Id'), { target: { value: 'world' } });
		await fireEvent.input(within(form).getByLabelText('Name'), { target: { value: 'World again' } });
		await fireEvent.click(within(form).getByRole('button', { name: 'Add' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('a category with id world already exists');
		expect((within(form).getByLabelText('Id') as HTMLInputElement).value).toBe('world');
	});

	it("holds today's Edit topics form: the topics, the add form and the mutes", async () => {
		install();
		render(AdminCategoriesPage);
		expect(await screen.findByRole('heading', { name: 'Topics · what the Brief looks for' })).toBeInTheDocument();
		expect(await screen.findByText('Iran war')).toBeInTheDocument();
		expect(screen.getByRole('region', { name: 'Add topic' })).toBeInTheDocument();
		expect(screen.getByRole('region', { name: /^Core/ })).toBeInTheDocument();
	});

	it('says data unavailable when the categories cannot be read, and signed out on a 401', async () => {
		install({ list: () => jsonResponse(503, { ok: false }) });
		render(AdminCategoriesPage);
		expect(await screen.findByText('data unavailable')).toBeInTheDocument();
		cleanup();
		install({ list: () => jsonResponse(401, { ok: false }) });
		render(AdminCategoriesPage);
		expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/shell/sign-in?next=%2Fshell%2Fadmin%2Fcategories');
	});
});
