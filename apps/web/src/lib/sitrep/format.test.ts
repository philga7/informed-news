import { expect, it } from 'vitest';
import { daySpan, easternTime, isLate, shortDay } from './format';

it('names the year only when it is not the one the page is about', () => {
	expect(shortDay('2026-12-31', '2026')).toBe('Dec 31');
	expect(shortDay('2025-06-02', '2026')).toBe('Jun 2, 2025');
});

it('writes a span of days', () => {
	expect(daySpan('2027-01-26', null, '2027')).toBe('Jan 26');
	expect(daySpan('2027-01-26', '2027-01-27', '2027')).toBe('Jan 26 to 27');
	expect(daySpan('2026-10-01', '2026-10-31', '2027')).toBe('Oct 1 to 31, 2026');
	expect(daySpan('2026-12-30', '2027-01-02', '2027')).toBe('Dec 30, 2026 to Jan 2');
});

it('writes times in Eastern time, over the day line and in summer', () => {
	expect(easternTime('2027-01-01T02:00:03.000Z')).toBe('Dec 31, 9:00 PM ET');
	expect(easternTime('2026-07-01T13:05:00.000Z')).toBe('Jul 1, 9:05 AM ET');
});

it('calls a check late more than an hour after it was due', () => {
	const now = new Date('2027-01-01T15:00:00Z');
	expect(isLate('2027-01-01T14:00:00.000Z', now)).toBe(false);
	expect(isLate('2027-01-01T13:59:59.000Z', now)).toBe(true);
	expect(isLate(null, now)).toBe(false);
});
