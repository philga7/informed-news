import { cleanup, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REFRESH_POLL_MS } from '$lib/brief/briefClient';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import ShellFrame from './ShellFrame.svelte';

const children = createRawSnippet(() => ({ render: () => '<p>Page body</p>' }));

function overview(running: boolean) {
	return {
		ok: true,
		fixture: true,
		version: '9.9.9',
		signedIn: true,
		keysOn: true,
		refresh: { running, runningSince: running ? '2026-12-04T15:00:00.000Z' : null, last: { ok: true, completedAt: '2026-12-04T15:05:00.000Z' } },
	};
}

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('ShellFrame header (NEWS-340)', () => {
	it('watches a running refresh until it ends, then enables Refresh again', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let running = true;
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview(running));
			if (url === '/api/dashboard/updates') {
				return jsonResponse(200, { ok: true, updates: { storiesAt: null, cfpAt: null, alertsAt: null } });
			}
			return jsonResponse(404, { ok: false });
		});
		try {
			render(ShellFrame, { props: { children } });
			expect(await screen.findByRole('button', { name: 'Refreshing…' })).toBeDisabled();
			running = false;
			await vi.advanceTimersByTimeAsync(REFRESH_POLL_MS);
			expect(await screen.findByRole('button', { name: 'Refresh' })).toBeEnabled();
		} finally {
			mock.restore();
		}
	});
});
