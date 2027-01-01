import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RefreshHeader from './RefreshHeader.svelte';

const OVERVIEW = {
	ok: true,
	signedIn: true,
	version: '9.9.9',
};
const UPDATES = { storiesAt: '2026-12-14T10:00:00.000Z', cfpAt: null, alertsAt: null };

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

async function settle() {
	for (let i = 0; i < 6; i += 1) {
		await new Promise((resolve) => setTimeout(resolve, 0));
		await tick();
	}
}

function stubOverview(admin = true) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL) => {
			const body = String(input) === '/api/me' ? { ok: true, user: { id: 'u1' }, admin } : OVERVIEW;
			return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		}),
	);
}

describe('RefreshHeader Search (NEWS-403)', () => {
	it('waits while the page read is loading, signed in', async () => {
		stubOverview();
		const { container } = render(RefreshHeader, { props: { active: false, pending: true, updates: UPDATES } });
		await settle();
		expect(container.querySelector('.search-btn')).toBeNull();
		expect(container.querySelector('[data-header-admin]')).toBeNull();
	});

	it('lands with the times and the Admin link once the page is ready', async () => {
		stubOverview();
		const { container } = render(RefreshHeader, { props: { active: true, pending: false, updates: UPDATES } });
		await settle();
		expect(container.querySelector('.search-btn')).not.toBeNull();
		expect(container.querySelector('[data-header-admin]')).not.toBeNull();
		expect(container.querySelector('#shell-header-times')).not.toBeNull();
		// NEWS-572: the site fetches no news itself, so there is nothing to refresh by hand.
		expect([...container.querySelectorAll('button')].some((b) => /refresh/i.test(b.textContent ?? ''))).toBe(false);
	});

	it('leaves the Admin link out for a signed-in reader who is not the admin (NEWS-463)', async () => {
		stubOverview(false);
		const { container } = render(RefreshHeader, { props: { active: true, pending: false, updates: UPDATES } });
		await settle();
		expect(container.querySelector('.search-btn')).not.toBeNull();
		expect(container.querySelector('[data-header-admin]')).toBeNull();
	});

	it('takes the admin answer from the page when it passes one, without reading /api/me (NEWS-463)', async () => {
		stubOverview(true);
		const { container } = render(RefreshHeader, { props: { active: true, pending: false, updates: UPDATES, admin: false } });
		await settle();
		expect(container.querySelector('[data-header-admin]')).toBeNull();
		const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
		expect(urls).not.toContain('/api/me');
	});

	it('still shows when the page read failed', async () => {
		stubOverview();
		const { container } = render(RefreshHeader, { props: { active: false, pending: false, updates: UPDATES } });
		await settle();
		expect(container.querySelector('.search-btn')).not.toBeNull();
	});
});
