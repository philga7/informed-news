import { describe, expect, it } from 'vitest';
import {
	FIT_OPEN_MS,
	WRITE_GAP_MS,
	bottomEdgePassed,
	caughtUpClearedSentence,
	caughtUpLineAfterWrite,
	fitTimerArmed,
	newEntries,
	newestNewEntry,
	markerPutInit,
	onScreen,
	nextWriteDelayMs,
	oldestNewEntry,
	openedAtBody,
	readUpToAfterPass,
	readUpToOnEntryVisit,
	readUpToOnUserScroll,
	SWIPE_MIN_PX,
	swipeTravelled,
	type TimelineClearEntry,
} from './timelineClear';

const OLDER = '2026-11-20T12:00:00.000Z';
const MARK = '2026-11-26T12:00:00.000Z';
const MID = '2026-11-26T13:00:00.000Z';
const NEWEST = '2026-11-26T14:00:00.000Z';
const OPENED = '2026-11-26T15:00:00.000Z';

function entry(id: string, occurredAt: string): TimelineClearEntry {
	return { id, occurredAt };
}

const three = [entry('newest', NEWEST), entry('mid', MID), entry('older', OLDER)];

describe('new entries', () => {
	it('includes every entry when readUpTo is null, newest first', () => {
		expect(newEntries(three, null).map((item) => item.id)).toEqual(['newest', 'mid', 'older']);
	});

	it('keeps only entries strictly after the loaded readUpTo', () => {
		expect(newEntries(three, MARK).map((item) => item.id)).toEqual(['newest', 'mid']);
		expect(newEntries(three, NEWEST).map((item) => item.id)).toEqual([]);
		expect(newEntries([entry('same', MARK)], MARK)).toEqual([]);
		expect(newEntries([entry('bad', 'not-a-time'), entry('newer', NEWEST)], MARK).map((item) => item.id)).toEqual([
			'newer',
		]);
		expect(newEntries(three, 'not-a-time')).toEqual([]);
	});

	it('names the oldest entry in that block', () => {
		expect(oldestNewEntry(three, MARK)?.id).toBe('mid');
		expect(oldestNewEntry(three, null)?.id).toBe('older');
		expect(oldestNewEntry(three, NEWEST)).toBeNull();
		expect(oldestNewEntry([], null)).toBeNull();
	});
});

describe('bottom edge', () => {
	it('has passed when the bottom is at or above the viewport top', () => {
		expect(bottomEdgePassed(0, 0)).toBe(true);
		expect(bottomEdgePassed(-4, 0)).toBe(true);
		expect(bottomEdgePassed(12, 12)).toBe(true);
		expect(bottomEdgePassed(1, 0)).toBe(false);
		expect(bottomEdgePassed(Number.NaN, 0)).toBe(false);
	});
});

describe('readUpTo that would be sent', () => {
	it('sends the loaded newest occurredAt only when the whole block has passed', () => {
		expect(readUpToAfterPass(three, MARK, true)).toBe(NEWEST);
		expect(readUpToAfterPass(three, null, true)).toBe(NEWEST);
		expect(readUpToAfterPass(three, MARK, false)).toBeNull();
		expect(readUpToAfterPass(three, NEWEST, true)).toBeNull();
		expect(readUpToAfterPass([], null, true)).toBeNull();
	});

	it('sends nothing for a partial pass, a programmatic move, or the page opening', () => {
		const shared = {
			hasAccount: true,
			entryQuery: false,
			entries: three,
			readUpTo: MARK,
			viewportTop: 0,
			scrollRoom: 4000,
		};
		expect(
			readUpToOnUserScroll({
				...shared,
				bottomBefore: 800,
				bottomAfter: 120,
				userScroll: true,
			}),
		).toBeNull();
		expect(
			readUpToOnUserScroll({
				...shared,
				bottomBefore: 800,
				bottomAfter: 0,
				userScroll: true,
			}),
		).toBe(NEWEST);
		expect(
			readUpToOnUserScroll({
				...shared,
				bottomBefore: 800,
				bottomAfter: -20,
				userScroll: false,
			}),
		).toBeNull();
		expect(
			readUpToOnUserScroll({
				...shared,
				hasAccount: false,
				bottomBefore: 800,
				bottomAfter: -20,
				userScroll: true,
			}),
		).toBeNull();
		expect(
			readUpToOnUserScroll({
				...shared,
				bottomBefore: 400,
				bottomAfter: 400,
				scrollRoom: 0,
				userScroll: false,
			}),
		).toBeNull();
	});

	it('does not clear a deep link until a later user scroll crosses the top', () => {
		const linked = {
			hasAccount: true,
			entryQuery: true,
			entries: three,
			readUpTo: MARK,
			viewportTop: 0,
			scrollRoom: 0,
			userScroll: true,
		};
		expect(
			readUpToOnUserScroll({
				...linked,
				bottomBefore: -30,
				bottomAfter: -80,
			}),
		).toBeNull();
		expect(
			readUpToOnUserScroll({
				...linked,
				bottomBefore: 240,
				bottomAfter: 40,
				scrollRoom: 2000,
			}),
		).toBeNull();
		expect(
			readUpToOnUserScroll({
				...linked,
				bottomBefore: 240,
				bottomAfter: 0,
				scrollRoom: 2000,
			}),
		).toBe(NEWEST);
	});

	it('clears a short page on a user scroll when the edge cannot reach the top', () => {
		expect(
			readUpToOnUserScroll({
				hasAccount: true,
				entryQuery: false,
				entries: three,
				readUpTo: null,
				bottomBefore: 280,
				bottomAfter: 280,
				viewportTop: 0,
				scrollRoom: 0,
				userScroll: true,
			}),
		).toBe(NEWEST);
		expect(
			readUpToOnUserScroll({
				hasAccount: true,
				entryQuery: false,
				entries: three,
				readUpTo: null,
				bottomBefore: 4000,
				bottomAfter: 3950,
				viewportTop: 0,
				scrollRoom: 3000,
				userScroll: true,
			}),
		).toBeNull();
	});
});

describe('pointer drag on a page that cannot scroll', () => {
	const short = {
		hasAccount: true,
		entryQuery: false,
		entries: three,
		readUpTo: null,
		bottomBefore: 280,
		bottomAfter: 280,
		viewportTop: 0,
		scrollRoom: 0,
		userScroll: true,
	};

	it('does not clear on a drag when the page cannot scroll at all', () => {
		expect(readUpToOnUserScroll({ ...short, pointerDrag: true, scrollSpan: 0 })).toBeNull();
	});

	it('still clears on wheel, swipe or keys, and on a drag at the end of a long page', () => {
		expect(readUpToOnUserScroll({ ...short, pointerDrag: false, scrollSpan: 0 })).toBe(NEWEST);
		expect(readUpToOnUserScroll({ ...short, scrollSpan: 0 })).toBe(NEWEST);
		expect(readUpToOnUserScroll({ ...short, pointerDrag: true, scrollSpan: 2200 })).toBe(NEWEST);
	});
});

describe('fit timer', () => {
	it('is armed only when an account has something new and the page cannot scroll', () => {
		const base = {
			hasAccount: true,
			entries: three,
			readUpTo: MARK,
			scrollSpan: 0,
		};
		expect(fitTimerArmed(base)).toBe(true);
		expect(fitTimerArmed({ ...base, scrollSpan: 320 })).toBe(false);
		expect(fitTimerArmed({ ...base, scrollSpan: 2200 })).toBe(false);
		expect(fitTimerArmed({ ...base, readUpTo: NEWEST })).toBe(false);
		expect(fitTimerArmed({ ...base, entries: [] })).toBe(false);
		expect(fitTimerArmed({ ...base, scrollSpan: 40 })).toBe(false);
		expect(fitTimerArmed({ ...base, readUpTo: null })).toBe(true);
		expect(fitTimerArmed({ ...base, hasAccount: false })).toBe(false);
		expect(FIT_OPEN_MS).toBe(5000);
	});
});

describe('Caught up sentence', () => {
	it('names the new-block count from the load after a successful clear', () => {
		expect(caughtUpClearedSentence(2)).toBe(
			'\u2713 Caught up. The +2 is cleared.',
		);
		expect(caughtUpClearedSentence(newEntries(three, MARK).length)).toBe(
			'\u2713 Caught up. The +2 is cleared.',
		);
		expect(caughtUpClearedSentence(newEntries(three, null).length)).toBe(
			'\u2713 Caught up. The +3 is cleared.',
		);
		expect(caughtUpLineAfterWrite(true, 1)).toBe(
			'\u2713 Caught up. The +1 is cleared.',
		);
		expect(caughtUpLineAfterWrite(false, 2)).toBeNull();
		expect(caughtUpLineAfterWrite(true, 0)).toBeNull();
	});
});

describe('marker writes', () => {
	it('sends one openedAt for an account and nothing for no account', () => {
		expect(openedAtBody(true, OPENED)).toEqual({ openedAt: OPENED });
		expect(openedAtBody(false, OPENED)).toBeNull();
		const body = openedAtBody(true, OPENED);
		expect(body).not.toHaveProperty('readUpTo');
		const open = markerPutInit({ openedAt: OPENED }, false);
		expect(open.method).toBe('PUT');
		expect(open.credentials).toBe('include');
		expect(open.keepalive).toBe(false);
		expect(JSON.parse(open.body)).toEqual({ openedAt: OPENED });
		const clear = markerPutInit({ readUpTo: NEWEST }, true);
		expect(clear.keepalive).toBe(true);
		expect(JSON.parse(clear.body)).toEqual({ readUpTo: NEWEST });
	});

	it('waits out the rest of one second between writes and flushes on pagehide', () => {
		expect(WRITE_GAP_MS).toBe(1000);
		expect(nextWriteDelayMs(null, 5_000, 'wait')).toBe(0);
		expect(nextWriteDelayMs(1_000, 1_400, 'wait')).toBe(600);
		expect(nextWriteDelayMs(1_000, 2_000, 'wait')).toBe(0);
		expect(nextWriteDelayMs(1_000, 2_500, 'wait')).toBe(0);
		expect(nextWriteDelayMs(1_000, 1_100, 'pagehide')).toBe(0);
		expect(nextWriteDelayMs(null, 0, 'pagehide')).toBe(0);
	});
});

describe('swipeTravelled', () => {
	it('needs at least 16px from the pointerdown point', () => {
		expect(SWIPE_MIN_PX).toBe(16);
		const origin = { x: 100, y: 100 };
		expect(swipeTravelled(origin, 108, 100)).toBe(false);
		expect(swipeTravelled(origin, 100, 115)).toBe(false);
		expect(swipeTravelled(origin, 100, 116)).toBe(true);
		expect(swipeTravelled(origin, 100, 60)).toBe(true);
		expect(swipeTravelled(origin, 112, 112)).toBe(true);
	});

	it('counts as a swipe when the origin or the point is unknown', () => {
		expect(swipeTravelled(null, 5, 5)).toBe(true);
		expect(swipeTravelled({ x: 0, y: 0 }, Number.NaN, 5)).toBe(true);
	});
});

describe('a long page opened at an entry (NEWS-300)', () => {
	const base = {
		hasAccount: true,
		entries: three,
		readUpTo: MARK,
		sawNewest: true,
		sawOldest: true,
		userScrolled: true,
	};

	it('clears once the newest and the oldest new entry have been on screen and the reader scrolled', () => {
		expect(readUpToOnEntryVisit(base)).toBe(NEWEST);
	});

	it('does not clear on the open or the jump alone, with both entries seen', () => {
		expect(readUpToOnEntryVisit({ ...base, userScrolled: false })).toBeNull();
	});

	it('needs both ends of the new block', () => {
		expect(readUpToOnEntryVisit({ ...base, sawNewest: false })).toBeNull();
		expect(readUpToOnEntryVisit({ ...base, sawOldest: false })).toBeNull();
	});

	it('applies on a first visit, where every entry is new', () => {
		expect(readUpToOnEntryVisit({ ...base, readUpTo: null })).toBe(NEWEST);
	});

	it('sends nothing with no account or nothing new', () => {
		expect(readUpToOnEntryVisit({ ...base, hasAccount: false })).toBeNull();
		expect(readUpToOnEntryVisit({ ...base, readUpTo: NEWEST })).toBeNull();
	});

	it('names the newest new entry', () => {
		expect(newestNewEntry(three, MARK)?.id).toBe('newest');
		expect(newestNewEntry(three, NEWEST)).toBeNull();
	});

	it('counts any part inside the viewport as on screen', () => {
		expect(onScreen(-50, 1, 800)).toBe(true);
		expect(onScreen(799, 900, 800)).toBe(true);
		expect(onScreen(-50, 0, 800)).toBe(false);
		expect(onScreen(800, 900, 800)).toBe(false);
		expect(onScreen(Number.NaN, 10, 800)).toBe(false);
	});
});
