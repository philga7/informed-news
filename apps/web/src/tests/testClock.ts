/**
 * NEWS-548: puts the tests on a later clock, so a test that holds a date and reads the real
 * clock fails before that date arrives, not on the day. Only `Date` moves: timers stay real,
 * and a date that names its time is unchanged.
 */

const NATIVE = Symbol.for('informed-news.nativeDate');

type TestDate = DateConstructor & { [NATIVE]?: DateConstructor };

function nativeDate(): DateConstructor {
	return (Date as TestDate)[NATIVE] ?? Date;
}

function shiftedDate(Native: DateConstructor, offsetMs: number): DateConstructor {
	const now = () => Native.now() + offsetMs;
	function Shifted(...args: unknown[]) {
		// `Date()` without `new` gives the time now as text.
		if (!new.target) return new Native(now()).toString();
		return Reflect.construct(Native, args.length === 0 ? [now()] : args, new.target);
	}
	// The same prototype, so `instanceof Date` holds both ways.
	Shifted.prototype = Native.prototype;
	return Object.assign(Shifted, {
		now,
		parse: Native.parse,
		UTC: Native.UTC,
		[NATIVE]: Native,
	}) as unknown as DateConstructor;
}

/** Puts `Date` back to the real clock. */
export function removeClockOffset(): void {
	Object.defineProperty(globalThis, 'Date', {
		configurable: true,
		enumerable: false,
		writable: true,
		value: nativeDate(),
	});
}

/** Moves `Date` this many days ahead. Unset, empty or 0 changes nothing. */
export function installClockOffset(setting: string | undefined): void {
	const days = Number(setting ?? 0);
	if (!Number.isFinite(days)) {
		throw new Error(`TEST_CLOCK_OFFSET_DAYS must be a number of days, got ${JSON.stringify(setting)}`);
	}
	if (days === 0) return;
	const Native = nativeDate();
	const Shifted = shiftedDate(Native, days * 24 * 60 * 60 * 1000);
	let current = Shifted;
	Object.defineProperty(globalThis, 'Date', {
		configurable: true,
		enumerable: false,
		get: () => current,
		// `vi.useRealTimers()` after `vi.setSystemTime` writes back the Date that Vitest saved
		// before this ran. Take the shifted one instead, or the real clock returns.
		set: (next: DateConstructor) => {
			current = next === Native ? Shifted : next;
		},
	});
}
