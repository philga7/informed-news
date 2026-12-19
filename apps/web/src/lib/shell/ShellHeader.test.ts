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

describe('ShellHeader room for Search and the live chip (NEWS-382)', () => {
	const source = readFileSync(join(import.meta.dirname, 'ShellHeader.svelte'), 'utf8');

	it('holds an empty, hidden Search slot after the nav, and draws no button in it', () => {
		render(ShellHeader, { props: {} });
		const slot = document.querySelector('[data-header-slot="search"]');
		expect(slot).not.toBeNull();
		expect(slot).toHaveAttribute('aria-hidden', 'true');
		expect(slot?.childElementCount).toBe(0);
		expect(slot?.previousElementSibling?.tagName).toBe('NAV');
		expect(screen.queryByRole('button', { name: /search/i })).not.toBeInTheDocument();
	});

	it('holds an empty live-chip slot between the times and Refresh', () => {
		const markup = source.slice(source.indexOf('</script>'));
		const times = markup.indexOf('id="shell-header-times"');
		const live = markup.indexOf('data-header-slot="live"');
		const fetch = markup.indexOf('<span class="fetch">');
		expect(times).toBeGreaterThan(-1);
		expect(live).toBeGreaterThan(times);
		expect(fetch).toBeGreaterThan(live);
		expect(markup).toMatch(/<span class="slot slot-live" data-header-slot="live" aria-hidden="true"><\/span>/);
	});

	it('keeps the slots empty and without width, so the 1280 header stays on one line', () => {
		const css = source.slice(source.indexOf('<style>'));
		expect(css).toMatch(/\.slot-search\s*\{[^}]*margin-right:\s*auto/);
		expect(css).not.toMatch(/\.slot-(search|live)\s*\{[^}]*min-width/);
	});
});

describe('ShellHeader keeps the status row\'s room before it lands (NEWS-403)', () => {
	const STATUS = {
		version: '1.0.0',
		signedIn: true,
		keysOn: true,
		running: false,
		runningSince: null,
		lastFetchAt: '2026-12-13T20:00:00.000Z',
		lastFetchOk: true,
		nextAt: '2026-12-14T14:00:00.000Z',
	};

	it('draws a placeholder for the status row while one is coming', () => {
		const { container } = render(ShellHeader, { props: { reserveStatus: true } });
		const reserve = container.querySelector('[data-status-reserve]');
		expect(reserve).not.toBeNull();
		expect(reserve?.getAttribute('aria-hidden')).toBe('true');
		expect(container.querySelector('.status')).toBeNull();
	});

	it('drops the placeholder once the status is there, and has none by default', () => {
		const withStatus = render(ShellHeader, { props: { reserveStatus: true, status: STATUS } });
		expect(withStatus.container.querySelector('[data-status-reserve]')).toBeNull();
		expect(withStatus.container.querySelector('.status')).not.toBeNull();
		cleanup();
		const plain = render(ShellHeader);
		expect(plain.container.querySelector('[data-status-reserve]')).toBeNull();
	});

	it('gives the placeholder the folded times line\'s 44px on a phone, and no room on a wide screen', () => {
		const css = readFileSync(join(process.cwd(), 'src/lib/shell/ShellHeader.svelte'), 'utf8');
		expect(css).toMatch(/\.status-reserve\s*\{\s*display:\s*none;/);
		expect(css).toMatch(/\.status-reserve\s*\{\s*display:\s*block;\s*grid-area:\s*toggle;\s*min-height:\s*44px;/);
	});
});

describe('ShellHeader Refresh is the admin\'s (NEWS-445)', () => {
	const status = {
		version: 'test',
		signedIn: true,
		keysOn: true,
		running: false,
		runningSince: null,
		lastFetchAt: null,
		lastFetchOk: null,
		nextAt: null,
	};

	it('leaves Refresh out unless the caller says the reader may refresh', () => {
		render(ShellHeader, { props: { status } });
		expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
	});

	it('shows Refresh with canRefresh', () => {
		render(ShellHeader, { props: { status, canRefresh: true } });
		expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
	});
});

describe('ShellHeader Settings link (NEWS-460)', () => {
	it('links to Settings for a signed-in reader', () => {
		render(ShellHeader, { props: { signedIn: true } });
		const link = screen.getByRole('link', { name: 'Settings' });
		expect(link).toHaveAttribute('href', '/shell/settings');
		expect(link).not.toHaveAttribute('aria-current');
	});

	it('has no Settings link signed out', () => {
		render(ShellHeader, { props: {} });
		expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
	});

	it('marks the link as the current page on Settings', () => {
		render(ShellHeader, { props: { signedIn: true, current: 'settings' } });
		expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
	});

	it('is a 44px gear on a phone', () => {
		const source = readFileSync(join(import.meta.dirname, 'ShellHeader.svelte'), 'utf8');
		const phone = source.slice(source.indexOf('@media (max-width: 39.99rem)'));
		expect(phone).toMatch(/\.settings-link\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/);
	});
});

describe('ShellHeader Admin link (NEWS-463)', () => {
	it('links to Admin for the operator', () => {
		render(ShellHeader, { props: { signedIn: true, showAdmin: true } });
		const link = screen.getByRole('link', { name: 'Admin' });
		expect(link).toHaveAttribute('href', '/shell/admin');
		expect(link).not.toHaveAttribute('aria-current');
	});

	it('marks the link as the current page on an admin page', () => {
		render(ShellHeader, { props: { signedIn: true, showAdmin: true, current: 'admin' } });
		expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('aria-current', 'page');
	});

	it('has no Admin link for a reader or signed out', () => {
		render(ShellHeader, { props: { signedIn: true } });
		expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull();
		cleanup();
		render(ShellHeader, { props: { showAdmin: true } });
		expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull();
	});

	it('is a 44px button on a phone', () => {
		const source = readFileSync(join(import.meta.dirname, 'ShellHeader.svelte'), 'utf8');
		const phone = source.slice(source.indexOf('@media (max-width: 39.99rem)'));
		expect(phone).toMatch(/\.admin-link\s*\{[^}]*min-height:\s*44px/);
	});
});
