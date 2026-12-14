/**
 * The Developing list's time wording, shared with the "What's moving" feed (NEWS-383).
 * These read the browser's clock and zone, so callers format only after mount (NEWS-372).
 */

/** Relative phrase for a timed entry. A day-precision entry does not use this. */
export function relativePhrase(iso: string, nowMs: number): string {
	const delta = nowMs - new Date(iso).getTime();
	const minute = 60_000;
	const hour = 60 * minute;
	const day = 24 * hour;
	if (delta < minute) return 'just now';
	if (delta < hour) return `${Math.floor(delta / minute)} min ago`;
	if (delta < day) return `${Math.floor(delta / hour)} h ago`;
	const days = Math.floor(delta / day);
	if (days === 1) return '1 day ago';
	return `${days} days ago`;
}

export function localTime(iso: string): string {
	return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** A day-only entry's label: its stored UTC date, the same in every zone. */
export function utcMonthDay(iso: string): string {
	return new Date(iso).toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC',
	});
}

export function readUpToLine(iso: string): string {
	const weekday = new Date(iso).toLocaleDateString(undefined, { weekday: 'short' });
	return `read up to ${weekday} ${localTime(iso)}`;
}

function readerDay(iso: string, withYear: boolean): string {
	return new Date(iso).toLocaleDateString('en-US', {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		...(withYear ? { year: 'numeric' } : {}),
	});
}

/** A closed story's row (NEWS-404): "Closed Sat Dec 12", in the reader's zone. */
export function closedDay(iso: string): string {
	return `Closed ${readerDay(iso, false).replace(',', '')}`;
}

/** A closed story's page (NEWS-404): "Closed Sat Dec 12, 2026", in the reader's zone. */
export function closedDate(iso: string): string {
	return `Closed ${readerDay(iso, true).replace(',', '')}`;
}
