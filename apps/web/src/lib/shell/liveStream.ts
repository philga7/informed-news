import { apiUrl } from '$lib/api/apiUrl';
/**
 * Live push on Home (NEWS-384): the browser side of `GET /api/stream`.
 *
 * - Opens on `start()`, closes while the tab is hidden (PAUSED) and reconnects when it is shown.
 * - A dropped stream retries with backoff (RECONNECTING…). When the retries give up it is OFF;
 *   the 5-minute re-check carries on, and showing the tab again tries once more.
 * - Each `change` event names only the kinds that changed; the page re-reads `/api/dashboard`.
 * - The server ends a stream after a while with `bye`; that reconnects at once, with no state
 *   change, so the session is checked again on connect.
 */

export type LiveState = 'connecting' | 'live' | 'reconnecting' | 'off' | 'paused';

export const LIVE_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 16_000] as const;

type EventSourceLike = {
	onopen: ((event: Event) => void) | null;
	onerror: ((event: Event) => void) | null;
	addEventListener: (type: string, listener: (event: MessageEvent) => void) => void;
	close: () => void;
};

export type LiveStreamOptions = {
	url?: string;
	onState: (state: LiveState, since: number | null) => void;
	/** The kinds that changed. */
	onChange: (kinds: string[]) => void;
	/** A dropped stream came back: anything sent meanwhile was missed, so read once. */
	onResync?: () => void;
	/** For tests. */
	createSource?: (url: string) => EventSourceLike;
	backoffMs?: readonly number[];
};

export type LiveStream = {
	start: () => void;
	/** After OFF: try again now (the page calls it after a good read). */
	retry: () => void;
	stop: () => void;
	readonly state: LiveState;
};

function parseKinds(data: unknown): string[] | null {
	if (typeof data !== 'string') return null;
	try {
		const value: unknown = JSON.parse(data);
		if (typeof value !== 'object' || value === null) return null;
		const kinds = (value as { kinds?: unknown }).kinds;
		if (!Array.isArray(kinds) || !kinds.every((kind) => typeof kind === 'string')) return null;
		return kinds as string[];
	} catch {
		return null;
	}
}

export function createLiveStream(options: LiveStreamOptions): LiveStream {
	const url = options.url ?? apiUrl('/api/stream');
	const backoff = options.backoffMs ?? LIVE_BACKOFF_MS;
	const createSource =
		options.createSource ?? ((target: string) => new EventSource(target, { withCredentials: true }) as EventSourceLike);

	let state: LiveState = 'connecting';
	let since: number | null = null;
	let source: EventSourceLike | null = null;
	let retryTimer: ReturnType<typeof setTimeout> | null = null;
	let failures = 0;
	/** True once a connection has dropped, so the next open reads once. */
	let missed = false;
	let running = false;
	/** Until the first open, one failure retries quietly (the chip keeps its hidden place). */
	let everLive = false;

	function set(next: LiveState): void {
		if (next === state) return;
		state = next;
		since = next === 'live' ? Date.now() : null;
		options.onState(state, since);
	}

	function close(): void {
		if (retryTimer !== null) {
			clearTimeout(retryTimer);
			retryTimer = null;
		}
		if (source !== null) {
			source.onopen = null;
			source.onerror = null;
			source.close();
			source = null;
		}
	}

	function connect(): void {
		close();
		const next = createSource(url);
		source = next;
		next.onopen = () => {
			if (source !== next) return;
			failures = 0;
			everLive = true;
			set('live');
			if (missed) {
				missed = false;
				options.onResync?.();
			}
		};
		next.onerror = () => {
			if (source !== next) return;
			close();
			missed = true;
			if (failures >= backoff.length) {
				set('off');
				return;
			}
			const wait = backoff[failures] ?? backoff[backoff.length - 1] ?? 16_000;
			const quiet = !everLive && failures === 0;
			failures += 1;
			if (!quiet) set('reconnecting');
			retryTimer = setTimeout(() => {
				retryTimer = null;
				if (running && !hidden()) connect();
			}, wait);
		};
		next.addEventListener('change', (event) => {
			if (source !== next) return;
			const kinds = parseKinds(event.data);
			if (kinds !== null && kinds.length > 0) options.onChange(kinds);
		});
		next.addEventListener('bye', () => {
			if (source !== next) return;
			// The server ended the stream on purpose; reconnect now, staying live, and read once
			// on reopen for anything sent in the gap.
			missed = true;
			connect();
		});
	}

	function hidden(): boolean {
		return typeof document !== 'undefined' && document.visibilityState === 'hidden';
	}

	function onVisibility(): void {
		if (!running) return;
		if (hidden()) {
			close();
			// What arrives while hidden is read on return by the header's tab-visible re-check.
			missed = false;
			set('paused');
			return;
		}
		failures = 0;
		set('connecting');
		connect();
	}

	return {
		start() {
			if (running) return;
			running = true;
			document.addEventListener('visibilitychange', onVisibility);
			if (hidden()) set('paused');
			else connect();
		},
		retry() {
			if (!running || state !== 'off' || hidden()) return;
			failures = 0;
			set('connecting');
			connect();
		},
		stop() {
			running = false;
			document.removeEventListener('visibilitychange', onVisibility);
			close();
		},
		get state() {
			return state;
		},
	};
}
