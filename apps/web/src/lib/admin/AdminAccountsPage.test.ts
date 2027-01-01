import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import AdminAccountsPage from './AdminAccountsPage.svelte';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const wire = (over: Record<string, unknown>) => ({
	id: 'u',
	email: 'x@example.com',
	displayName: 'X',
	createdAt: '2026-11-20T12:00:00.000Z',
	disabledAt: null,
	admin: false,
	follows: { stories: 0, topics: 0 },
	started: false,
	...over,
});

const PHIL = wire({ id: 'u1', email: 'phil@example.com', displayName: 'Phil', admin: true, follows: { stories: 9, topics: 2 }, started: true });
const SAM = wire({ id: 'u2', email: 'sam@example.com', displayName: 'Sam' });
const RILEY = wire({ id: 'u3', email: 'riley@example.com', displayName: 'Riley', follows: { stories: 3, topics: 0 }, started: true });
const OLD = wire({ id: 'u4', email: 'test@example.com', displayName: 'Old test', disabledAt: '2026-12-02T12:00:00.000Z' });

type Call = { url: string; method: string; body: unknown };

function install(options: { admin?: boolean; users?: unknown[]; change?: (call: Call) => Response } = {}) {
	let users = options.users ?? [PHIL, SAM, RILEY, OLD];
	const mock = installBriefFetchMock((call) => {
		if (call.url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: options.admin ?? true });
		if (call.url === '/api/admin/users' && call.method === 'GET') return jsonResponse(200, { ok: true, users });
		if (call.url.startsWith('/api/admin/users') && call.method === 'POST' && options.change) return options.change(call);
		if (call.url === '/api/brief/overview') return jsonResponse(200, { ok: true, signedIn: true, keysOn: true, refresh: { running: false, last: null } });
		if (call.url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: null });
		return jsonResponse(404, { ok: false });
	});
	return { mock, setUsers: (next: unknown[]) => (users = next) };
}

const row = (email: string) => document.querySelector<HTMLElement>(`[data-account="${email}"]`)!;

describe('AdminAccountsPage gate (NEWS-463)', () => {
	it('draws nothing of the admin frame while the answer is out, and the not-found words for a reader', async () => {
		const { mock } = install({ admin: false });
		render(AdminAccountsPage);
		expect(document.querySelector('nav[aria-label="Admin"]')).toBeNull();
		await waitFor(() => expect(document.querySelector('[data-admin-denied]')).not.toBeNull());
		expect(screen.getByRole('heading', { level: 1, name: '404' })).toBeInTheDocument();
		expect(screen.getByText('Not Found')).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Accounts' })).toBeNull();
		expect(document.querySelector('nav[aria-label="Admin"]')).toBeNull();
		// A reader never asks for the list.
		expect(mock.calls.some((call) => call.url === '/api/admin/users')).toBe(false);
	});
});

describe('AdminAccountsPage (NEWS-463)', () => {
	it('draws the tabs: Accounts, Stories, Checks, Agents and Categories links, Integrations a slot', async () => {
		install();
		render(AdminAccountsPage);
		const nav = await screen.findByRole('navigation', { name: 'Admin' });
		const accounts = within(nav).getByRole('link', { name: 'Accounts' });
		expect(accounts).toHaveAttribute('href', '/shell/admin');
		expect(accounts).toHaveAttribute('aria-current', 'page');
		expect(within(nav).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
			'/shell/admin',
			'/shell/admin/stories',
			'/shell/admin/suggestions',
			'/shell/admin/checks',
			'/shell/admin/agents',
			'/shell/admin/categories',
			'/shell/admin/agents#integrations',
		]);
		// NEWS-464: every drawn tab now has a page; none is left disabled.
		expect(nav.querySelector('[aria-disabled="true"]')).toBeNull();
		expect(nav).toHaveTextContent('Categories & topics');
		expect(nav).toHaveTextContent('Integrations (slot)');
	});

	it('lists every account with its status, date and follows, and the right actions', async () => {
		install();
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		expect(within(row('phil@example.com')).getByText('phil@example.com · admin')).toBeInTheDocument();
		expect(within(row('phil@example.com')).getByText('your account')).toBeInTheDocument();
		expect(within(row('phil@example.com')).queryByRole('button')).toBeNull();
		expect(row('phil@example.com')).toHaveTextContent('9 stories');
		expect(row('sam@example.com')).toHaveTextContent('0 · not started');
		expect(row('riley@example.com')).toHaveTextContent('3 stories');
		expect(within(row('sam@example.com')).getByRole('button', { name: 'Reset password' })).toBeInTheDocument();
		expect(within(row('sam@example.com')).getByRole('button', { name: 'Disable' })).toBeInTheDocument();
		const old = row('test@example.com');
		expect(old).toHaveTextContent('DISABLED Dec 2');
		expect(within(old).getByRole('button', { name: 'Re-enable' })).toBeInTheDocument();
		expect(within(old).queryByRole('button', { name: 'Disable' })).toBeNull();
		expect(old).toHaveTextContent('—');
	});

	it('creates an account, shows the password once with Copy, and reads the list again', async () => {
		const { mock, setUsers } = install({
			change: () => jsonResponse(201, { ok: true, user: wire({ id: 'u9', email: 'new@example.com', displayName: 'New' }), password: 'rx-7Vq-Lm2-K9a' }),
		});
		const writeText = vi.fn(async () => {});
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		setUsers([PHIL, SAM, RILEY, OLD, wire({ id: 'u9', email: 'new@example.com', displayName: 'New' })]);
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: ' new@example.com ' } });
		await fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'New' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
		await screen.findByText('Temporary password, shown once:', { exact: false });
		expect(document.querySelector('[data-issued-password]')).toHaveTextContent('rx-7Vq-Lm2-K9a');
		expect(screen.getByText('✓ Created new@example.com')).toBeInTheDocument();
		expect(screen.getByText(/Send it yourself \(Signal, email\)\. They can change it under Settings\. The site keeps only its hash\./)).toBeInTheDocument();
		const post = mock.calls.find((call) => call.method === 'POST');
		expect(post?.body).toEqual({ email: 'new@example.com', displayName: 'New' });
		await screen.findByText('5 accounts · 4 active · invite only');
		expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('');
		await fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
		expect(writeText).toHaveBeenCalledWith('rx-7Vq-Lm2-K9a');
		expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
	});

	it('shows the server words when a create is refused, and keeps what was typed', async () => {
		install({ change: () => jsonResponse(409, { ok: false, error: 'an account with that email already exists' }) });
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'sam@example.com' } });
		await fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'Sam' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
		expect(await screen.findByText('an account with that email already exists')).toBeInTheDocument();
		expect(document.querySelector('[data-issued]')).toBeNull();
		expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('sam@example.com');
	});

	it('resets a password and shows the new one once', async () => {
		const { mock } = install({ change: () => jsonResponse(200, { ok: true, user: SAM, password: 'fresh-pass-1' }) });
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		await fireEvent.click(within(row('sam@example.com')).getByRole('button', { name: 'Reset password' }));
		await waitFor(() => expect(document.querySelector('[data-issued-password]')).toHaveTextContent('fresh-pass-1'));
		expect(mock.calls.find((call) => call.method === 'POST')?.url).toBe('/api/admin/users/u2/password');
	});

	it('takes the last password off screen when a disable or re-enable goes through', async () => {
		const { setUsers } = install({
			change: (call) =>
				call.url.endsWith('/password')
					? jsonResponse(200, { ok: true, user: SAM, password: 'fresh-pass-1' })
					: jsonResponse(200, { ok: true, user: RILEY }),
		});
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		await fireEvent.click(within(row('sam@example.com')).getByRole('button', { name: 'Reset password' }));
		await waitFor(() => expect(document.querySelector('[data-issued-password]')).toHaveTextContent('fresh-pass-1'));
		setUsers([PHIL, SAM, { ...RILEY, disabledAt: '2026-12-19T01:00:00.000Z' }, OLD]);
		await fireEvent.click(within(row('riley@example.com')).getByRole('button', { name: 'Disable' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Disable Riley' }));
		await waitFor(() => expect(document.querySelector('[data-issued]')).toBeNull());

		await fireEvent.click(within(row('sam@example.com')).getByRole('button', { name: 'Reset password' }));
		await waitFor(() => expect(document.querySelector('[data-issued-password]')).toHaveTextContent('fresh-pass-1'));
		await fireEvent.click(within(row('riley@example.com')).getByRole('button', { name: 'Re-enable' }));
		await waitFor(() => expect(document.querySelector('[data-issued]')).toBeNull());
	});

	it('asks before it disables, and Cancel changes nothing', async () => {
		const { mock } = install({ change: () => jsonResponse(200, { ok: true, user: RILEY }) });
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		await fireEvent.click(within(row('riley@example.com')).getByRole('button', { name: 'Disable' }));
		const confirm = document.querySelector<HTMLElement>('[data-disable-confirm]')!;
		expect(within(confirm).getByText('Disable Riley?')).toBeInTheDocument();
		expect(confirm).toHaveTextContent("They're signed out on their next action and can't sign in again.");
		expect(mock.calls.some((call) => call.method === 'POST')).toBe(false);
		await fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
		expect(document.querySelector('[data-disable-confirm]')).toBeNull();
		expect(mock.calls.some((call) => call.method === 'POST')).toBe(false);
	});

	it('disables on confirm, then reads the list again', async () => {
		const { mock, setUsers } = install({ change: () => jsonResponse(200, { ok: true, user: RILEY }) });
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		setUsers([PHIL, SAM, { ...RILEY, disabledAt: '2026-12-19T01:00:00.000Z' }, OLD]);
		await fireEvent.click(within(row('riley@example.com')).getByRole('button', { name: 'Disable' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Disable Riley' }));
		await screen.findByText('4 accounts · 2 active · invite only');
		expect(mock.calls.find((call) => call.method === 'POST')?.url).toBe('/api/admin/users/u3/disable');
		expect(document.querySelector('[data-disable-confirm]')).toBeNull();
		expect(within(row('riley@example.com')).getByRole('button', { name: 'Re-enable' })).toBeInTheDocument();
	});

	it('re-enables a disabled account', async () => {
		const { mock, setUsers } = install({ change: () => jsonResponse(200, { ok: true, user: OLD }) });
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		setUsers([PHIL, SAM, RILEY, { ...OLD, disabledAt: null }]);
		await fireEvent.click(within(row('test@example.com')).getByRole('button', { name: 'Re-enable' }));
		await screen.findByText('4 accounts · 4 active · invite only');
		expect(mock.calls.find((call) => call.method === 'POST')?.url).toBe('/api/admin/users/u4/enable');
	});

	it('shows the API string when a reset is refused (the password-only 403) and no password', async () => {
		install({ change: () => jsonResponse(403, { ok: false, error: 'sign in with your email to change accounts' }) });
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		await fireEvent.click(within(row('sam@example.com')).getByRole('button', { name: 'Reset password' }));
		expect(await screen.findByText('sign in with your email to change accounts')).toBeInTheDocument();
		expect(document.querySelector('[data-issued]')).toBeNull();
	});

	it('keeps the Disable question open when the disable is refused, and shows the API words', async () => {
		install({ change: () => jsonResponse(403, { ok: false, error: 'sign in with your email to change accounts' }) });
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		await fireEvent.click(within(row('riley@example.com')).getByRole('button', { name: 'Disable' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Disable Riley' }));
		expect(await screen.findByText('sign in with your email to change accounts')).toBeInTheDocument();
		expect(document.querySelector('[data-disable-confirm]')).not.toBeNull();
	});

	it('clears the last password when the next reset is refused', async () => {
		let calls = 0;
		install({
			change: () => (++calls === 1 ? jsonResponse(200, { ok: true, user: SAM, password: 'first-pass' }) : jsonResponse(503, { ok: false, error: 'data unavailable' })),
		});
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
		await fireEvent.click(within(row('sam@example.com')).getByRole('button', { name: 'Reset password' }));
		await waitFor(() => expect(document.querySelector('[data-issued-password]')).toHaveTextContent('first-pass'));
		await fireEvent.click(within(row('riley@example.com')).getByRole('button', { name: 'Reset password' }));
		await screen.findByRole('alert');
		expect(document.querySelector('[data-issued]')).toBeNull();
	});

	it('says so when the list cannot be read again after a change', async () => {
		let reads = 0;
		installBriefFetchMock((call) => {
			if (call.url === '/api/me') return jsonResponse(200, { ok: true, admin: true });
			if (call.url === '/api/admin/users' && call.method === 'GET') {
				return ++reads === 1 ? jsonResponse(200, { ok: true, users: [PHIL, SAM] }) : jsonResponse(503, { ok: false });
			}
			if (call.method === 'POST') return jsonResponse(200, { ok: true, user: SAM, password: 'p' });
			return jsonResponse(404, { ok: false });
		});
		render(AdminAccountsPage);
		await screen.findByText('2 accounts · 2 active · invite only');
		await fireEvent.click(within(row('sam@example.com')).getByRole('button', { name: 'Disable' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Disable Sam' }));
		expect(await screen.findByText('data unavailable')).toBeInTheDocument();
	});

	it('says data unavailable when the list cannot be read', async () => {
		installBriefFetchMock((call) => {
			if (call.url === '/api/me') return jsonResponse(200, { ok: true, admin: true });
			if (call.url === '/api/admin/users') return jsonResponse(503, { ok: false, error: 'data unavailable' });
			return jsonResponse(404, { ok: false });
		});
		render(AdminAccountsPage);
		expect(await screen.findByText('data unavailable')).toBeInTheDocument();
	});
});

describe('AdminAccountsPage review fixes (NEWS-463)', () => {
	const open = async () => {
		render(AdminAccountsPage);
		await screen.findByText('4 accounts · 3 active · invite only');
	};

	it('describes the question, returns focus to Disable on Cancel, and closes on Escape', async () => {
		install({ change: () => jsonResponse(200, { ok: true, user: RILEY }) });
		await open();
		const disableButton = within(row('riley@example.com')).getByRole('button', { name: 'Disable' });
		await fireEvent.click(disableButton);
		const confirm = document.querySelector<HTMLElement>('[data-disable-confirm]')!;
		expect(confirm.getAttribute('aria-describedby')).toBe('confirm-p');
		expect(document.getElementById('confirm-p')).not.toBeNull();
		await fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(document.activeElement).toBe(disableButton));
		await fireEvent.click(disableButton);
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		expect(document.querySelector('[data-disable-confirm]')).toBeNull();
		await waitFor(() => expect(document.activeElement).toBe(disableButton));
	});

	it('focuses the Re-enable button after a disable finishes', async () => {
		const { setUsers } = install({ change: () => jsonResponse(200, { ok: true, user: RILEY }) });
		await open();
		setUsers([PHIL, SAM, { ...RILEY, disabledAt: '2026-12-19T01:00:00.000Z' }, OLD]);
		await fireEvent.click(within(row('riley@example.com')).getByRole('button', { name: 'Disable' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Disable Riley' }));
		await screen.findByText('4 accounts · 2 active · invite only');
		await waitFor(() =>
			expect(document.activeElement).toBe(within(row('riley@example.com')).getByRole('button', { name: 'Re-enable' })),
		);
	});

	it('focuses the Disable button after a re-enable finishes (NEWS-485)', async () => {
		const { setUsers } = install({ change: () => jsonResponse(200, { ok: true, user: OLD }) });
		await open();
		setUsers([PHIL, SAM, RILEY, { ...OLD, disabledAt: null }]);
		within(row('test@example.com')).getByRole('button', { name: 'Re-enable' }).focus();
		await fireEvent.click(within(row('test@example.com')).getByRole('button', { name: 'Re-enable' }));
		await screen.findByText('4 accounts · 4 active · invite only');
		await waitFor(() =>
			expect(document.activeElement).toBe(within(row('test@example.com')).getByRole('button', { name: 'Disable' })),
		);
	});

	it('leaves focus alone after a re-enable when the operator has moved on (NEWS-485)', async () => {
		const { setUsers } = install({ change: () => jsonResponse(200, { ok: true, user: OLD }) });
		await open();
		setUsers([PHIL, SAM, RILEY, { ...OLD, disabledAt: null }]);
		await fireEvent.click(within(row('test@example.com')).getByRole('button', { name: 'Re-enable' }));
		const email = screen.getByPlaceholderText('name@example.com');
		email.focus();
		await screen.findByText('4 accounts · 4 active · invite only');
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(document.activeElement).toBe(email);
	});

	it('leaves focus on Re-enable when the re-enable is refused (NEWS-485)', async () => {
		install({ change: () => jsonResponse(403, { ok: false, error: 'sign in with your email to change accounts' }) });
		await open();
		const button = within(row('test@example.com')).getByRole('button', { name: 'Re-enable' });
		button.focus();
		await fireEvent.click(button);
		expect(await screen.findByText('sign in with your email to change accounts')).toBeInTheDocument();
		expect(document.activeElement).toBe(button);
	});

	it('offers sign-in when a change answers 401', async () => {
		install({ change: () => jsonResponse(401, { ok: false, error: 'Unauthorized' }) });
		await open();
		await fireEvent.click(within(row('sam@example.com')).getByRole('button', { name: 'Reset password' }));
		const link = await screen.findByRole('link', { name: 'Sign in' });
		expect(link.getAttribute('href')).toBe('/shell/sign-in?next=%2Fshell%2Fadmin');
		expect(screen.queryByText('Unauthorized')).toBeNull();
	});

	it('offers sign-in when the list read answers 401', async () => {
		installBriefFetchMock((call) => {
			if (call.url === '/api/me') return jsonResponse(200, { ok: true, admin: true });
			if (call.url === '/api/admin/users') return jsonResponse(401, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(AdminAccountsPage);
		expect(await screen.findByRole('link', { name: 'Sign in' })).toBeInTheDocument();
		expect(screen.queryByText('data unavailable')).toBeNull();
	});

	it('keeps a new account password on show when a busy row is tapped again', async () => {
		let release: () => void = () => {};
		installBriefFetchMock(async (call) => {
			if (call.url === '/api/me') return jsonResponse(200, { ok: true, admin: true });
			if (call.url === '/api/admin/users' && call.method === 'GET') return jsonResponse(200, { ok: true, users: [PHIL, SAM] });
			if (call.url === '/api/admin/users/u2/password') {
				await new Promise<void>((resolve) => (release = resolve));
				return jsonResponse(200, { ok: true, user: SAM, password: 'reset-pw' });
			}
			if (call.method === 'POST') return jsonResponse(200, { ok: true, user: SAM, password: 'created-pw' });
			return jsonResponse(404, { ok: false });
		});
		render(AdminAccountsPage);
		await screen.findByText('2 accounts · 2 active · invite only');
		const button = within(row('sam@example.com')).getByRole('button', { name: 'Reset password' });
		await fireEvent.click(button);
		const email = document.querySelector<HTMLInputElement>('input[type="email"]')!;
		await fireEvent.input(email, { target: { value: 'n@example.com' } });
		await fireEvent.input(document.querySelector<HTMLInputElement>('input[type="text"]')!, { target: { value: 'N' } });
		await fireEvent.submit(email.form!);
		await waitFor(() => expect(document.querySelector('[data-issued-password]')).toHaveTextContent('created-pw'));
		await fireEvent.click(button);
		expect(document.querySelector('[data-issued-password]')).toHaveTextContent('created-pw');
		release();
	});

	it('does not let an older list overwrite a newer one', async () => {
		const resolvers: Array<() => void> = [];
		let reads = 0;
		installBriefFetchMock(async (call) => {
			if (call.url === '/api/me') return jsonResponse(200, { ok: true, admin: true });
			if (call.url === '/api/admin/users' && call.method === 'GET') {
				const n = ++reads;
				if (n === 1) return jsonResponse(200, { ok: true, users: [PHIL, SAM] });
				if (n === 2) await new Promise<void>((resolve) => resolvers.push(resolve));
				return jsonResponse(200, { ok: true, users: n === 2 ? [PHIL] : [PHIL, SAM, RILEY] });
			}
			if (call.method === 'POST') return jsonResponse(200, { ok: true, user: SAM, password: 'p' });
			return jsonResponse(404, { ok: false });
		});
		render(AdminAccountsPage);
		await screen.findByText('2 accounts · 2 active · invite only');
		const email = document.querySelector<HTMLInputElement>('input[type="email"]')!;
		const name = document.querySelector<HTMLInputElement>('input[type="text"]')!;
		await fireEvent.input(email, { target: { value: 'a@example.com' } });
		await fireEvent.input(name, { target: { value: 'A' } });
		await fireEvent.submit(email.form!);
		await waitFor(() => expect(resolvers.length).toBe(1));
		await fireEvent.input(email, { target: { value: 'b@example.com' } });
		await fireEvent.input(name, { target: { value: 'B' } });
		await fireEvent.submit(email.form!);
		await screen.findByText('3 accounts · 3 active · invite only');
		resolvers[0]!();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(screen.getByText('3 accounts · 3 active · invite only')).toBeInTheDocument();
	});

	it('marks Disable busy while a reset on that row is out, and opens no question', async () => {
		let release: () => void = () => {};
		installBriefFetchMock(async (call) => {
			if (call.url === '/api/me') return jsonResponse(200, { ok: true, admin: true });
			if (call.url === '/api/admin/users' && call.method === 'GET') return jsonResponse(200, { ok: true, users: [PHIL, SAM] });
			if (call.method === 'POST') {
				await new Promise<void>((resolve) => (release = resolve));
				return jsonResponse(200, { ok: true, user: SAM, password: 'p' });
			}
			return jsonResponse(404, { ok: false });
		});
		render(AdminAccountsPage);
		await screen.findByText('2 accounts · 2 active · invite only');
		const inRow = within(row('sam@example.com'));
		await fireEvent.click(inRow.getByRole('button', { name: 'Reset password' }));
		const disableButton = inRow.getByRole('button', { name: 'Disable' });
		expect(disableButton.getAttribute('aria-disabled')).toBe('true');
		await fireEvent.click(disableButton);
		expect(document.querySelector('[data-disable-confirm]')).toBeNull();
		release();
	});
});
