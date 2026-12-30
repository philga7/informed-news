import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { mcpUrl } from '$lib/api/apiUrl';
import AssistantKeys from './AssistantKeys.svelte';
import { keyLine } from './assistantKeysClient';

/** The AI assistants box in Settings (NEWS-544). */

const PATH = '/api/me/assistant-keys';
const OLD = { id: 'k1', name: 'informed-brain', createdAt: '2026-12-29T17:00:00Z', lastUsedAt: null };
const NEW = { id: 'k2', name: 'My laptop', createdAt: '2026-12-30T17:00:00Z', lastUsedAt: null };
const SECRET = `inrd_${'a'.repeat(43)}`;

type Handler = Parameters<typeof installBriefFetchMock>[0];

function install(options: { keys?: object[]; connections?: object[]; get?: number; post?: Handler; remove?: Handler } = {}) {
	return installBriefFetchMock((call) => {
		if (call.url === PATH && call.method === 'GET') {
			return jsonResponse(options.get ?? 200, { ok: true, keys: options.keys ?? [], connections: options.connections });
		}
		if (call.method === 'POST') return options.post?.(call) ?? jsonResponse(201, { ok: true, key: NEW, secret: SECRET });
		if (call.method === 'DELETE') return options.remove?.(call) ?? jsonResponse(200, { ok: true });
		return jsonResponse(404, { ok: false });
	});
}

function show(emailSignIn = true) {
	const onSignedOut = vi.fn();
	render(AssistantKeys, { emailSignIn, onSignedOut });
	return onSignedOut;
}

async function make(name = 'My laptop') {
	await fireEvent.input(await screen.findByLabelText('Name'), { target: { value: name } });
	await fireEvent.click(screen.getByRole('button', { name: 'Make a key' }));
}

// Dates show no year while it is the current one, so the clock stands still in 2026.
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T18:00:00.000Z') });
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('AI assistants in Settings (NEWS-544)', () => {
	it.each([404, 503])('draws nothing when the keys answer %i', async (get) => {
		const mock = install({ get });
		show();
		await waitFor(() => expect(mock.calls).toHaveLength(1));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(document.querySelector('[data-settings-box]')).toBeNull();
	});

	it('makes a key, shows it once with the command, and copies both in full', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
		const mock = install({ keys: [OLD] });
		show();
		await make('  My laptop ');
		await screen.findByText('✓ Key made: My laptop');
		expect(mock.calls.find((call) => call.method === 'POST')?.body).toEqual({ name: 'My laptop' });
		expect(document.querySelector('[data-new-key]')?.textContent).toBe(SECRET);
		expect(document.querySelector('[data-command]')?.textContent).not.toContain(SECRET);
		expect([...document.querySelectorAll('[data-key]')].map((row) => row.getAttribute('data-key'))).toEqual(['k2', 'k1']);

		await fireEvent.click(screen.getByRole('button', { name: 'Copy key' }));
		expect(writeText).toHaveBeenLastCalledWith(SECRET);
		await fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
		expect(writeText).toHaveBeenLastCalledWith(
			`claude mcp add --transport http informed-news ${location.origin}/mcp --header "Authorization: Bearer ${SECRET}"`,
		);
		expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
	});

	it('shows the whole command when it cannot copy', async () => {
		vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
		install();
		show();
		await make();
		await fireEvent.click(await screen.findByRole('button', { name: 'Copy command' }));
		await screen.findByText("Couldn't copy. Select the text instead.");
		expect(document.querySelector('[data-command]')?.textContent).toContain(SECRET);
	});

	it('needs a name, and says why the server refused', async () => {
		const mock = install({ post: () => jsonResponse(409, { ok: false, error: 'an account can have 10 keys; turn one off first' }) });
		show();
		await make('  ');
		expect((await screen.findByRole('alert')).textContent).toMatch(/^Give the key a name/);
		expect(mock.calls.some((call) => call.method === 'POST')).toBe(false);
		await make('x');
		await screen.findByText('An account can have 10 keys; turn one off first.');
	});

	it('asks before turning a key off; Cancel and Escape keep it', async () => {
		const mock = install({ keys: [OLD] });
		show();
		const off = await screen.findByRole('button', { name: 'Turn off informed-brain' });
		await fireEvent.click(off);
		expect(document.activeElement?.textContent).toBe('Cancel');
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(document.activeElement).toBe(off));
		await fireEvent.click(off);
		await fireEvent.keyDown(window, { key: 'Escape' });
		await waitFor(() => expect(screen.queryByText('Turn off informed-brain?')).toBeNull());
		expect(mock.calls.some((call) => call.method === 'DELETE')).toBe(false);

		await fireEvent.click(off);
		await fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
		await screen.findByText('Nothing is connected yet.');
		expect(mock.calls.at(-1)).toMatchObject({ method: 'DELETE', url: `${PATH}/k1` });
		expect(document.activeElement?.textContent).toBe('AI assistants');
	});

	it('keeps the key and says so when turning it off fails; takes a new key off the screen with it', async () => {
		let status = 503;
		install({ remove: () => jsonResponse(status, { ok: false, error: 'data unavailable' }) });
		show();
		await make();
		await fireEvent.click(await screen.findByRole('button', { name: 'Turn off My laptop' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
		expect((await screen.findByRole('alert')).textContent).toBe("That didn't go through. Try again.");
		expect(document.querySelector('[data-key="k2"]')).not.toBeNull();
		status = 200;
		await fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
		await waitFor(() => expect(document.querySelector('[data-new-key]')).toBeNull());
	});

	it('goes to sign in when the session has ended', async () => {
		install({ post: () => jsonResponse(401, { ok: false, error: 'Unauthorized' }) });
		const onSignedOut = show();
		await make();
		await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
	});

	it('lists keys but changes none for the site-password sign-in', async () => {
		install({ keys: [OLD] });
		show(false);
		await screen.findByText('Sign in with your email to make a key or turn one off.');
		expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Copy address']);
	});

	it("gives the address for Claude's apps, and lists the ones that signed in among the keys (NEWS-545)", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
		const app = { id: 'c1', app: 'Claude', createdAt: '2026-12-30T12:00:00Z', lastUsedAt: null };
		const mock = install({ keys: [NEW, OLD], connections: [app] });
		show();
		await fireEvent.click(await screen.findByRole('button', { name: 'Copy address' }));
		expect(writeText).toHaveBeenLastCalledWith(`${location.origin}/mcp`);
		const rows = [...document.querySelectorAll('[data-key]')];
		expect(rows.map((row) => row.getAttribute('data-key'))).toEqual(['k2', 'c1', 'k1']);
		expect(rows[1]?.textContent).toMatch(/Claude\s+Signed in Dec 30 · not used yet/);

		await fireEvent.click(screen.getByRole('button', { name: 'Turn off Claude' }));
		await screen.findByText('It stops working right away. To connect again, connect it in Claude again.');
		await fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
		await waitFor(() => expect(document.querySelector('[data-key="c1"]')).toBeNull());
		expect(mock.calls.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/me/assistant-connections/c1' });
	});

	it('words when a key was made and used', () => {
		const now = new Date(2026, 11, 30, 15);
		const at = (...parts: [number, number, number, number?, number?]) => new Date(...parts).toISOString();
		const key = { ...OLD, kind: 'key' as const, createdAt: at(2026, 11, 29) };
		expect(keyLine(key, now)).toBe('Key made Dec 29 · not used yet');
		expect(keyLine({ ...key, lastUsedAt: at(2026, 11, 30, 9, 12) }, now)).toMatch(/^Key made Dec 29 · last used today, 9:12\sAM$/);
		expect(keyLine({ ...key, createdAt: at(2025, 0, 2), lastUsedAt: at(2026, 11, 28) }, now)).toBe(
			'Key made Jan 2, 2025 · last used Dec 28',
		);
	});

	it("connects at the API's address, or the site's own when they are one", () => {
		expect(mcpUrl('https://api.example.com')).toBe('https://api.example.com/mcp');
		expect(mcpUrl('')).toBe(`${location.origin}/mcp`);
	});
});
