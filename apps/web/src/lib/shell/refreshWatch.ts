import {
	parseBriefStatus,
	postRefresh,
	REFRESH_ERROR,
	REFRESH_LOGIN,
	REFRESH_POLL_MAX_MS,
	REFRESH_POLL_MS,
	settleRefresh,
	type BriefStatus,
} from '$lib/brief/briefClient';
import { fetchHeaderUpdates } from './headerClient';
import type { HeaderUpdates } from './headerTimes';
import { writesPending } from './pendingWrites';
import { apiUrl } from '$lib/api/apiUrl';

/**
 * The shell header's refresh watch (NEWS-345), shared by every shell page: the overview
 * read, the Refresh POST and its settle, the watch on a running refresh, and the failure
 * and login lines. "Refresh failed. Try again." clears only after a successful run that
 * the server reports ending after the newest run it knew at the failure (NEWS-291: server
 * times only, never the browser clock). A signed-out overview has no status, so the header
 * leaves out the dot, times and Refresh.
 */
/** How often the watch re-reads the overview and the times on a page left open (NEWS-366). */
export const REFRESH_RECHECK_MS = 5 * 60 * 1000;

/** How long the first status waits for the first times read, so they land together (NEWS-390). */
export const FIRST_TIMES_WAIT_MS = 1500;

export type RefreshWatchState = {
	status: BriefStatus | null;
	updates: HeaderUpdates | null;
	/** True from the click until the POST and its settle are done. */
	refreshing: boolean;
	/** `REFRESH_ERROR`, `REFRESH_LOGIN`, or null. */
	message: string | null;
};

export type RefreshWatchOptions = {
	onChange: (state: RefreshWatchState) => void;
	/** Every overview body read, for a page that uses more of it (Home's My topics). */
	onOverview?: (body: unknown) => void;
	/** After each `load()` has set the status, read or not. */
	onLoaded?: () => void;
	/** False when the page supplies the header times itself (Home reads them with the dashboard). */
	readUpdatesOnLoad?: boolean;
	/**
	 * The page's own re-read, run on each re-check instead of the watch's `load()` when the page
	 * supplies the times (`readUpdatesOnLoad === false`). Home re-loads the dashboard (which
	 * carries the times) and the header through it.
	 */
	onRecheck?: () => Promise<void> | void;
};

export type RefreshWatch = {
	readonly state: RefreshWatchState;
	/** Read the overview (and, first time, the times); watch a run that is going. */
	load: () => Promise<void>;
	refresh: () => Promise<void>;
	setUpdates: (updates: HeaderUpdates | null) => void;
	/**
	 * Re-read the overview and the header times every `REFRESH_RECHECK_MS` and when the tab
	 * becomes visible again. Reads only, never a POST; one re-check at a time. `stop()` ends it.
	 */
	start: () => void;
	/** Stop polling; nothing changes after this. */
	stop: () => void;
};

export function createRefreshWatch(options: RefreshWatchOptions): RefreshWatch {
	let state: RefreshWatchState = { status: null, updates: null, refreshing: false, message: null };
	let alive = true;
	let loadedUpdates = options.readUpdatesOnLoad === false;
	/**
	 * The newest run the server had reported when "Refresh failed" was decided.
	 * `undefined` means no failure is showing.
	 */
	let failedAfterRun: string | null | undefined = undefined;
	let watch: { timer: ReturnType<typeof setTimeout> | null; waited: number } | null = null;
	/** Overview reads started, and the newest one applied: an older read that lands later is dropped (NEWS-353). */
	let readsStarted = 0;
	let newestApplied = 0;

	function set(patch: Partial<RefreshWatchState>): void {
		if (!alive) return;
		state = { ...state, ...patch };
		options.onChange(state);
	}

	/** Any status read that reports a newer successful run clears the failure. */
	function setStatus(status: BriefStatus | null): void {
		const patch: Partial<RefreshWatchState> = { status };
		if (state.message === REFRESH_ERROR && failedAfterRun !== undefined && status !== null) {
			const { lastFetchOk, lastFetchAt } = status;
			if (
				lastFetchOk === true &&
				lastFetchAt !== null &&
				(failedAfterRun === null || Date.parse(lastFetchAt) > Date.parse(failedAfterRun))
			) {
				patch.message = null;
				failedAfterRun = undefined;
			}
		}
		set(patch);
	}

	/**
	 * Null when the overview cannot be read or the reader is signed out. `stale` when a
	 * newer read has already been applied: the caller changes nothing (NEWS-353).
	 */
	async function readStatus(): Promise<{ read: boolean; status: BriefStatus | null; stale?: true }> {
		const mine = ++readsStarted;
		try {
			const response = await fetch(apiUrl('/api/brief/overview'), { credentials: 'include', cache: 'no-store' });
			if (mine < newestApplied) return { read: false, status: null, stale: true };
			if (!response.ok) return { read: false, status: null };
			const body: unknown = await response.json();
			if (mine < newestApplied) return { read: false, status: null, stale: true };
			newestApplied = mine;
			if (alive) options.onOverview?.(body);
			const parsed = parseBriefStatus(body);
			return { read: parsed !== null, status: parsed?.signedIn ? parsed : null };
		} catch {
			return mine < newestApplied ? { read: false, status: null, stale: true } : { read: false, status: null };
		}
	}

	/** Bumped by every times write, so a slow first read never overwrites newer times. */
	let updatesWrites = 0;

	async function readUpdates(): Promise<void> {
		const updates = await fetchHeaderUpdates();
		if (updates !== null) {
			updatesWrites += 1;
			set({ updates });
		}
	}

	function clearWatch(): void {
		if (watch?.timer != null) clearTimeout(watch.timer);
		watch = null;
	}

	/**
	 * A run going with no click to settle: read the overview until it stops, then read the
	 * times again. Never POST. At the poll cap, leave the running line; do not invent a failure.
	 */
	function watchRunning(): void {
		if (!alive || state.refreshing) return;
		if (!state.status?.running) {
			clearWatch();
			return;
		}
		if (watch) return;
		const mine: { timer: ReturnType<typeof setTimeout> | null; waited: number } = { timer: null, waited: 0 };
		watch = mine;
		const schedule = (): void => {
			mine.timer = setTimeout(() => {
				mine.timer = null;
				void poll();
			}, REFRESH_POLL_MS);
		};
		const poll = async (): Promise<void> => {
			if (!alive || watch !== mine) return;
			mine.waited += REFRESH_POLL_MS;
			const { status } = await readStatus();
			if (!alive || watch !== mine) return;
			if (status && !status.running) {
				watch = null;
				setStatus(status);
				await readUpdates();
				return;
			}
			if (mine.waited >= REFRESH_POLL_MAX_MS) {
				watch = null;
				return;
			}
			schedule();
		};
		schedule();
	}

	async function load(): Promise<void> {
		const { read, status, stale } = await readStatus();
		if (!alive) return;
		if (stale) {
			// A newer read has already set the status and handed its overview to the page.
			// The page still learns this load has finished (Home reads My topics on it).
			options.onLoaded?.();
			return;
		}
		// An unreadable overview keeps the line we had; a signed-out one has no status.
		if (read || state.status === null) {
			if (status !== null && !loadedUpdates) {
				// NEWS-390: the first times read lands with the status, so the header's status row is
				// drawn once at its full width instead of growing when the times arrive.
				// A times read slower than FIRST_TIMES_WAIT_MS does not hold the status back: the row is
				// drawn without the times, and they fill in when the read lands.
				loadedUpdates = true;
				const applied = newestApplied;
				const reading = fetchHeaderUpdates();
				let waited: ReturnType<typeof setTimeout> | null = null;
				const late = Symbol('late');
				const first = await Promise.race([
					reading,
					new Promise<typeof late>((resolve) => {
						waited = setTimeout(() => resolve(late), FIRST_TIMES_WAIT_MS);
					}),
				]);
				if (waited !== null) clearTimeout(waited);
				if (!alive) return;
				if (first === late) {
					const writesBefore = updatesWrites;
					void reading.then((updates) => {
						// Newer times (a refresh, a re-check, the page's own) win over this slow first read.
						if (updates !== null && updatesWrites === writesBefore) set({ updates });
					});
				}
				const updates = first === late ? null : first;
				if (newestApplied !== applied) {
					// A newer overview read landed meanwhile and set the status.
					if (updates !== null) set({ updates });
					options.onLoaded?.();
					return;
				}
				if (updates !== null) state = { ...state, updates };
			}
			setStatus(status);
		}
		options.onLoaded?.();
		watchRunning();
	}

	async function refresh(): Promise<void> {
		if (!alive || state.refreshing) return;
		const status = state.status;
		if (status === null || !status.keysOn || status.running) return;
		failedAfterRun = undefined;
		set({ refreshing: true, message: null });
		clearWatch();
		const clickedAt = Date.now();
		try {
			const result = await postRefresh();
			if (!alive) return;
			if (!result.ok && result.unauthenticated) {
				// Same wording as the Brief: an expired session is not fixed by retrying.
				set({ message: REFRESH_LOGIN });
			} else if (!result.ok) {
				// A dropped POST can still be running on the server. Ask before calling it done.
				const outcome = await settleRefresh(clickedAt);
				if (!alive) return;
				if (outcome === 'failed') {
					failedAfterRun = state.status?.lastFetchAt ?? null;
					set({ message: REFRESH_ERROR });
				}
			}
			const next = await readStatus();
			if (!alive) return;
			// A failed read keeps the line we had.
			if (next.status !== null) {
				// The status read right after a failure is the newest run known at that failure.
				if (state.message === REFRESH_ERROR) failedAfterRun = next.status.lastFetchAt;
				setStatus(next.status);
				await readUpdates();
			}
		} catch {
			// An unexpected throw leaves the line as it was.
		} finally {
			set({ refreshing: false });
			watchRunning();
		}
	}

	let rechecking = false;
	let recheckTimer: ReturnType<typeof setInterval> | null = null;
	let onVisible: (() => void) | null = null;

	/**
	 * A page that supplies the times (Home) re-reads them through its own hook (`onRecheck`);
	 * without a hook the overview is read. Otherwise the times are read again too.
	 */
	async function recheck(): Promise<void> {
		// A Follow/Hide write is in flight: skip, never queue. The next tick or tab return runs it (NEWS-374).
		if (!alive || state.refreshing || rechecking || writesPending()) return;
		rechecking = true;
		try {
			if (options.readUpdatesOnLoad === false && options.onRecheck) {
				await options.onRecheck();
				return;
			}
			const firstTimes = !loadedUpdates;
			await load();
			if (alive && options.readUpdatesOnLoad !== false && !firstTimes && state.status !== null) await readUpdates();
		} finally {
			rechecking = false;
		}
	}

	function stopRecheck(): void {
		if (recheckTimer !== null) clearInterval(recheckTimer);
		recheckTimer = null;
		if (onVisible !== null) document.removeEventListener('visibilitychange', onVisible);
		onVisible = null;
	}

	return {
		get state() {
			return state;
		},
		load,
		refresh,
		setUpdates(updates) {
			updatesWrites += 1;
			set({ updates });
		},
		start() {
			if (!alive || recheckTimer !== null) return;
			recheckTimer = setInterval(() => void recheck(), REFRESH_RECHECK_MS);
			onVisible = () => {
				if (document.visibilityState === 'visible') void recheck();
			};
			document.addEventListener('visibilitychange', onVisible);
		},
		stop() {
			alive = false;
			clearWatch();
			stopRecheck();
		},
	};
}
