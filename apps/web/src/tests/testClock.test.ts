import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installClockOffset, removeClockOffset } from './testClock';

/** NEWS-548: TEST_CLOCK_OFFSET_DAYS puts the shell unit tests on a later clock. */

const DAY = 24 * 60 * 60 * 1000;
// This run's own setting, put back after each test.
const outer = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
	?.TEST_CLOCK_OFFSET_DAYS;

/** The real time, from a clock that the offset does not touch. */
const realNow = () => performance.timeOrigin + performance.now();
/** Whole days between what `Date` says and the real time. */
// `+ 0` so that no difference reads 0, not -0.
const daysAhead = (ms: number = Date.now()) => Math.round((ms - realNow()) / DAY) + 0;

async function runSetup(setting: string | undefined) {
	vi.stubEnv('TEST_CLOCK_OFFSET_DAYS', setting);
	vi.resetModules();
	await import('./setup');
}

beforeEach(() => removeClockOffset());
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	removeClockOffset();
});
afterAll(() => installClockOffset(outer));

describe('the test setup with TEST_CLOCK_OFFSET_DAYS', () => {
	it('puts new Date(), Date.now() and Date() that many days ahead', async () => {
		await runSetup('366');
		expect(daysAhead(new Date().getTime())).toBe(366);
		expect(daysAhead(Date.now())).toBe(366);
		// `Date()` without `new` gives text, to the second.
		expect(daysAhead(Date.parse((Date as unknown as () => string)()))).toBe(366);
	});

	it('leaves a date that names its time alone', async () => {
		await runSetup('366');
		expect(new Date('2026-12-30').toISOString()).toBe('2026-12-30T00:00:00.000Z');
		expect(new Date(0).getTime()).toBe(0);
		expect(new Date(2026, 11, 30).getFullYear()).toBe(2026);
		expect(Date.UTC(2026, 11, 30)).toBe(new Date('2026-12-30').getTime());
		expect(new Date()).toBeInstanceOf(Date);
	});

	it.each([undefined, '', '0'])('shifts nothing when the setting is %j', async (setting) => {
		const before = Date;
		await runSetup(setting);
		expect(Date).toBe(before);
		expect(daysAhead()).toBe(0);
	});

	it('refuses a setting that is not a number of days', async () => {
		await expect(runSetup('a year')).rejects.toThrow('TEST_CLOCK_OFFSET_DAYS');
	});
});

describe('a test that pins its own clock on a shifted run', () => {
	const PINNED = '2026-12-30T18:00:00.000Z';

	beforeEach(() => installClockOffset('366'));

	const pins: Record<string, () => void> = {
		'useFakeTimers with a start time': () => {
			vi.useFakeTimers({ now: new Date(PINNED) });
		},
		'useFakeTimers, then setSystemTime': () => {
			vi.useFakeTimers();
			vi.setSystemTime(new Date(PINNED));
		},
		'setSystemTime alone': () => {
			vi.setSystemTime(new Date(PINNED));
		},
		'setSystemTime, then useFakeTimers': () => {
			vi.setSystemTime(new Date(PINNED));
			vi.useFakeTimers();
		},
	};

	it.each(Object.keys(pins))('%s: reads the pinned time, then the shifted one again', (name) => {
		pins[name]();
		expect(new Date().toISOString()).toBe(PINNED);
		expect(Date.now()).toBe(Date.parse(PINNED));

		vi.useRealTimers();
		expect(daysAhead()).toBe(366);
		expect(daysAhead(new Date().getTime())).toBe(366);
	});

	it('starts fake timers at the shifted time, and keeps it after', () => {
		// Read first: fake timers stand in for `performance` too.
		const real = realNow();
		vi.useFakeTimers();
		expect(Math.round((Date.now() - real) / DAY)).toBe(366);
		vi.useRealTimers();
		expect(daysAhead()).toBe(366);
	});

	it('leaves the timers real', async () => {
		const started = realNow();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(realNow() - started).toBeLessThan(5000);
		expect(daysAhead()).toBe(366);
	});
});
