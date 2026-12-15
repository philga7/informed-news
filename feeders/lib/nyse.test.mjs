// NYSE trading days (NEWS-415, NEWS-418).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTradingDay, previousTradingDay, NYSE_HOLIDAYS } from './nyse.mjs';
import { weekdayOf } from './time.mjs';

test('weekend, holiday and normal weekday', () => {
	assert.equal(isTradingDay('2026-12-12'), false); // Saturday
	assert.equal(isTradingDay('2026-12-13'), false); // Sunday
	assert.equal(isTradingDay('2026-12-25'), false); // Christmas, a Friday
	assert.equal(isTradingDay('2026-11-26'), false); // Thanksgiving
	assert.equal(isTradingDay('2026-12-14'), true); // Monday
	assert.equal(isTradingDay('2026-11-27'), true); // the day after Thanksgiving (early close, still a trading day)
});

test('every listed holiday is a weekday', () => {
	for (const days of Object.values(NYSE_HOLIDAYS)) for (const d of days) assert.ok(weekdayOf(d) >= 1 && weekdayOf(d) <= 5, d);
});

test('a year not in the list is an error, not a guess', () => {
	assert.throws(() => isTradingDay('2031-03-04'), /no 2031/);
});

test('the trading day before skips weekends and holidays', () => {
	assert.equal(previousTradingDay('2026-12-14'), '2026-12-11');
	assert.equal(previousTradingDay('2026-12-28'), '2026-12-24');
	assert.equal(previousTradingDay('2027-01-04'), '2026-12-31');
});
