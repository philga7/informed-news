import { afterEach, describe, expect, it, vi } from 'vitest';
import { REFRESH_ERROR, REFRESH_LOGIN, REFRESH_POLL_MS } from '$lib/brief/briefClient';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { createRefreshWatch, type RefreshWatchState } from './refreshWatch';

type Last = { ok: boolean; completedAt: string } | null;

function overview(partial: { running?: boolean; last?: Last; signedIn?: boolean; keysOn?: boolean }) {
	return {
		ok: true,
		version: '9.9.9',
		signedIn: partial.signedIn ?? true,
		keysOn: partial.keysOn ?? true,
		refresh: {
			running: partial.running ?? false,
			runningSince: partial.running ? '2026-12-06T20:00:00.000Z' : null,
			last: partial.last ?? null,
		},
	};
}

const UPDATES = { storiesAt: '2026-12-06T21:00:00.000Z', cfpAt: null, alertsAt: null };

function track() {
	const seen: RefreshWatchState[] = [];
	const watch = createRefreshWatch({ onChange: (state) => seen.push(state) });
	return { watch, last: () => seen[seen.length - 1] ?? watch.state };
}

let restore: (() => void) | null = null;
afterEach(() => {
	restore?.();
	restore = null;
	vi.useRealTimers();
});

describe('createRefreshWatch (NEWS-345)', () => {
	it('watches a running refresh until it ends, then enables Refresh and reads the times again', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let running = true;
		let updatesReads = 0;
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview({ running }));
			if (url === '/api/dashboard/updates') {
				updatesReads += 1;
				return jsonResponse(200, { ok: true, updates: UPDATES });
			}
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const { watch, last } = track();
		await watch.load();
		expect(last().status?.running).toBe(true);
		expect(updatesReads).toBe(1);
		running = false;
		await vi.advanceTimersByTimeAsync(REFRESH_POLL_MS);
		await vi.waitFor(() => expect(last().status?.running).toBe(false));
		await vi.waitFor(() => expect(updatesReads).toBe(2));
		expect(last().updates).toEqual(UPDATES);
		watch.stop();
	});

	it('shows Refresh failed, keeps it while no newer run is known, and clears it after a newer successful run', async () => {
		const known: Last = { ok: true, completedAt: '2026-12-06T22:00:00.000Z' };
		let last: Last = known;
		const mock = installBriefFetchMock(({ url, method }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview({ last }));
			if (url === '/api/fetch' && method === 'POST') return jsonResponse(502, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const { watch, last: state } = track();
		await watch.load();
		await watch.refresh();
		expect(state().message).toBe(REFRESH_ERROR);
		await watch.load();
		expect(state().message).toBe(REFRESH_ERROR);
		last = { ok: true, completedAt: '2026-12-06T22:05:00.000Z' };
		await watch.load();
		expect(state().message).toBeNull();
		watch.stop();
	});

	it('shows the login line, not Refresh failed, when the refresh POST is refused signed out', async () => {
		const mock = installBriefFetchMock(({ url, method }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview({}));
			if (url === '/api/fetch' && method === 'POST') return jsonResponse(401, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const { watch, last } = track();
		await watch.load();
		await watch.refresh();
		expect(last().message).toBe(REFRESH_LOGIN);
		expect(last().refreshing).toBe(false);
		watch.stop();
	});

	it('has no status for a signed-out overview, so the header leaves out Refresh', async () => {
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview({ signedIn: false }));
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const { watch, last } = track();
		await watch.load();
		expect(last().status).toBeNull();
		expect(mock.calls.some((call) => call.url === '/api/fetch')).toBe(false);
		watch.stop();
	});

	it('keeps page-supplied times and does not read them on load', async () => {
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview({}));
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const watch = createRefreshWatch({ onChange: () => {}, readUpdatesOnLoad: false });
		watch.setUpdates(UPDATES);
		await watch.load();
		expect(watch.state.updates).toEqual(UPDATES);
		expect(mock.calls.some((call) => call.url === '/api/dashboard/updates')).toBe(false);
		watch.stop();
	});

	it('hands the overview body to the page', async () => {
		const body = overview({});
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, body);
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const bodies: unknown[] = [];
		const watch = createRefreshWatch({ onChange: () => {}, onOverview: (value) => bodies.push(value) });
		await watch.load();
		expect(bodies).toEqual([body]);
		watch.stop();
	});
});
