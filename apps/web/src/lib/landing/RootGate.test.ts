import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import RootGate from './RootGate.svelte';
import { INVITE_ADDRESS } from './addresses';
import { gate, resetGateForTests } from './gate.svelte';
import { SIGNED_IN_HINT_KEY } from './signedInHint';

/** NEWS-457: signed-out `/` is the landing page, signed-in `/` is Home, and nothing shows before the check ends. */

vi.mock('$lib/dashboard/DashboardHome.svelte', () => import('./HomeStub.svelte'));

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;
function install(handler: Parameters<typeof installBriefFetchMock>[0]): Mock {
	active = installBriefFetchMock(handler);
	return active;
}

/** The shared test setup stubs localStorage with no-ops, so these tests bring a working one. */
function fakeStorage(): Storage {
	const map = new Map<string, string>();
	return {
		getItem: (key: string) => map.get(key) ?? null,
		setItem: (key: string, value: string) => void map.set(key, value),
		removeItem: (key: string) => void map.delete(key),
		clear: () => map.clear(),
		key: () => null,
		length: 0,
	} as Storage;
}

beforeEach(() => {
	vi.stubGlobal('localStorage', fakeStorage());
	resetGateForTests();
});

afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
	vi.unstubAllGlobals();
});

describe('the root gate (/)', () => {
	it('renders nothing until the session check finishes', async () => {
		let answer: (response: Response) => void = () => {};
		install(
			() =>
				new Promise<Response>((resolve) => {
					answer = resolve;
				}),
		);
		const { container } = render(RootGate);
		expect(container.textContent?.trim()).toBe('');
		expect(gate.settled).toBe(false);
		answer(jsonResponse(401, { ok: false }));
		expect(await screen.findByRole('heading', { level: 1 })).toBeVisible();
		expect(gate.settled).toBe(true);
	});

	it('signed out shows the landing page and reads nothing but /api/me and the featured story (NEWS-487)', async () => {
		const mock = install(() => jsonResponse(401, { ok: false }));
		render(RootGate);
		expect(
			await screen.findByRole('heading', {
				level: 1,
				name: 'Follow a few situations. See what changed since you last looked.',
			}),
		).toBeVisible();
		expect(screen.queryByTestId('home-stub')).not.toBeInTheDocument();
		await waitFor(() => expect(mock.calls.map((call) => call.url)).toEqual(['/api/me', '/api/public/featured']));
	});

	it('signed in shows Home, not the landing page', async () => {
		install(() => jsonResponse(200, { ok: true, user: { email: 'a@b.co' }, admin: false }));
		render(RootGate);
		expect(await screen.findByTestId('home-stub')).toBeVisible();
		expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
		expect(window.localStorage.getItem(SIGNED_IN_HINT_KEY)).toBe('true');
	});

	it('a 401 clears the signed-in hint', async () => {
		window.localStorage.setItem(SIGNED_IN_HINT_KEY, 'true');
		install(() => jsonResponse(401, { ok: false }));
		render(RootGate);
		await screen.findByRole('heading', { level: 1 });
		expect(window.localStorage.getItem(SIGNED_IN_HINT_KEY)).toBeNull();
	});

	it('with the API down, a first-time visitor still gets the landing page', async () => {
		install(() => {
			throw new TypeError('Failed to fetch');
		});
		render(RootGate);
		expect(await screen.findByRole('heading', { level: 1 })).toBeVisible();
		expect(screen.getAllByRole('link', { name: 'Sign in' }).length).toBeGreaterThan(0);
		expect(screen.getByText(INVITE_ADDRESS)).toBeVisible();
	});

	it('a 503 for a reader who was signed in goes to Home, which draws its own unreachable state', async () => {
		window.localStorage.setItem(SIGNED_IN_HINT_KEY, 'true');
		install(() => jsonResponse(503, { ok: false }));
		render(RootGate);
		expect(await screen.findByTestId('home-stub')).toBeVisible();
	});

	it('a 503 with no hint shows the landing page', async () => {
		install(() => jsonResponse(503, { ok: false }));
		render(RootGate);
		await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeVisible());
		expect(screen.queryByTestId('home-stub')).not.toBeInTheDocument();
	});
});
