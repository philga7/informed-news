import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RefreshHeader from './RefreshHeader.svelte';

const OVERVIEW = {
	ok: true,
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, nextAt: null, last: { ok: true, completedAt: '2026-12-14T10:00:00.000Z' } },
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

function stubOverview() {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(JSON.stringify(OVERVIEW), { status: 200, headers: { 'content-type': 'application/json' } })),
	);
}

describe('RefreshHeader Search (NEWS-403)', () => {
	it('waits while the page read is loading, signed in', async () => {
		stubOverview();
		const { container } = render(RefreshHeader, { props: { active: false, pending: true, updates: UPDATES } });
		await settle();
		expect(container.querySelector('.search-btn')).toBeNull();
		expect(container.querySelector('.fetch button')).toBeNull();
	});

	it('lands with Refresh once the page is ready', async () => {
		stubOverview();
		const { container } = render(RefreshHeader, { props: { active: true, pending: false, updates: UPDATES } });
		await settle();
		expect(container.querySelector('.search-btn')).not.toBeNull();
		expect(container.querySelector('.fetch button')).not.toBeNull();
	});

	it('still shows when the page read failed', async () => {
		stubOverview();
		const { container } = render(RefreshHeader, { props: { active: false, pending: false, updates: UPDATES } });
		await settle();
		expect(container.querySelector('.search-btn')).not.toBeNull();
	});
});
