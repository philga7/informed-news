/**
 * Decisions for clearing a story's new entries. No DOM and no fetch.
 * The page sends one `{ openedAt }` on load, then `{ readUpTo }` only after
 * the reader has passed the whole new block.
 */

export const WRITE_GAP_MS = 1000;
export const FIT_OPEN_MS = 5000;
/** A touch must travel this far (by client coordinates) from pointerdown to count as a swipe. */
export const SWIPE_MIN_PX = 16;

/**
 * True when a touch point is at least `SWIPE_MIN_PX` from where it went down.
 * An unknown origin or point counts as a swipe, so a missing coordinate never blocks one.
 */
export function swipeTravelled(
	origin: { x: number; y: number } | null,
	x: number,
	y: number,
): boolean {
	if (origin === null || !Number.isFinite(x) || !Number.isFinite(y)) return true;
	return Math.hypot(x - origin.x, y - origin.y) >= SWIPE_MIN_PX;
}

export type TimelineClearEntry = {
	id: string;
	occurredAt: string;
};

export type OpenedAtWrite = { openedAt: string };
export type ReadUpToWrite = { readUpTo: string };
export type MarkerWrite = OpenedAtWrite | ReadUpToWrite;

export type ScrollClearInput = {
	hasAccount: boolean;
	entryQuery: boolean;
	entries: readonly TimelineClearEntry[];
	readUpTo: string | null;
	bottomBefore: number;
	bottomAfter: number;
	viewportTop: number;
	scrollRoom: number;
	userScroll: boolean;
	/** The gesture is a pointer drag with a button held, such as selecting text. */
	pointerDrag?: boolean;
	/** `scrollHeight - clientHeight`. Only a drag on a page that cannot scroll reads it. */
	scrollSpan?: number;
};

export type FitTimerInput = {
	hasAccount: boolean;
	entries: readonly TimelineClearEntry[];
	readUpTo: string | null;
	/** `scrollHeight - clientHeight`: how far the page can scroll at all. */
	scrollSpan: number;
};

function occurredMs(iso: string): number {
	const ms = Date.parse(iso);
	return Number.isFinite(ms) ? ms : Number.NaN;
}

/** Entries strictly newer than `readUpTo`. A null marker puts every entry in the block. */
export function newEntries(
	entries: readonly TimelineClearEntry[],
	readUpTo: string | null,
): TimelineClearEntry[] {
	if (readUpTo === null) return [...entries];
	const mark = occurredMs(readUpTo);
	if (!Number.isFinite(mark)) return [];
	return entries.filter((item) => {
		const at = occurredMs(item.occurredAt);
		return Number.isFinite(at) && at > mark;
	});
}

/** The oldest entry in the new block, or null when nothing is new. */
export function oldestNewEntry(
	entries: readonly TimelineClearEntry[],
	readUpTo: string | null,
): TimelineClearEntry | null {
	let oldest: TimelineClearEntry | null = null;
	let oldestMs = Number.POSITIVE_INFINITY;
	for (const item of newEntries(entries, readUpTo)) {
		const at = occurredMs(item.occurredAt);
		const ms = Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
		if (oldest === null || ms <= oldestMs) {
			oldest = item;
			oldestMs = ms;
		}
	}
	return oldest;
}

function loadedNewestOccurredAt(entries: readonly TimelineClearEntry[]): string | null {
	let newest: string | null = null;
	let newestMs = Number.NEGATIVE_INFINITY;
	for (const item of entries) {
		const at = occurredMs(item.occurredAt);
		if (!Number.isFinite(at)) continue;
		if (at > newestMs) {
			newest = item.occurredAt;
			newestMs = at;
		}
	}
	return newest;
}

/** The newest entry in the new block, or null when nothing is new. */
export function newestNewEntry(
	entries: readonly TimelineClearEntry[],
	readUpTo: string | null,
): TimelineClearEntry | null {
	let newest: TimelineClearEntry | null = null;
	let newestMs = Number.NEGATIVE_INFINITY;
	for (const item of newEntries(entries, readUpTo)) {
		const at = occurredMs(item.occurredAt);
		const ms = Number.isFinite(at) ? at : Number.NEGATIVE_INFINITY;
		if (newest === null || ms > newestMs) {
			newest = item;
			newestMs = ms;
		}
	}
	return newest;
}

/** Some part of a box from `top` to `bottom` is inside a viewport `height` tall. */
export function onScreen(top: number, bottom: number, height: number): boolean {
	if (!Number.isFinite(top) || !Number.isFinite(bottom) || !Number.isFinite(height)) return false;
	return bottom > 0 && top < height;
}

export type EntryVisitInput = {
	hasAccount: boolean;
	entries: readonly TimelineClearEntry[];
	readUpTo: string | null;
	/** The newest new entry has been on screen during this visit. */
	sawNewest: boolean;
	/** The oldest new entry has been on screen during this visit. */
	sawOldest: boolean;
	/** This call comes from a scroll the reader made, not the jump or a control. */
	userScrolled: boolean;
};

/**
 * A long page opened with `?entry=` (NEWS-300): the time to send once both the newest
 * and the oldest new entry have been on screen and the reader has scrolled. Opening
 * the page or the deep-link jump alone sends nothing. A first visit (no stored read
 * place) is the same rule over every entry.
 */
export function readUpToOnEntryVisit(input: EntryVisitInput): string | null {
	if (!input.hasAccount || !input.userScrolled) return null;
	if (!input.sawNewest || !input.sawOldest) return null;
	if (newEntries(input.entries, input.readUpTo).length === 0) return null;
	return loadedNewestOccurredAt(input.entries);
}

/** True when `bottom` is at or above the viewport top. */
export function bottomEdgePassed(bottom: number, viewportTop: number): boolean {
	if (!Number.isFinite(bottom) || !Number.isFinite(viewportTop)) return false;
	return bottom <= viewportTop;
}

/** The reader is at the end of the page. A pixel of slack covers subpixel layout. */
export function atEndOfTimeline(scrollRoom: number): boolean {
	return Number.isFinite(scrollRoom) && scrollRoom <= 1;
}

/**
 * The loaded newest entry's `occurredAt` when the whole new block has passed.
 * A partial pass, or nothing new, sends nothing.
 */
export function readUpToAfterPass(
	entries: readonly TimelineClearEntry[],
	readUpTo: string | null,
	passed: boolean,
): string | null {
	if (!passed) return null;
	if (newEntries(entries, readUpTo).length === 0) return null;
	return loadedNewestOccurredAt(entries);
}

/**
 * Time to send for this scroll, or null.
 * Programmatic movement and opening send nothing.
 * An entry query sends only when the oldest new bottom crosses the viewport top.
 * With no entry query, a user scroll also sends when the page is at the end
 * and that edge still cannot sit on the viewport top.
 */
export function readUpToOnUserScroll(input: ScrollClearInput): string | null {
	if (!input.userScroll || !input.hasAccount) return null;
	if (newEntries(input.entries, input.readUpTo).length === 0) return null;
	const crossed =
		!bottomEdgePassed(input.bottomBefore, input.viewportTop) &&
		bottomEdgePassed(input.bottomAfter, input.viewportTop);
	if (crossed) return loadedNewestOccurredAt(input.entries);
	if (input.entryQuery) return null;
	// Selecting text on a page that cannot scroll is not a scroll attempt.
	if (input.pointerDrag && input.scrollSpan !== undefined && input.scrollSpan <= 1) return null;
	if (atEndOfTimeline(input.scrollRoom)) return loadedNewestOccurredAt(input.entries);
	return null;
}

/**
 * The five-second timer runs only when the page itself cannot scroll, so the
 * whole new block is in view. Being scrolled to the end of a long page does not
 * count, and neither does an entry query.
 */
export function fitTimerArmed(input: FitTimerInput): boolean {
	if (!input.hasAccount) return false;
	if (newEntries(input.entries, input.readUpTo).length === 0) return false;
	return Number.isFinite(input.scrollSpan) && input.scrollSpan <= 1;
}

/** Phil's wording since 2026-12-03 (NEWS-300): true however the count cleared. */
export function caughtUpClearedSentence(count: number): string {
	return `\u2713 Caught up. The +${count} is cleared.`;
}

/** The cleared sentence after a successful write. A failed write leaves the line unchanged. */
export function caughtUpLineAfterWrite(ok: boolean, count: number): string | null {
	if (!ok || count < 1) return null;
	return caughtUpClearedSentence(count);
}

/** `{ openedAt }` for an account. No account sends nothing. The body has no `readUpTo`. */
export function openedAtBody(hasAccount: boolean, openedAt: string): OpenedAtWrite | null {
	if (!hasAccount) return null;
	return { openedAt };
}

export function markerPutInit(
	body: MarkerWrite,
	keepalive: boolean,
): {
	method: 'PUT';
	credentials: 'include';
	headers: { 'Content-Type': 'application/json' };
	body: string;
	keepalive: boolean;
} {
	return {
		method: 'PUT',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		keepalive,
	};
}

/** Milliseconds to wait before the next marker write. `pagehide` flushes immediately. */
export function nextWriteDelayMs(
	lastWriteAtMs: number | null,
	nowMs: number,
	flush: 'wait' | 'pagehide',
): number {
	switch (flush) {
		case 'pagehide':
			return 0;
		case 'wait':
			break;
		default: {
			const unexpected: never = flush;
			return unexpected;
		}
	}
	if (lastWriteAtMs === null) return 0;
	const elapsed = nowMs - lastWriteAtMs;
	if (elapsed >= WRITE_GAP_MS) return 0;
	return WRITE_GAP_MS - elapsed;
}
