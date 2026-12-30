import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { visit } from '../../tests/app-state.svelte';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import SettingsPage from './SettingsPage.svelte';
import { changePassword, panelRows, passwordProblem, readViewer } from './settingsClient';

vi.mock('$app/state', () => import('../../tests/app-state.svelte'));

const ME = { ok: true, user: { id: 'u1', email: 'riley@example.com' }, admin: false };
const READER_PANELS = { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true };
const OPERATOR_PANELS = { ...READER_PANELS, morning: true };

type Handler = Parameters<typeof installBriefFetchMock>[0];

function install(options: {
	me?: { status: number; body: unknown };
	panels?: Record<string, boolean>;
	put?: Handler;
	password?: Handler;
	logout?: number;
	overview?: unknown;
	keys?: () => object[];
}) {
	let panels = { ...(options.panels ?? READER_PANELS) };
	return installBriefFetchMock((call) => {
		const { url, method, body } = call;
		if (url === '/api/me') return jsonResponse(options.me?.status ?? 200, options.me?.body ?? ME);
		if (url === '/api/me/settings' && method === 'GET') return jsonResponse(200, { ok: true, panels });
		if (url === '/api/me/settings' && method === 'PUT') {
			if (options.put) return options.put(call);
			panels = { ...panels, ...(body as { panels: Record<string, boolean> }).panels };
			return jsonResponse(200, { ok: true, panels });
		}
		if (url === '/api/me/password') return options.password ? options.password(call) : jsonResponse(200, { ok: true });
		if (url === '/api/me/assistant-keys') return jsonResponse(200, { ok: true, keys: options.keys?.() ?? [] });
		if (url === '/api/logout') return jsonResponse(options.logout ?? 200, { ok: true });
		return jsonResponse(404, { ok: false });
	});
}

const assign = vi.fn();

beforeEach(() => {
	visit('http://localhost/shell/settings');
	assign.mockReset();
	vi.stubGlobal('location', { ...window.location, assign, pathname: '/shell/settings', search: '' });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function toggleFor(label: string): HTMLInputElement {
	return screen.getByRole('checkbox', { name: `Show ${label}` }) as HTMLInputElement;
}

describe('Settings page: Home panels (NEWS-460)', () => {
	it('lists the panels in Home order with a Show toggle each (NEWS-518)', async () => {
		install({});
		render(SettingsPage);
		await screen.findByText('riley@example.com');
		await waitFor(() => expect(document.querySelectorAll('[data-panel-row]')).toHaveLength(5));
		const kinds = [...document.querySelectorAll('[data-panel-row]')].map((row) => row.getAttribute('data-panel-row'));
		expect(kinds).toEqual(['moving', 'stories', 'topics', 'cfp', 'quiet']);
		expect(toggleFor("What's moving").checked).toBe(true);
		expect(toggleFor('Stories').checked).toBe(true);
		expect(screen.queryByText('always on')).toBeNull();
		expect(screen.queryByText('Morning')).toBeNull();
	});

	it('lists Morning, with a toggle, only where the server lists it (the operator)', async () => {
		install({ panels: OPERATOR_PANELS });
		render(SettingsPage);
		await waitFor(() => expect(toggleFor('Morning').checked).toBe(true));
	});

	it('shows a panel the account hid as off', async () => {
		install({ panels: { ...READER_PANELS, cfp: false } });
		render(SettingsPage);
		await waitFor(() => expect(toggleFor('CFP roundup').checked).toBe(false));
	});

	it('turns Stories and Quiet on from their default of off, and puts one back when its save fails (NEWS-518)', async () => {
		const mock = install({
			panels: { ...READER_PANELS, stories: false, quiet: false },
			put: ({ body }) => {
				const sent = (body as { panels: Record<string, boolean> }).panels;
				if ('quiet' in sent) return jsonResponse(503, { ok: false });
				return jsonResponse(200, { ok: true, panels: { ...READER_PANELS, quiet: false, ...sent } });
			},
		});
		render(SettingsPage);
		const stories = await waitFor(() => toggleFor('Stories'));
		expect(stories.checked).toBe(false);
		await fireEvent.click(stories);
		await waitFor(() => expect(toggleFor('Stories').getAttribute('aria-disabled')).toBeNull());
		expect(mock.calls.find((c) => c.method === 'PUT')?.body).toEqual({ panels: { stories: true } });
		expect(toggleFor('Stories').checked).toBe(true);
		await fireEvent.click(toggleFor('Quiet'));
		expect((await screen.findByRole('alert')).closest('[data-panel-row]')?.getAttribute('data-panel-row')).toBe('quiet');
		expect(toggleFor('Quiet').checked).toBe(false);
	});

	it('saves a toggle when tapped, sending only that panel', async () => {
		const mock = install({});
		render(SettingsPage);
		const topics = await waitFor(() => toggleFor('Topics'));
		await fireEvent.click(topics);
		await waitFor(() => expect(mock.calls.some((c) => c.method === 'PUT')).toBe(true));
		const put = mock.calls.find((c) => c.method === 'PUT');
		expect(put?.body).toEqual({ panels: { topics: false } });
		expect(put?.credentials).toBe('include');
		await waitFor(() => expect(toggleFor('Topics').getAttribute('aria-disabled')).toBeNull());
		expect(toggleFor('Topics').checked).toBe(false);
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('keeps the toggle disabled while its own save is out', async () => {
		let release: (r: Response) => void = () => {};
		const mock = install({ put: () => new Promise<Response>((resolve) => (release = resolve)) });
		render(SettingsPage);
		const quiet = await waitFor(() => toggleFor('Quiet'));
		await fireEvent.click(quiet);
		await waitFor(() => expect(toggleFor('Quiet').getAttribute('aria-disabled')).toBe('true'));
		expect(toggleFor('Topics').getAttribute('aria-disabled')).toBeNull();
		// A second tap while the save is out changes nothing and sends nothing.
		await fireEvent.click(toggleFor('Quiet'));
		expect(toggleFor('Quiet').checked).toBe(false);
		expect(mock.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
		release(jsonResponse(200, { ok: true, panels: { ...READER_PANELS, quiet: false } }));
		await waitFor(() => expect(toggleFor('Quiet').getAttribute('aria-disabled')).toBeNull());
	});

	it('puts the toggle back and says so when the save fails', async () => {
		install({ put: () => jsonResponse(503, { ok: false, error: 'data unavailable' }) });
		render(SettingsPage);
		const moving = await waitFor(() => toggleFor("What's moving"));
		await fireEvent.click(moving);
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent("Couldn't save. Try again.");
		expect(alert.closest('[data-panel-row]')?.getAttribute('data-panel-row')).toBe('moving');
		expect(toggleFor("What's moving").checked).toBe(true);
		expect(toggleFor("What's moving").getAttribute('aria-disabled')).toBeNull();
	});

	it('flips the toggle at once, then puts it back when the save fails', async () => {
		let release: (r: Response) => void = () => {};
		const mock = install({ put: () => new Promise<Response>((resolve) => (release = resolve)) });
		render(SettingsPage);
		await fireEvent.click(await waitFor(() => toggleFor('Quiet')));
		expect(toggleFor('Quiet').checked).toBe(false);
		expect(mock.calls.find((c) => c.method === 'PUT')?.body).toEqual({ panels: { quiet: false } });
		release(jsonResponse(503, { ok: false, error: 'data unavailable' }));
		await screen.findByRole('alert');
		expect(toggleFor('Quiet').checked).toBe(true);
	});

	it('keeps each failed row\'s message when two saves are out at once and one succeeds', async () => {
		const pending: Record<string, (r: Response) => void> = {};
		install({
			put: ({ body }) =>
				new Promise<Response>((resolve) => {
					const kind = Object.keys((body as { panels: object }).panels)[0]!;
					pending[kind] = resolve;
				}),
		});
		render(SettingsPage);
		await fireEvent.click(await waitFor(() => toggleFor('Topics')));
		await fireEvent.click(toggleFor('CFP roundup'));
		await fireEvent.click(toggleFor('Quiet'));
		await waitFor(() => expect(Object.keys(pending)).toHaveLength(3));
		pending.cfp!(jsonResponse(200, { ok: true, panels: { ...READER_PANELS, cfp: false } }));
		pending.topics!(jsonResponse(503, { ok: false }));
		pending.quiet!(jsonResponse(503, { ok: false }));
		await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
		const rows = screen.getAllByRole('alert').map((a) => a.closest('[data-panel-row]')?.getAttribute('data-panel-row'));
		expect(rows).toEqual(['topics', 'quiet']);
		expect(toggleFor('Topics').checked).toBe(true);
		expect(toggleFor('Quiet').checked).toBe(true);
		expect(toggleFor('CFP roundup').checked).toBe(false);
	});

	it('goes to sign in when a save finds the session has ended', async () => {
		install({ put: () => jsonResponse(401, { ok: false, error: 'Unauthorized' }) });
		render(SettingsPage);
		await fireEvent.click(await waitFor(() => toggleFor('Topics')));
		await waitFor(() => expect(assign).toHaveBeenCalledWith('/shell/sign-in?next=%2Fshell%2Fsettings'));
	});

	it('names each toggle after its panel', async () => {
		install({});
		render(SettingsPage);
		await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(5));
		expect(screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual([
			"Show What's moving",
			'Show Stories',
			'Show Topics',
			'Show CFP roundup',
			'Show Quiet',
		]);
	});

	it('puts the toggle back when the network fails, and clears the message on the next good save', async () => {
		let fail = true;
		install({
			put: ({ body }) => {
				if (fail) throw new TypeError('offline');
				return jsonResponse(200, { ok: true, panels: { ...READER_PANELS, ...(body as { panels: object }).panels } });
			},
		});
		render(SettingsPage);
		await fireEvent.click(await waitFor(() => toggleFor('Topics')));
		await screen.findByRole('alert');
		expect(toggleFor('Topics').checked).toBe(true);
		fail = false;
		await fireEvent.click(toggleFor('Topics'));
		await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
		await waitFor(() => expect(toggleFor('Topics').checked).toBe(false));
	});

	it('says the panels are unavailable when they cannot be read', async () => {
		installBriefFetchMock(({ url }) =>
			url === '/api/me' ? jsonResponse(200, ME) : jsonResponse(503, { ok: false, error: 'data unavailable' }),
		);
		render(SettingsPage);
		expect(await screen.findByText('data unavailable')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Change password' })).toBeInTheDocument();
	});
});

describe('Settings page: who is signed in (NEWS-460)', () => {
	it('links to sign in, back to Settings, when signed out', async () => {
		install({ me: { status: 401, body: { ok: false, error: 'Unauthorized' } } });
		render(SettingsPage);
		const link = await screen.findByRole('link', { name: 'Sign in to change your settings' });
		expect(link).toHaveAttribute('href', '/shell/sign-in?next=%2Fshell%2Fsettings');
	});

	it('tells a password-only sign-in with no account to sign in with email, and offers Sign out', async () => {
		install({ me: { status: 200, body: { ok: true, user: null, admin: true } } });
		render(SettingsPage);
		expect(await screen.findByText('Sign in with your email to change your settings and password.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
		expect(screen.queryByRole('checkbox')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Change password' })).toBeNull();
	});

	it('keeps the panels but not the password form for a password-only sign-in on an account', async () => {
		install({ me: { status: 200, body: { ...ME, passwordOnly: true, admin: true } }, panels: OPERATOR_PANELS });
		render(SettingsPage);
		await waitFor(() => expect(toggleFor('Morning').checked).toBe(true));
		expect(screen.getByText('Sign in with your email to change your password.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Change password' })).toBeNull();
	});

	it('signs out and goes to the sign-in page', async () => {
		const mock = install({});
		render(SettingsPage);
		await fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
		await waitFor(() => expect(assign).toHaveBeenCalledWith('/shell/sign-in'));
		expect(mock.calls.find((c) => c.url === '/api/logout')?.method).toBe('POST');
	});

	it('says so when signing out fails', async () => {
		install({ logout: 503 });
		render(SettingsPage);
		await fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
		expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't sign out. Try again.");
		expect(assign).not.toHaveBeenCalled();
	});
});

describe('Settings page: change password (NEWS-460)', () => {
	async function fill(current: string, next: string) {
		await fireEvent.input(await screen.findByLabelText('Current password'), { target: { value: current } });
		await fireEvent.input(screen.getByLabelText(/New password/), { target: { value: next } });
		await fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
	}

	it('changes the password, clears both fields and says other devices are signed out', async () => {
		const mock = install({});
		render(SettingsPage);
		await fill('old-password-1', 'new-password-12');
		await screen.findByText('Password changed. Your other devices are signed out.');
		expect(mock.calls.find((c) => c.url === '/api/me/password')?.body).toEqual({
			currentPassword: 'old-password-1',
			newPassword: 'new-password-12',
		});
		expect((screen.getByLabelText('Current password') as HTMLInputElement).value).toBe('');
		expect((screen.getByLabelText(/New password/) as HTMLInputElement).value).toBe('');
	});

	it('checks the length before sending', async () => {
		const mock = install({});
		render(SettingsPage);
		await fill('old-password-1', 'short');
		expect(await screen.findByRole('alert')).toHaveTextContent('A new password needs at least 12 characters.');
		expect(mock.calls.some((c) => c.url === '/api/me/password')).toBe(false);
	});

	it("shows the server's words for a wrong current password and keeps the fields", async () => {
		install({ password: () => jsonResponse(403, { ok: false, error: 'Your current password is not right' }) });
		render(SettingsPage);
		await fill('wrong-password', 'new-password-12');
		expect(await screen.findByRole('alert')).toHaveTextContent('Your current password is not right.');
		expect((screen.getByLabelText('Current password') as HTMLInputElement).value).toBe('wrong-password');
		expect(assign).not.toHaveBeenCalled();
	});

	it('goes to sign in when the session has ended', async () => {
		install({ password: () => jsonResponse(401, { ok: false, error: 'Unauthorized' }) });
		render(SettingsPage);
		await fill('old-password-1', 'new-password-12');
		await waitFor(() => expect(assign).toHaveBeenCalledWith('/shell/sign-in?next=%2Fshell%2Fsettings'));
	});
});

describe('settings client (NEWS-460)', () => {
	it('lists Morning only when the settings list it', () => {
		expect(panelRows(READER_PANELS).map((r) => r.kind)).not.toContain('morning');
		expect(panelRows({ ...OPERATOR_PANELS, morning: false }).find((r) => r.kind === 'morning')?.on).toBe(false);
	});

	it('gives a missing toggle its default: Stories and Quiet off, the rest on (NEWS-518)', () => {
		const on = Object.fromEntries(panelRows({}).map((r) => [r.kind, r.on]));
		expect(on).toEqual({ moving: true, stories: false, topics: true, cfp: true, quiet: false });
	});

	it('checks both password fields and the length', () => {
		expect(passwordProblem('', 'new-password-12')).toBe('Enter your current and new password.');
		expect(passwordProblem('a', '12345678901')).toMatch(/12 characters/);
		expect(passwordProblem('a', '123456789012')).toBeNull();
	});

	it('words a rate limit and a server failure plainly', async () => {
		installBriefFetchMock(() => jsonResponse(429, { ok: false, error: 'Too many attempts' }));
		expect(await changePassword('a', '123456789012')).toEqual({
			kind: 'refused',
			message: 'Too many tries. Wait a few minutes, then try again.',
		});
		installBriefFetchMock(() => jsonResponse(503, { ok: false, error: 'Accounts are unavailable' }));
		expect(await changePassword('a', '123456789012')).toEqual({
			kind: 'refused',
			message: "Couldn't change your password. Try again.",
		});
	});

	it('reads the viewer: account, email sign-in or not, no account, signed out', async () => {
		installBriefFetchMock(() => jsonResponse(200, ME));
		expect(await readViewer()).toEqual({ kind: 'account', id: 'u1', email: 'riley@example.com', emailSignIn: true });
		installBriefFetchMock(() => jsonResponse(200, { ...ME, passwordOnly: true }));
		expect(await readViewer()).toEqual({ kind: 'account', id: 'u1', email: 'riley@example.com', emailSignIn: false });
		installBriefFetchMock(() => jsonResponse(200, { ok: true, user: null, admin: false }));
		expect(await readViewer()).toEqual({ kind: 'no-account' });
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		expect(await readViewer()).toEqual({ kind: 'signed-out' });
		installBriefFetchMock(() => jsonResponse(503, { ok: false }));
		expect(await readViewer()).toEqual({ kind: 'unavailable' });
	});
});

describe('coming back to the Settings tab (NEWS-512)', () => {
	function comeBack(): void {
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
		document.dispatchEvent(new Event('visibilitychange'));
	}

	it('keeps a half-typed password while still signed in', async () => {
		install({});
		render(SettingsPage);
		const field = await screen.findByLabelText('Current password');
		await fireEvent.input(field, { target: { value: 'half-typed' } });
		comeBack();
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(screen.getByLabelText('Current password')).toBe(field);
		expect(field).toHaveValue('half-typed');
	});

	it('makes no check while a password change is out: the old session ends before the new one arrives', async () => {
		let release = (): void => {};
		const hold = new Promise<void>((resolve) => (release = resolve));
		const { calls } = install({
			password: async () => {
				await hold;
				return jsonResponse(200, { ok: true });
			},
		});
		render(SettingsPage);
		await fireEvent.input(await screen.findByLabelText('Current password'), { target: { value: 'old password' } });
		await fireEvent.input(screen.getByLabelText(/^New password/), { target: { value: 'a new long password' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
		await waitFor(() => expect(calls.some((call) => call.url === '/api/me/password')).toBe(true));
		const reads = () => calls.filter((call) => call.url === '/api/me').length;
		const before = reads();
		comeBack();
		expect(reads()).toBe(before);
		release();
		expect(await screen.findByText('Password changed. Your other devices are signed out.')).toBeVisible();
	});
});

describe('Settings page: AI assistants (NEWS-544)', () => {
	it('sits between the panels and the password, and drops the keys a new password ended', async () => {
		let keys = [{ id: 'k1', name: 'My laptop', createdAt: '2026-12-29T17:00:00Z', lastUsedAt: null }];
		install({
			keys: () => keys,
			password: () => {
				keys = [];
				return jsonResponse(200, { ok: true });
			},
		});
		render(SettingsPage);
		await screen.findByText('My laptop');
		const boxes = [...document.querySelectorAll('[data-settings-box]')].map((box) => box.getAttribute('data-settings-box'));
		expect(boxes).toEqual(['panels', 'assistants', 'password']);
		await fireEvent.input(screen.getByLabelText('Current password'), { target: { value: 'old-password' } });
		await fireEvent.input(screen.getByLabelText(/^New password/), { target: { value: 'a-longer-password' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
		await screen.findByText('Nothing is connected yet.');
	});
});
