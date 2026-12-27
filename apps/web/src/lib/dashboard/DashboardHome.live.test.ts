import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse, optedInSettings } from '$lib/brief/fetchMock';
import DashboardHome from './DashboardHome.svelte';
import { LIVE_BACKOFF_MS } from '$lib/shell/liveStream';

/** NEWS-384: live push on Home, with a stand-in EventSource. */

class FakeSource {
	static all: FakeSource[] = [];
	onopen: ((event: Event) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	closed = false;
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
	close(): void {
		this.closed = true;
	}
	emit(type: string, data: string): void {
		for (const listener of this.listeners.get(type) ?? []) listener(new MessageEvent(type, { data }));
	}
}

const latest = (): FakeSource => {
	const source = FakeSource.all.at(-1);
	if (!source) throw new Error('no stream opened');
	return source;
};

const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

const breaking = (id: string, minutes: number) => ({
	id,
	occurredAt: ago(minutes),
	headline: `Headline ${id}`,
	label: 'reported',
	sourceName: null,
	via: null,
	url: null,
	storyId: `story-${id}`,
	entryId: null,
	private: false,
});

function dashboard(items: ReturnType<typeof breaking>[], cfpNew = 0) {
	return {
		ok: true,
		developing: [],
		quiet: [],
		hidden: [],
		categories: [],
		trackers: { stories: [], weather: null },
		morning: { bluf: null, weather: null, market: null, osint: null },
		breaking: items,
		cfp: {
			items: Array.from({ length: cfpNew }, (_, i) => ({
				id: `c${i}`,
				roundupAt: ago(10 + i),
				title: `CFP ${i}`,
				url: null,
				topic: null,
				sourceName: null,
				status: null,
				new: true,
			})),
			newCount: cfpNew,
			readUpTo: null,
			footer: null,
		},
	};
}

const overview = {
	ok: true,
	fixture: true,
	version: '9.9.9',
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, last: null },
};

let restore: (() => void) | null = null;
let itemA = breaking('a', 30);
let served = dashboard([itemA]);
let meStatus = 200;
let calls: Array<{ url: string; method: string }> = [];

beforeEach(() => {
	FakeSource.all = [];
	itemA = breaking('a', 30);
	served = dashboard([itemA]);
	meStatus = 200;
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], shouldAdvanceTime: true });
	vi.stubGlobal('EventSource', FakeSource);
	const mock = installBriefFetchMock(({ url }) => {
		if (url === '/api/me') return meStatus === 200 ? jsonResponse(200, { ok: true, user: { id: 'u1' } }) : jsonResponse(401, { ok: false });
		if (url === '/api/me/settings') return optedInSettings();
		if (url === '/api/dashboard') return jsonResponse(200, served);
		if (url === '/api/brief/overview') return jsonResponse(200, overview);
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

const chip = () => document.querySelector<HTMLElement>('[data-header-slot="live"]');
const feedRows = () => [...document.querySelectorAll<HTMLElement>('[data-area="moving"] li')].map((row) => row.dataset.key);

async function ready(): Promise<void> {
	render(DashboardHome);
	await screen.findByRole('heading', { name: 'Stories · following first' });
	await vi.advanceTimersByTimeAsync(0);
}

describe('Home live push (NEWS-384)', () => {
	it('opens the stream once Home is ready, with credentials, and shows LIVE in the header slot', async () => {
		await ready();
		expect(FakeSource.all).toHaveLength(1);
		expect(latest().url).toBe('/api/stream');
		expect(latest().init?.withCredentials).toBe(true);
		latest().onopen?.(new Event('open'));
		await vi.advanceTimersByTimeAsync(0);
		expect(within(chip() as HTMLElement).getByRole('button', { name: 'Live updates: LIVE' })).toBeVisible();
	});

	it('opens no stream and shows no chip when signed out', async () => {
		meStatus = 401;
		render(DashboardHome);
		await screen.findByRole('link', { name: 'Sign in to see the dashboard' });
		expect(FakeSource.all).toHaveLength(0);
		expect(chip()?.textContent?.trim() ?? '').toBe('');
	});

	it('re-reads the dashboard on a change event and holds the new row behind "N new"', async () => {
		await ready();
		latest().onopen?.(new Event('open'));
		const reads = () => calls.filter((call) => call.url === '/api/dashboard').length;
		const before = reads();
		served = dashboard([breaking('new', 1), itemA], 2);
		latest().emit('change', '{"kinds":["breaking","cfp"]}');
		latest().emit('change', '{"kinds":["breaking"]}');
		await vi.advanceTimersByTimeAsync(300);
		// Two events close together make one read.
		expect(reads()).toBe(before + 1);
		expect(feedRows()).toEqual(['b:a']);
		// Counts update in place: CFP's +N shows, and the push wrote nothing (no read place moved).
		expect(screen.getByRole('heading', { name: /^CFP/ }).textContent).toMatch(/\+2/);
		expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
		await fireEvent.click(screen.getByRole('button', { name: 'Show 1 new row' }));
		expect(feedRows()).toEqual(['b:new', 'b:a']);
	});

	it('says OFF · AS OF after the retries give up, and the 5-minute re-check carries on', async () => {
		await ready();
		latest().onopen?.(new Event('open'));
		latest().onerror?.(new Event('error'));
		await vi.advanceTimersByTimeAsync(0);
		expect(chip()?.textContent).toMatch(/RECONNECTING…/);
		for (const wait of LIVE_BACKOFF_MS) {
			await vi.advanceTimersByTimeAsync(wait);
			latest().onerror?.(new Event('error'));
		}
		await vi.advanceTimersByTimeAsync(0);
		expect(chip()?.textContent).toMatch(/OFF · AS OF \d{1,2}:\d{2}/);
		const reads = calls.filter((call) => call.url === '/api/dashboard').length;
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(calls.filter((call) => call.url === '/api/dashboard').length).toBeGreaterThan(reads);
	});

	it('opens one line about the stream from the chip', async () => {
		await ready();
		latest().onopen?.(new Event('open'));
		await vi.advanceTimersByTimeAsync(0);
		const button = within(chip() as HTMLElement).getByRole('button');
		expect(button).toHaveAttribute('aria-expanded', 'false');
		await fireEvent.click(button);
		expect(button).toHaveAttribute('aria-expanded', 'true');
		expect(within(chip() as HTMLElement).getByRole('status').textContent).toMatch(
			/^Live updates: connected since .+\. Falls back to a check every 5 minutes\.$/,
		);
	});

	it('closes the stream when Home goes away', async () => {
		render(DashboardHome);
		await screen.findByRole('heading', { name: 'Stories · following first' });
		await vi.advanceTimersByTimeAsync(0);
		cleanup();
		expect(latest().closed).toBe(true);
	});
});

describe('Home live push with the 5-minute re-check (NEWS-384)', () => {
	it('holds new rows on a background re-check while live, instead of putting them in', async () => {
		await ready();
		latest().onopen?.(new Event('open'));
		served = dashboard([breaking('later', 1), itemA]);
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(feedRows()).toEqual(['b:a']);
		expect(screen.getByRole('button', { name: 'Show 1 new row' })).toBeVisible();
	});

	it('puts new rows straight in on a re-check while the stream is off', async () => {
		await ready();
		latest().onopen?.(new Event('open'));
		latest().onerror?.(new Event('error'));
		for (const wait of LIVE_BACKOFF_MS) {
			await vi.advanceTimersByTimeAsync(wait);
			latest().onerror?.(new Event('error'));
		}
		await vi.advanceTimersByTimeAsync(0);
		served = dashboard([breaking('later', 1), itemA]);
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(feedRows()).toEqual(['b:later', 'b:a']);
		expect(screen.queryByRole('button', { name: /^Show \d+ new row/ })).not.toBeInTheDocument();
	});

	it('tries live again after a good re-check once the stream has given up', async () => {
		await ready();
		latest().onopen?.(new Event('open'));
		latest().onerror?.(new Event('error'));
		for (const wait of LIVE_BACKOFF_MS) {
			await vi.advanceTimersByTimeAsync(wait);
			latest().onerror?.(new Event('error'));
		}
		await vi.advanceTimersByTimeAsync(0);
		expect(chip()?.textContent).toMatch(/OFF/);
		const opened = FakeSource.all.length;
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(FakeSource.all.length).toBe(opened + 1);
		latest().onopen?.(new Event('open'));
		await vi.advanceTimersByTimeAsync(0);
		expect(within(chip() as HTMLElement).getByRole('button', { name: 'Live updates: LIVE' })).toBeVisible();
	});
});

describe('Yours/All after a live push (NEWS-459)', () => {
	it('switching to All after a push shows the other rows at once, not behind "N new"', async () => {
		const mine = breaking('mine', 20);
		const other = breaking('other', 10);
		const followedStory = {
			id: 'story-mine',
			title: 'Followed',
			role: 'hub',
			status: 'developing',
			nowSummary: null,
			latestEntryAt: ago(40),
			latestEntryPrecision: null,
			newCount: 1,
			readUpTo: null,
			categories: [],
			followState: 'follow',
			hubTitle: null,
			hubId: null,
			private: false,
		};
		served = { ...dashboard([mine, other]), developing: [followedStory] } as typeof served;
		await ready();
		latest().onopen?.(new Event('open'));
		expect(feedRows()).toEqual(['b:mine', 's:story-mine']);
		// A push that changes nothing still leaves the view marked as pushed.
		latest().emit('change', '{"kinds":["breaking"]}');
		await vi.advanceTimersByTimeAsync(300);
		const moving = document.querySelector<HTMLElement>('[data-area="moving"]');
		await fireEvent.click(within(moving as HTMLElement).getByRole('button', { name: 'All' }));
		expect(screen.queryByRole('button', { name: /Show \d+ new/ })).not.toBeInTheDocument();
		expect(feedRows()).toEqual(['b:other', 'b:mine', 's:story-mine']);
	});
});
