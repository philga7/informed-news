import { afterEach, describe, expect, it, vi } from 'vitest';
import { dateLine, headerParts, isHeaderUpdates } from './headerTimes';

/** Local wall-clock time, built in the run's zone so the test holds in any zone. */
function local(dayOffset: number, hour: number, minute = 0): string {
	return new Date(2026, 10, 12 + dayOffset, hour, minute).toISOString();
}

function clock(iso: string): string {
	return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

describe('header times (NEWS-340)', () => {
	afterEach(() => vi.useRealTimers());
	const now = new Date(2026, 10, 12, 22, 26);

	it('names each part with its local time, in the mockup order', () => {
		const parts = headerParts(
			{ storiesAt: local(0, 21), cfpAt: local(0, 21, 2), alertsAt: local(0, 21, 59), nextAt: local(1, 9) },
			now,
		);
		expect(parts.map((part) => part.label)).toEqual(['Stories updated', 'CFP', 'weather alerts', 'next']);
		// NEWS-390: the wide-screen labels.
		expect(parts.map((part) => part.short)).toEqual(['Updated', 'CFP', 'alerts', 'next']);
		expect(parts[0].text).toBe(clock(local(0, 21)));
		expect(parts[0].iso).toBe(local(0, 21));
		expect(parts[3].text).toBe(`${new Date(local(1, 9)).toLocaleDateString(undefined, { weekday: 'short' })} ${clock(local(1, 9))}`);
		for (const part of parts) expect(part.text).not.toMatch(/\bET\b/);
	});

	it('leaves a part out when it has no value', () => {
		const parts = headerParts({ storiesAt: null, cfpAt: local(0, 21, 2), alertsAt: null, nextAt: null }, now);
		expect(parts.map((part) => part.label)).toEqual(['CFP']);
		expect(headerParts({ storiesAt: null, cfpAt: null, alertsAt: null, nextAt: null }, now)).toEqual([]);
	});

	it('drops a time that does not parse', () => {
		expect(headerParts({ storiesAt: 'soon', cfpAt: null, alertsAt: null, nextAt: null }, now)).toEqual([]);
	});

	it('writes the date line as weekday, month, day and local time', () => {
		const weekday = now.toLocaleDateString(undefined, { weekday: 'short' });
		const monthDay = now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
		expect(dateLine(now)).toBe(`${weekday} ${monthDay} · ${clock(now.toISOString())}`);
	});

	it('accepts only an updates object with string or null times', () => {
		expect(isHeaderUpdates({ storiesAt: null, cfpAt: 'x', alertsAt: null })).toBe(true);
		expect(isHeaderUpdates({ storiesAt: 1, cfpAt: null, alertsAt: null })).toBe(false);
		expect(isHeaderUpdates(null)).toBe(false);
	});
});
