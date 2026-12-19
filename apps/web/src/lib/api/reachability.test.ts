import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	autoRetry,
	classifyFailure,
	clockCountdown,
	retryDelayMs,
	statusClass,
	triedLabel,
} from './reachability';

describe('statusClass (NEWS-462)', () => {
	it.each([
		[200, 'ok'],
		[204, 'ok'],
		[401, 'signed-out'],
		[404, 'missing'],
		[502, 'unreachable'],
		[503, 'unreachable'],
		[504, 'unreachable'],
		[500, 'server'],
		[501, 'server'],
		[599, 'server'],
		[400, 'other'],
		[403, 'other'],
		[429, 'other'],
	] as const)('%i is %s', (status, expected) => {
		expect(statusClass(status)).toBe(expected);
	});
});

describe('classifyFailure', () => {
	it('a fetch that throws is unreachable', () => {
		expect(classifyFailure({ thrown: true }, true)).toBe('unreachable');
	});
	it('502, 503 and 504 are unreachable', () => {
		for (const status of [502, 503, 504]) expect(classifyFailure({ status }, true)).toBe('unreachable');
	});
	it('other 5xx and a body that will not parse are "went wrong on our side"', () => {
		expect(classifyFailure({ status: 500 }, true)).toBe('server');
		expect(classifyFailure({ status: 501 }, true)).toBe('server');
		expect(classifyFailure({ status: 200, unparsable: true }, true)).toBe('server');
		expect(classifyFailure({ status: 403 }, true)).toBe('server');
	});
	it('an offline device says offline for any failure', () => {
		expect(classifyFailure({ thrown: true }, false)).toBe('offline');
		expect(classifyFailure({ status: 503 }, false)).toBe('offline');
		expect(classifyFailure({ status: 500 }, false)).toBe('offline');
	});
});

describe('retry schedule', () => {
	it('waits 30s, then 60s, then 2 minutes every time after', () => {
		expect([1, 2, 3, 4, 10].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 120_000, 120_000]);
	});
	it('counts down as M:SS', () => {
		expect(clockCountdown(30_000)).toBe('0:30');
		expect(clockCountdown(29_001)).toBe('0:30');
		expect(clockCountdown(120_000)).toBe('2:00');
		expect(clockCountdown(61_000)).toBe('1:01');
		expect(clockCountdown(0)).toBe('0:00');
		expect(clockCountdown(-5)).toBe('0:00');
	});
	it('says tried 1 time, then N times', () => {
		expect(triedLabel(1)).toBe('tried 1 time');
		expect(triedLabel(2)).toBe('tried 2 times');
	});
});

describe('autoRetry', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	function hidden(value: boolean): void {
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
		document.dispatchEvent(new Event('visibilitychange'));
	}

	it('fires after the delay for the try count, not before', async () => {
		vi.useFakeTimers();
		hidden(false);
		const fire = vi.fn();
		const stop = autoRetry(() => 1, fire);
		await vi.advanceTimersByTimeAsync(29_000);
		expect(fire).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1_500);
		expect(fire).toHaveBeenCalledTimes(1);
		stop();
	});

	it('does not fire while the tab is hidden, and fires once it is visible again', async () => {
		vi.useFakeTimers();
		hidden(true);
		const fire = vi.fn();
		const stop = autoRetry(() => 1, fire);
		await vi.advanceTimersByTimeAsync(200_000);
		expect(fire).not.toHaveBeenCalled();
		hidden(false);
		await vi.advanceTimersByTimeAsync(1_500);
		expect(fire).toHaveBeenCalledTimes(1);
		stop();
	});

	it('restarts its wait when the try count changes', async () => {
		vi.useFakeTimers();
		hidden(false);
		let tries = 1;
		const fire = vi.fn(() => {
			tries += 1;
		});
		const stop = autoRetry(() => tries, fire);
		await vi.advanceTimersByTimeAsync(31_500);
		expect(fire).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(40_000);
		expect(fire).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(21_500);
		expect(fire).toHaveBeenCalledTimes(2);
		stop();
	});

	it('stops when stopped', async () => {
		vi.useFakeTimers();
		hidden(false);
		const fire = vi.fn();
		autoRetry(() => 1, fire)();
		await vi.advanceTimersByTimeAsync(200_000);
		expect(fire).not.toHaveBeenCalled();
	});
});
