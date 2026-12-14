// NYSE trading days (NEWS-415, NEWS-418): weekdays that are not NYSE holidays. The list is kept up in
// the repo; add each new year before it starts (NYSE publishes its calendar years ahead).
import { weekdayOf } from './time.mjs';

export const NYSE_HOLIDAYS = Object.freeze({
	2026: ['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25'],
	2027: ['2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24'],
	2028: ['2028-01-17', '2028-02-21', '2028-04-14', '2028-05-29', '2028-06-19', '2028-07-04', '2028-09-04', '2028-11-23', '2028-12-25']
});

export class CalendarError extends Error {}

/** Whether `ymd` (YYYY-MM-DD) is an NYSE trading day. Throws CalendarError for a year not in the list. */
export function isTradingDay(ymd) {
	const wd = weekdayOf(ymd);
	if (wd === 0 || wd === 6) return false;
	const year = ymd.slice(0, 4);
	const list = NYSE_HOLIDAYS[year];
	if (!list) throw new CalendarError(`the NYSE holiday list has no ${year}; add it to feeders/lib/nyse.mjs`);
	return !list.includes(ymd);
}

/** The trading day before `ymd`. */
export function previousTradingDay(ymd) {
	let t = Date.parse(`${ymd}T12:00:00Z`);
	for (let i = 0; i < 10; i += 1) {
		t -= 86_400_000;
		const day = new Date(t).toISOString().slice(0, 10);
		if (isTradingDay(day)) return day;
	}
	throw new CalendarError(`no trading day in the ten days before ${ymd}`);
}
