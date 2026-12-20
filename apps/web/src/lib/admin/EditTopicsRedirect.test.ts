import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import EditTopicsRedirect from './EditTopicsRedirect.svelte';

const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));

afterEach(() => {
	cleanup();
	goto.mockReset();
	vi.unstubAllGlobals();
});

describe('the old Edit topics address (NEWS-465)', () => {
	it('sends the operator to Categories & topics, replacing the old address in history', async () => {
		installBriefFetchMock(({ url }) => (url === '/api/me' ? jsonResponse(200, { ok: true, user: { id: 'u' }, admin: true }) : jsonResponse(404, {})));
		render(EditTopicsRedirect);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/shell/admin/categories', { replaceState: true }));
		expect(document.querySelector('[data-admin-denied]')).toBeNull();
	});

	it('answers anyone else with the not-found words, and goes nowhere', async () => {
		installBriefFetchMock(({ url }) => (url === '/api/me' ? jsonResponse(200, { ok: true, user: { id: 'u' }, admin: false }) : jsonResponse(404, {})));
		render(EditTopicsRedirect);
		await screen.findByText('Not Found');
		expect(screen.getByRole('heading', { level: 1, name: '404' })).toBeInTheDocument();
		expect(goto).not.toHaveBeenCalled();
	});

	it('answers a signed-out viewer with the not-found words too', async () => {
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		render(EditTopicsRedirect);
		await screen.findByText('Not Found');
		expect(goto).not.toHaveBeenCalled();
	});

	it('draws nothing while the answer is out', () => {
		installBriefFetchMock(() => new Promise<Response>(() => {}) as unknown as Response);
		render(EditTopicsRedirect);
		expect(document.body.textContent?.trim()).toBe('');
	});
});
