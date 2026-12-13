/**
 * The shell header's update times (NEWS-340): "Stories updated 9:00 PM · CFP 9:02 PM ·
 * weather alerts 9:59 PM · next 9:00 AM", in the viewer's local time. A part with no
 * value is left out. From 640px up the header uses the short labels, "Updated 9:00 PM ·
 * CFP 9:02 PM · alerts 9:59 PM · next 9:00 AM" (NEWS-390); the phone keeps the long ones.
 */

/** What `/api/dashboard` and `/api/dashboard/updates` send as `updates`. */
export type HeaderUpdates = {
	storiesAt: string | null;
	cfpAt: string | null;
	alertsAt: string | null;
};

/** The updates plus the next scheduled run from the Brief overview. */
export type HeaderTimes = HeaderUpdates & { nextAt: string | null };

/** `short` is the wide-screen label (NEWS-390): the 1280 row also holds Search and the live chip. */
export type HeaderPart = { label: string; short: string; iso: string; text: string };

const LABELS: [keyof HeaderTimes, string, string][] = [
	['storiesAt', 'Stories updated', 'Updated'],
	['cfpAt', 'CFP', 'CFP'],
	['alertsAt', 'weather alerts', 'alerts'],
	['nextAt', 'next', 'next'],
];

function timeOrNull(value: unknown): value is string | null {
	return value === null || typeof value === 'string';
}

export function isHeaderUpdates(value: unknown): value is HeaderUpdates {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	return timeOrNull(record.storiesAt) && timeOrNull(record.cfpAt) && timeOrNull(record.alertsAt);
}

function sameLocalDay(a: Date, b: Date): boolean {
	return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Local clock time, led by the short weekday when it is not the viewer's local today. */
export function shortClock(iso: string, now: Date): string {
	const at = new Date(iso);
	const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	if (sameLocalDay(at, now)) return time;
	return `${at.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
}

export function headerParts(times: HeaderTimes, now: Date): HeaderPart[] {
	const parts: HeaderPart[] = [];
	for (const [key, label, short] of LABELS) {
		const iso = times[key];
		if (iso === null || Number.isNaN(Date.parse(iso))) continue;
		parts.push({ label, short, iso, text: shortClock(iso, now) });
	}
	return parts;
}

/** "Thu Nov 12 · 10:26 PM" in the viewer's local time. */
export function dateLine(now: Date): string {
	const weekday = now.toLocaleDateString(undefined, { weekday: 'short' });
	const monthDay = now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
	const time = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	return `${weekday} ${monthDay} · ${time}`;
}
