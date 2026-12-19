/**
 * NEWS-462: how the shell tells "the news service can't be reached" from "went wrong on our
 * side", and when it tries again (Unreachable and PhoneUnreachable drawings).
 *
 * - A fetch that throws, or a 502, 503 or 504: unreachable.
 * - Any other failed status (other 5xx, or a 4xx the page doesn't handle itself), or a body that won't
 *   parse: "Something went wrong on our side".
 * - 401 (signed out) and 404 (missing) are the pages' own states, as before.
 * - A device that reports `navigator.onLine === false`: "You're offline", for any failure.
 */

export type StatusClass = 'ok' | 'signed-out' | 'missing' | 'unreachable' | 'server' | 'other';
export type FailureKind = 'unreachable' | 'offline' | 'server';

export function statusClass(status: number): StatusClass {
	if (status >= 200 && status < 300) return 'ok';
	if (status === 401) return 'signed-out';
	if (status === 404) return 'missing';
	if (status === 502 || status === 503 || status === 504) return 'unreachable';
	if (status >= 500) return 'server';
	return 'other';
}

/** `unparsable` marks a 2xx whose body failed the page's check; it classifies like any non-502/503/504 answer. */
export type FailureInput = { thrown: true } | { status: number; unparsable?: boolean };

export function classifyFailure(input: FailureInput, online: boolean): FailureKind {
	if (!online) return 'offline';
	if ('thrown' in input) return 'unreachable';
	return statusClass(input.status) === 'unreachable' ? 'unreachable' : 'server';
}

export function isOnline(): boolean {
	return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** The wait before the next automatic try, given how many tries have failed so far (1 or more). */
export function retryDelayMs(tries: number): number {
	if (tries <= 1) return 30_000;
	if (tries === 2) return 60_000;
	return 120_000;
}

export function clockCountdown(ms: number): string {
	const seconds = Math.max(0, Math.ceil(ms / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function triedLabel(tries: number): string {
	return tries === 1 ? 'tried 1 time' : `tried ${tries} times`;
}

/**
 * Calls `fire` once the wait for the current try count is up, only while the tab is visible
 * (a hidden tab holds its place and fires when it is shown again). The wait starts over when
 * `tries()` changes. Returns a stop function.
 */
export function autoRetry(
	tries: () => number,
	fire: () => void,
	options: { onTick?: (remainingMs: number) => void } = {},
): () => void {
	let seen = tries();
	let deadline = Date.now() + retryDelayMs(seen);
	const tick = (): void => {
		const current = tries();
		if (current !== seen) {
			seen = current;
			deadline = Date.now() + retryDelayMs(seen);
		}
		const remaining = deadline - Date.now();
		options.onTick?.(remaining);
		if (typeof document !== 'undefined' && document.hidden) return;
		if (remaining > 0) return;
		// Wait for the new try count before counting down again.
		deadline = Date.now() + retryDelayMs(seen);
		fire();
	};
	const timer = setInterval(tick, 1000);
	return () => clearInterval(timer);
}
