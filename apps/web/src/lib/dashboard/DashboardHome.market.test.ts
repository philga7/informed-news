import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse, optedInSettings } from '$lib/brief/fetchMock';
import DashboardHome from './DashboardHome.svelte';

/** NEWS-385: the Market sparklines on Home, read after mount. */

class FakeSource {
	static all: FakeSource[] = [];
	onopen: ((event: Event) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	listeners = new Map<string, Array<(event: MessageEvent) => void>>();
	constructor(
		readonly url: string,
		readonly init?: EventSourceInit,
	) {
		FakeSource.all.push(this);
	}
	addEventListener(type: string, listener: (event: MessageEvent) => void): void {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}
	close(): void {}
	emit(type: string, data: string): void {
		for (const listener of this.listeners.get(type) ?? []) listener(new MessageEvent(type, { data }));
	}
}

const marketItem = {
	id: 'grok:morning:market:2026-11-26',
	postedAt: new Date().toISOString(),
	body: 'Markets mixed.',
	link: null,
	data: {
		quotes: [
			{ label: 'S&P', value: 7520.93, changePct: -0.38 },
			{ label: 'Nasdaq', value: 23000, changePct: 0.74 },
			{ label: 'VIX', value: 18.65 },
		],
	},
};

function dashboard(market: typeof marketItem | null) {
	return {
		ok: true,
		developing: [],
		quiet: [],
		hidden: [],
		categories: [],
		trackers: { stories: [], weather: null },
		morning: { bluf: null, weather: null, market, osint: null },
		breaking: [],
		cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
	};
}

const series = {
	ok: true,
	limit: 7,
	days: ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'],
	quotes: [
		{ label: 'S&P', values: [7480, 7500, 7530, 7520.93] },
		{ label: 'Nasdaq', values: [22500, 22700, 22900, 23000] },
		{ label: 'VIX', values: [19, 18.9, 18.7, 18.65] },
	],
	enough: true,
};

const overview = {
	ok: true,
	fixture: true,
	version: '9.9.9',
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, last: null },
};

let restore: (() => void) | null = null;
let calls: Array<{ url: string; credentials?: RequestCredentials }> = [];
let seriesResponse: () => Response | Promise<Response>;
let served = dashboard(marketItem);
let meStatus = 200;

beforeEach(() => {
	FakeSource.all = [];
	served = dashboard(marketItem);
	meStatus = 200;
	seriesResponse = () => jsonResponse(200, series);
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], shouldAdvanceTime: true });
	vi.stubGlobal('EventSource', FakeSource);
	const mock = installBriefFetchMock(({ url }) => {
		if (url === '/api/me') return meStatus === 200 ? jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: true }) : jsonResponse(401, { ok: false });
		if (url === '/api/me/settings') return optedInSettings({ morning: true });
		if (url === '/api/dashboard') return jsonResponse(meStatus === 200 ? 200 : 401, served);
		if (url === '/api/brief/overview') return jsonResponse(200, overview);
		if (url.startsWith('/api/morning/market/series')) return seriesResponse();
		return jsonResponse(404, { ok: false });
	});
	calls = mock.calls;
	restore = () => {
		mock.restore();
		vi.unstubAllGlobals();
	};
});

afterEach(() => {
	cleanup();
	restore?.();
	restore = null;
	vi.useRealTimers();
});

const seriesCalls = () => calls.filter((call) => call.url.startsWith('/api/morning/market/series'));
const boxes = () => [...document.querySelectorAll<HTMLElement>('[data-spark-box]')];

async function ready(): Promise<void> {
	render(DashboardHome);
	await screen.findByRole('heading', { name: 'Stories · following first' });
	await vi.advanceTimersByTimeAsync(0);
}

function marketCard() {
	const heading = screen.getByRole('heading', { name: 'Market brief' });
	return within((heading.closest('section') ?? heading.parentElement) as HTMLElement);
}

describe('Market sparklines on Home (NEWS-385)', () => {
	it('reads the series once after the dashboard, signed in with credentials, and draws the lines', async () => {
		await ready();
		expect(seriesCalls()).toHaveLength(1);
		expect(seriesCalls()[0]?.url).toBe('/api/morning/market/series?days=7');
		expect(seriesCalls()[0]?.credentials).toBe('include');
		expect(await marketCard().findByRole('img', { name: 'S&P over the last 4 posted days' })).toBeVisible();
		expect(marketCard().getAllByRole('img')).toHaveLength(3);
	});

	it('keeps each line\'s box in place before the read lands and when it is slow', async () => {
		let release: (response: Response) => void = () => {};
		seriesResponse = () => new Promise<Response>((resolve) => (release = resolve));
		await ready();
		expect(boxes()).toHaveLength(3);
		expect(marketCard().queryByRole('img')).toBeNull();
		release(jsonResponse(200, series));
		await vi.advanceTimersByTimeAsync(0);
		expect(boxes()).toHaveLength(3);
		expect(await marketCard().findAllByRole('img')).toHaveLength(3);
	});

	it('a failed read leaves value only with no error text, and the box stays', async () => {
		seriesResponse = () => jsonResponse(503, { ok: false, error: 'data unavailable' });
		await ready();
		expect(marketCard().queryByRole('img')).toBeNull();
		expect(boxes()).toHaveLength(3);
		expect(marketCard().getByText('VIX 18.65')).toBeVisible();
		expect(document.body).not.toHaveTextContent(/data unavailable/i);
		cleanup();
		seriesResponse = () => Promise.reject(new TypeError('network'));
		await ready();
		expect(marketCard().queryByRole('img')).toBeNull();
		expect(marketCard().getByText('VIX 18.65')).toBeVisible();
	});

	it('an answer that is not the read leaves value only', async () => {
		seriesResponse = () => jsonResponse(200, { ok: true, days: 'x' });
		await ready();
		expect(marketCard().queryByRole('img')).toBeNull();
	});

	it('does not ask for the series when there is no Market card or when signed out', async () => {
		served = dashboard(null);
		await ready();
		expect(seriesCalls()).toHaveLength(0);
		cleanup();
		calls.length = 0;
		meStatus = 401;
		render(DashboardHome);
		await vi.advanceTimersByTimeAsync(10);
		expect(seriesCalls()).toHaveLength(0);
	});

	it('a push that names morning reads the series again; a push that does not, does not', async () => {
		await ready();
		FakeSource.all.at(-1)?.onopen?.(new Event('open'));
		await vi.advanceTimersByTimeAsync(0);
		expect(seriesCalls()).toHaveLength(1);
		FakeSource.all.at(-1)?.emit('change', '{"kinds":["breaking","cfp"]}');
		await vi.advanceTimersByTimeAsync(600);
		expect(seriesCalls()).toHaveLength(1);
		FakeSource.all.at(-1)?.emit('change', '{"kinds":["morning"]}');
		await vi.advanceTimersByTimeAsync(600);
		expect(seriesCalls()).toHaveLength(2);
	});

	it('a failed re-read keeps the lines already drawn', async () => {
		await ready();
		expect(await marketCard().findAllByRole('img')).toHaveLength(3);
		seriesResponse = () => jsonResponse(503, { ok: false });
		FakeSource.all.at(-1)?.onopen?.(new Event('open'));
		FakeSource.all.at(-1)?.emit('change', '{"kinds":["morning"]}');
		await vi.advanceTimersByTimeAsync(600);
		expect(seriesCalls()).toHaveLength(2);
		expect(marketCard().getAllByRole('img')).toHaveLength(3);
	});
});
