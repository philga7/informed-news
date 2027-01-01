/** A list row's time, in the reader's zone, and the check that an address may be a link. */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DAY_MS = 86_400_000;

/** Whole calendar days from `year-month-day` (month 0-based) to the local day of `now`. */
function daysBefore(year: number, month: number, day: number, now: Date): number {
	const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
	return Math.round((today - Date.UTC(year, month, day)) / DAY_MS);
}

/** `Wed` for 1 to 6 days back, `Nov 12` for 7 or more, '' for today (or later). */
function dayPrefix(age: number, year: number, month: number, day: number): string {
	if (age <= 0) return '';
	if (age >= 7) return `${MONTHS[month]} ${day}`;
	return WEEKDAYS[new Date(Date.UTC(year, month, day)).getUTCDay()];
}

/** `9 PM`, or `9:05 PM`. `alwaysMinutes` gives `9:00 PM`. */
function clock(at: Date, alwaysMinutes: boolean): string {
	const hour = at.getHours() % 12 || 12;
	const minutes = at.getMinutes();
	const suffix = at.getHours() < 12 ? 'AM' : 'PM';
	const mm = minutes === 0 && !alwaysMinutes ? '' : `:${String(minutes).padStart(2, '0')}`;
	return `${hour}${mm} ${suffix}`;
}

/** `9:05 PM`, with a day prefix when it is not today. */
export function rowTimeLabel(iso: string, now: Date, alwaysMinutes = false): string {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return '';
	const age = daysBefore(at.getFullYear(), at.getMonth(), at.getDate(), now);
	const prefix = dayPrefix(age, at.getFullYear(), at.getMonth(), at.getDate());
	const time = clock(at, alwaysMinutes);
	return prefix === '' ? time : `${prefix} ${time}`;
}

export function isHttpUrl(url: string | null): url is string {
	if (url === null) return false;
	try {
		const protocol = new URL(url).protocol;
		return protocol === 'http:' || protocol === 'https:';
	} catch {
		return false;
	}
}
