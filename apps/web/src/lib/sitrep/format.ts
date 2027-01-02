import type { Label } from './types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 31", or "Jun 2, 2025" when the year is not the one the page is about. */
export function shortDay(day: string, year: string): string {
	const [y = '', m = '', d = ''] = day.split('-');
	const text = `${MONTHS[Number(m) - 1]} ${Number(d)}`;
	return y === year ? text : `${text}, ${y}`;
}

export function daySpan(day: string, until: string | null, year: string): string {
	if (!until || until === day) return shortDay(day, year);
	const sameMonth = until.slice(0, 7) === day.slice(0, 7);
	const end = shortDay(until, year);
	return `${shortDay(day, sameMonth ? day.slice(0, 4) : year)} to ${sameMonth ? end.replace(/^\w+ /, '') : end}`;
}

const time = new Intl.DateTimeFormat('en-US', {
	timeZone: 'America/New_York',
	month: 'short',
	day: 'numeric',
	hour: 'numeric',
	minute: '2-digit',
});

/** "Dec 31, 9:05 AM ET" */
export function easternTime(moment: string): string {
	return `${time.format(new Date(moment)).replace(/\u202f/g, ' ')} ET`;
}

const dayParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

/** The day it is in New York at a moment, as YYYY-MM-DD. */
export function easternDay(moment: string): string {
	return dayParts.format(new Date(moment));
}

/** A check that is more than an hour past due is late, the rule the old site used too. */
export function isLate(nextCheckAt: string | null, now: Date): boolean {
	return nextCheckAt !== null && now.getTime() - Date.parse(nextCheckAt) > 3_600_000;
}

export function count(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}

export function labelTone(label: Label): string {
	switch (label) {
		case 'Official ruling':
		case 'Official':
			return 'var(--green)';
		case 'Reported':
			return 'var(--accent)';
		case 'On record':
			return 'var(--text-soft)';
		case 'Working':
			return 'var(--text-quiet)';
		default:
			return 'var(--amber)';
	}
}
