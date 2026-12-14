import { describe, expect, it } from 'vitest';
import { closedDate, closedDay } from './relativeTime';

/** Noon UTC is the same calendar day in UTC, New York and Tokyo, where the unit suite runs. */
const NOON = '2026-12-12T12:00:00.000Z';

describe('closed-story dates (NEWS-404)', () => {
	it("a row says the weekday and day in the reader's zone", () => {
		expect(closedDay(NOON)).toBe('Closed Sat Dec 12');
	});

	it('the story page adds the year', () => {
		expect(closedDate(NOON)).toBe('Closed Sat Dec 12, 2026');
	});
});
