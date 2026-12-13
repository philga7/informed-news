import { afterEach, describe, expect, it, vi } from 'vitest';
import { REFRESH_ERROR, REFRESH_LOGIN, REFRESH_POLL_MAX_MS, REFRESH_POLL_MS } from '$lib/brief/briefClient';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { beginWrite, endWrite } from './pendingWrites';
import { createRefreshWatch, FIRST_TIMES_WAIT_MS, REFRESH_RECHECK_MS, type RefreshWatchState } from './refreshWatch';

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

	it('sets the status and the first times together, so the header row is drawn once at its width (NEWS-390)', async () => {
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview({}));
			if (url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: UPDATES });
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const seen: RefreshWatchState[] = [];
		const watch = createRefreshWatch({ onChange: (state) => seen.push(state) });
		await watch.load();
		expect(seen.some((state) => state.status !== null && state.updates === null)).toBe(false);
		expect(watch.state.status).not.toBeNull();
		expect(watch.state.updates).toEqual(UPDATES);
		watch.stop();
	});

	it('still sets the status when the first times read fails (NEWS-390)', async () => {
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview({}));
			return jsonResponse(500, { ok: false });
		});
		restore = mock.restore;
		const watch = createRefreshWatch({ onChange: () => {} });
		await watch.load();
		expect(watch.state.status).not.toBeNull();
		expect(watch.state.updates).toBeNull();
		watch.stop();
	});

	it('does not hold the status back for a slow first times read, and fills the times in when it lands (NEWS-390)', async () => {
		vi.useFakeTimers();
		let release: (() => void) | null = null;
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview({}));
			if (url === '/api/dashboard/updates')
				return new Promise<Response>((resolve) => {
					release = () => resolve(jsonResponse(200, { ok: true, updates: UPDATES }));
				});
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const watch = createRefreshWatch({ onChange: () => {} });
		const loading = watch.load();
		await vi.advanceTimersByTimeAsync(FIRST_TIMES_WAIT_MS);
		await loading;
		expect(watch.state.status).not.toBeNull();
		expect(watch.state.updates).toBeNull();
		(release as unknown as () => void)();
		await vi.advanceTimersByTimeAsync(0);
		expect(watch.state.updates).toEqual(UPDATES);
		watch.stop();
	});

	it('never lets a slow first times read overwrite newer times (NEWS-390)', async () => {
		vi.useFakeTimers();
		let release: (() => void) | null = null;
		const NEWER = { ...UPDATES, storiesAt: '2026-12-06T22:00:00.000Z' };
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview({}));
			if (url === '/api/dashboard/updates')
				return new Promise<Response>((resolve) => {
					release = () => resolve(jsonResponse(200, { ok: true, updates: UPDATES }));
				});
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const watch = createRefreshWatch({ onChange: () => {} });
		const loading = watch.load();
		await vi.advanceTimersByTimeAsync(FIRST_TIMES_WAIT_MS);
		await loading;
		watch.setUpdates(NEWER);
		(release as unknown as () => void)();
		await vi.advanceTimersByTimeAsync(0);
		expect(watch.state.updates).toEqual(NEWER);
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

describe('createRefreshWatch hardening (NEWS-353)', () => {
	it('ignores an older overview read that arrives after a newer one', async () => {
		let releaseFirst: (response: Response) => void = () => {};
		let reads = 0;
		const older = overview({ running: true, last: { ok: false, completedAt: '2026-12-06T20:00:00.000Z' } });
		const newer = overview({ running: false, last: { ok: true, completedAt: '2026-12-06T22:00:00.000Z' } });
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') {
				reads += 1;
				if (reads === 1) return new Promise<Response>((resolve) => (releaseFirst = resolve));
				return jsonResponse(200, newer);
			}
			if (url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: UPDATES });
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const bodies: unknown[] = [];
		const seen: RefreshWatchState[] = [];
		const watch = createRefreshWatch({ onChange: (state) => seen.push(state), onOverview: (body) => bodies.push(body) });
		const first = watch.load();
		await vi.waitFor(() => expect(reads).toBe(1));
		await watch.load();
		expect(watch.state.status?.running).toBe(false);
		const changes = seen.length;
		releaseFirst(jsonResponse(200, older));
		await first;
		expect(watch.state.status?.running).toBe(false);
		expect(watch.state.status?.lastFetchOk).toBe(true);
		expect(watch.state.message).toBeNull();
		expect(seen.length).toBe(changes);
		expect(bodies).toEqual([newer]);
		watch.stop();
	});

	it('stop() clears the poll timer, so nothing more is read or reported', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let reads = 0;
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') {
				reads += 1;
				return jsonResponse(200, overview({ running: true }));
			}
			if (url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: UPDATES });
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const seen: RefreshWatchState[] = [];
		const watch = createRefreshWatch({ onChange: (state) => seen.push(state) });
		await watch.load();
		expect(reads).toBe(1);
		const changes = seen.length;
		watch.stop();
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(REFRESH_POLL_MS * 5);
		expect(reads).toBe(1);
		expect(seen.length).toBe(changes);
	});

	it('stops polling at the poll limit and leaves the running line, with no failure', async () => {
		vi.useFakeTimers();
		let reads = 0;
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') {
				reads += 1;
				return jsonResponse(200, overview({ running: true }));
			}
			if (url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: UPDATES });
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const { watch, last } = track();
		await watch.load();
		await vi.advanceTimersByTimeAsync(REFRESH_POLL_MAX_MS);
		const atLimit = reads;
		expect(atLimit).toBe(1 + REFRESH_POLL_MAX_MS / REFRESH_POLL_MS);
		await vi.advanceTimersByTimeAsync(REFRESH_POLL_MS * 10);
		expect(reads).toBe(atLimit);
		expect(vi.getTimerCount()).toBe(0);
		expect(last().status?.running).toBe(true);
		expect(last().message).toBeNull();
		watch.stop();
	});

	it('still reports a dropped load as finished, so the page does not wait on it', async () => {
		let releaseFirst: (response: Response) => void = () => {};
		let reads = 0;
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') {
				reads += 1;
				if (reads === 1) return new Promise<Response>((resolve) => (releaseFirst = resolve));
				return jsonResponse(200, overview({}));
			}
			if (url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: UPDATES });
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		let loaded = 0;
		const watch = createRefreshWatch({ onChange: () => {}, onLoaded: () => (loaded += 1) });
		const first = watch.load();
		await vi.waitFor(() => expect(reads).toBe(1));
		await watch.load();
		expect(loaded).toBe(1);
		releaseFirst(jsonResponse(200, overview({ running: true })));
		await first;
		expect(loaded).toBe(2);
		expect(watch.state.status?.running).toBe(false);
		watch.stop();
	});
});

describe('refresh watch re-check (NEWS-366)', () => {
	function counted(opts: { readUpdatesOnLoad?: boolean; onRecheck?: () => Promise<void> } = {}) {
		const reads = { overview: 0, updates: 0, posts: 0 };
		let hold: Promise<void> | null = null;
		const mock = installBriefFetchMock(async ({ url, method }) => {
			if (method === 'POST') reads.posts += 1;
			if (url === '/api/brief/overview') {
				reads.overview += 1;
				if (hold) await hold;
				return jsonResponse(200, overview({}));
			}
			if (url === '/api/dashboard/updates') {
				reads.updates += 1;
				return jsonResponse(200, { ok: true, updates: UPDATES });
			}
			return jsonResponse(404, { ok: false });
		});
		restore = mock.restore;
		const seen: RefreshWatchState[] = [];
		const watch = createRefreshWatch({ onChange: (state) => seen.push(state), ...opts });
		return { watch, reads, seen, holdReads: (p: Promise<void>) => (hold = p) };
	}
	const visible = (state: 'visible' | 'hidden') => {
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
		document.dispatchEvent(new Event('visibilitychange'));
	};

	it('reads the overview and the times every 5 minutes, and never POSTs', async () => {
		vi.useFakeTimers();
		const { watch, reads } = counted();
		await watch.load();
		watch.start();
		expect(reads).toEqual({ overview: 1, updates: 1, posts: 0 });
		await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS - 1);
		expect(reads.overview).toBe(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(reads).toEqual({ overview: 2, updates: 2, posts: 0 });
		await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
		expect(reads).toEqual({ overview: 3, updates: 3, posts: 0 });
		watch.stop();
	});

	it('skips the interval and tab-visible re-checks while a Follow/Hide write is pending (NEWS-374)', async () => {
		vi.useFakeTimers();
		const { watch, reads } = counted();
		await watch.load();
		watch.start();
		beginWrite();
		try {
			await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS * 2);
			visible('visible');
			await vi.advanceTimersByTimeAsync(0);
			expect(reads).toEqual({ overview: 1, updates: 1, posts: 0 });
		} finally {
			endWrite();
		}
		// Nothing is queued: the next tick reads each endpoint once, not twice.
		await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
		expect(reads).toEqual({ overview: 2, updates: 2, posts: 0 });
		visible('visible');
		await vi.advanceTimersByTimeAsync(0);
		expect(reads).toEqual({ overview: 3, updates: 3, posts: 0 });
		watch.stop();
	});

	it('re-checks when the tab becomes visible, not when it hides', async () => {
		vi.useFakeTimers();
		const { watch, reads } = counted();
		await watch.load();
		watch.start();
		visible('hidden');
		await vi.advanceTimersByTimeAsync(0);
		expect(reads.overview).toBe(1);
		visible('visible');
		await vi.advanceTimersByTimeAsync(0);
		expect(reads).toEqual({ overview: 2, updates: 2, posts: 0 });
		watch.stop();
	});

	it('runs one re-check at a time', async () => {
		vi.useFakeTimers();
		const { watch, reads, holdReads } = counted();
		await watch.load();
		watch.start();
		let release = () => {};
		holdReads(new Promise<void>((resolve) => (release = resolve)));
		visible('visible');
		visible('visible');
		await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
		expect(reads.overview).toBe(2);
		release();
		await vi.advanceTimersByTimeAsync(0);
		visible('visible');
		await vi.advanceTimersByTimeAsync(0);
		expect(reads.overview).toBe(3);
		watch.stop();
	});

	it('hands the re-check to the page hook when the page supplies the times', async () => {
		vi.useFakeTimers();
		let hooks = 0;
		const { watch, reads } = counted({ readUpdatesOnLoad: false, onRecheck: async () => void (hooks += 1) });
		await watch.load();
		watch.start();
		await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
		expect(hooks).toBe(1);
		visible('visible');
		await vi.advanceTimersByTimeAsync(0);
		expect(hooks).toBe(2);
		// The watch itself reads nothing more: the page's hook owns the re-read.
		expect(reads).toEqual({ overview: 1, updates: 0, posts: 0 });
		watch.stop();
	});

	it('still reads the overview on a re-check when a page supplies times but no hook', async () => {
		vi.useFakeTimers();
		const { watch, reads } = counted({ readUpdatesOnLoad: false });
		await watch.load();
		watch.start();
		await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS);
		expect(reads).toEqual({ overview: 2, updates: 0, posts: 0 });
		watch.stop();
	});

	it('stops on stop(): no timer, no listener', async () => {
		vi.useFakeTimers();
		const { watch, reads } = counted();
		await watch.load();
		watch.start();
		watch.stop();
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(REFRESH_RECHECK_MS * 2);
		visible('visible');
		await vi.advanceTimersByTimeAsync(0);
		expect(reads.overview).toBe(1);
	});
});
