import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dateLine } from './headerTimes';
import ShellHeader from './ShellHeader.svelte';

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('ShellHeader brand (NEWS-366)', () => {
	it('links the informed-news name to the home page', () => {
		render(ShellHeader, { props: {} });
		const brand = screen.getByRole('link', { name: 'informed-news' });
		expect(brand).toHaveAttribute('href', '/');
	});

	it('keeps the bare <h1>Informed News</h1> that CI looks for', () => {
		render(ShellHeader, { props: {} });
		expect(document.querySelector('h1')?.textContent).toBe('Informed News');
		expect(document.querySelector('h1')?.querySelector('a')).toBeNull();
	});

	it('keeps a 44px tap target on a phone', () => {
		const source = readFileSync(join(import.meta.dirname, 'ShellHeader.svelte'), 'utf8');
		const phone = source.slice(source.indexOf('@media (max-width: 39.99rem)'));
		expect(phone).toMatch(/\.brand a\s*\{[^}]*min-height:\s*44px/);
	});
});

describe('ShellHeader clock (NEWS-366)', () => {
	const at = (h: number, m: number, sec: number) => new Date(2026, 11, 9, h, m, sec, 0);
	const shown = () => document.querySelector('.date')?.textContent;

	it('shows hours and minutes, no seconds', async () => {
		vi.useFakeTimers({ now: at(12, 0, 30) });
		render(ShellHeader, { props: {} });
		await tick();
		expect(shown()).toBe(dateLine(at(12, 0, 30)));
		expect(shown()).not.toMatch(/\d:\d\d:\d\d/);
	});

	it('ticks on the minute boundary, not 60s after mount', async () => {
		vi.useFakeTimers({ now: at(12, 0, 30) });
		render(ShellHeader, { props: {} });
		await tick();
		await vi.advanceTimersByTimeAsync(29_999);
		expect(shown()).toBe(dateLine(at(12, 0, 59)));
		await vi.advanceTimersByTimeAsync(1);
		expect(shown()).toBe(dateLine(at(12, 1, 0)));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(shown()).toBe(dateLine(at(12, 2, 0)));
	});

	it('refreshes when the tab becomes visible again', async () => {
		vi.useFakeTimers({ now: at(12, 0, 30) });
		render(ShellHeader, { props: {} });
		await tick();
		// A sleeping laptop: the clock moved on without a timer firing.
		vi.setSystemTime(at(14, 7, 10));
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
		document.dispatchEvent(new Event('visibilitychange'));
		await tick();
		expect(shown()).toBe(dateLine(at(14, 7, 10)));
	});

	it('does not refresh while the tab is hidden, and stops on unmount', async () => {
		vi.useFakeTimers({ now: at(12, 0, 30) });
		const { unmount } = render(ShellHeader, { props: {} });
		await tick();
		vi.setSystemTime(at(14, 7, 10));
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		document.dispatchEvent(new Event('visibilitychange'));
		await tick();
		expect(shown()).toBe(dateLine(at(12, 0, 30)));
		unmount();
		expect(vi.getTimerCount()).toBe(0);
	});
});
