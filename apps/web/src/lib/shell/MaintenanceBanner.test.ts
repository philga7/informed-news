import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MaintenanceBanner from './MaintenanceBanner.svelte';
import UnreachableNotice from './UnreachableNotice.svelte';
import { maintenance, MAINTENANCE_KEY, parseNotice, untilLabel } from './maintenance.svelte';

const NOW = new Date(2026, 11, 21, 18, 0);
const UNTIL = new Date(2026, 11, 21, 22, 30).toISOString();
const NOTICE = 'The news service will be down for maintenance 10:00–10:30 PM ET.';

let store: Record<string, string>;
let answer: () => Response;
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => answer());
const ok = (extra: Record<string, unknown> = {}) =>
	new Response(JSON.stringify({ status: 'ok', version: '1.0.0', ...extra }));
const settle = () => vi.advanceTimersByTimeAsync(0);
const banner = () => document.querySelector('[data-maintenance]');

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
	store = {};
	vi.mocked(localStorage.getItem).mockImplementation((key: string) => store[key] ?? null);
	vi.mocked(localStorage.setItem).mockImplementation((key: string, value: string) => void (store[key] = value));
	vi.mocked(localStorage.removeItem).mockImplementation((key: string) => void delete store[key]);
	fetchMock.mockClear();
	vi.stubGlobal('fetch', fetchMock);
	maintenance.record = null;
	answer = () => ok({ notice: NOTICE, until: UNTIL });
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.mocked(localStorage.getItem).mockReset();
	vi.mocked(localStorage.setItem).mockReset();
	vi.mocked(localStorage.removeItem).mockReset();
});

describe('the planned-maintenance banner (NEWS-462)', () => {
	it('shows the notice /healthz carries, and drops at its end time', async () => {
		render(MaintenanceBanner);
		await settle();
		expect(fetchMock.mock.calls[0][0]).toBe('/healthz');
		expect(banner()).toHaveTextContent(`PLANNED ${NOTICE}`);
		vi.setSystemTime(new Date(UNTIL));
		await vi.advanceTimersByTimeAsync(30_000);
		expect(banner()).toBeNull();
	});

	it('draws nothing without a notice, or when /healthz fails or is not the API', async () => {
		for (const next of [() => ok(), () => new Response('', { status: 503 }), () => new Response('<html>')]) {
			answer = next;
			const view = render(MaintenanceBanner);
			await settle();
			expect(banner()).toBeNull();
			view.unmount();
		}
	});

	it('Dismiss lasts across visits until the notice changes', async () => {
		const first = render(MaintenanceBanner);
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(banner()).toBeNull();
		first.unmount();

		maintenance.record = null;
		render(MaintenanceBanner);
		await settle();
		expect(banner()).toBeNull();

		answer = () => ok({ notice: 'Moved to Sunday.', until: UNTIL });
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(banner()).toHaveTextContent('Moved to Sunday.');
	});

	it('goes away when a later read has no notice', async () => {
		render(MaintenanceBanner);
		await settle();
		expect(banner()).not.toBeNull();
		answer = () => ok();
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(banner()).toBeNull();
		expect(store[MAINTENANCE_KEY]).toBeUndefined();
	});
});

describe('the unreachable state during planned maintenance (NEWS-462)', () => {
	const draw = (kind: 'unreachable' | 'server' = 'unreachable', place: 'home' | 'story' = 'home') =>
		render(UnreachableNotice, { props: { kind, place, tries: 1, onRetry: () => {} } });

	it('names the end time from the notice read before the service went away, dismissed or not', async () => {
		store[MAINTENANCE_KEY] = JSON.stringify({ notice: NOTICE, until: UNTIL, dismissed: true });
		draw();
		await settle();
		expect(document.querySelector('.body')).toHaveTextContent(
			`Planned maintenance until ${untilLabel(UNTIL, NOW)}. Your stories and read places are safe.`,
		);
		vi.setSystemTime(new Date(UNTIL));
		await vi.advanceTimersByTimeAsync(1000);
		expect(document.querySelector('.body')).toHaveTextContent('Try again in a minute or two.');
	});

	it('leaves "went wrong on our side" alone', async () => {
		store[MAINTENANCE_KEY] = JSON.stringify({ notice: NOTICE, until: UNTIL, dismissed: false });
		draw('server');
		await settle();
		expect(screen.queryByText(/Planned maintenance/)).not.toBeInTheDocument();
	});
});

describe('the notice', () => {
	it('needs its words and a real end time', () => {
		expect(parseNotice({ status: 'ok' })).toBeNull();
		expect(parseNotice({ notice: ' ', until: UNTIL })).toBeNull();
		expect(parseNotice({ notice: NOTICE })).toBeNull();
		expect(parseNotice({ notice: NOTICE, until: 'soon' })).toBeNull();
		expect(parseNotice({ notice: NOTICE, until: UNTIL })).toEqual({ notice: NOTICE, until: UNTIL });
	});

	it('gives the time today and adds the day on another date', () => {
		expect(untilLabel(UNTIL, NOW)).toMatch(/^10:30\sPM \S+$/);
		expect(untilLabel(UNTIL, new Date(2026, 11, 20, 18, 0))).toMatch(/^Mon, Dec 21, 10:30\sPM \S+$/);
	});
});
