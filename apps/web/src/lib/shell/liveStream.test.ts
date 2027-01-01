import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveStream, LIVE_BACKOFF_MS, type LiveState } from './liveStream';

/** A stand-in EventSource the test drives by hand. */
class FakeSource {
	static all: FakeSource[] = [];
	onopen: ((event: Event) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	closed = false;
	listeners = new Map<string, Array<(event: MessageEvent) => void>>();
	constructor(readonly url: string) {
		FakeSource.all.push(this);
	}
	addEventListener(type: string, listener: (event: MessageEvent) => void): void {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}
	close(): void {
		this.closed = true;
	}
	open(): void {
		this.onopen?.(new Event('open'));
	}
	fail(): void {
		this.onerror?.(new Event('error'));
	}
	emit(type: string, data: string): void {
		for (const listener of this.listeners.get(type) ?? []) listener(new MessageEvent(type, { data }));
	}
}

const latest = (): FakeSource => {
	const source = FakeSource.all.at(-1);
	if (!source) throw new Error('no source');
	return source;
};

let visibility: DocumentVisibilityState = 'visible';

function setup() {
	const states: LiveState[] = [];
	const changes: string[][] = [];
	const resyncs: number[] = [];
	const stream = createLiveStream({
		onState: (state) => states.push(state),
		onChange: (kinds) => changes.push(kinds),
		onResync: () => resyncs.push(Date.now()),
		createSource: (url) => new FakeSource(url),
	});
	return { stream, states, changes, resyncs };
}

function show(state: DocumentVisibilityState): void {
	visibility = state;
	document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
	FakeSource.all = [];
	visibility = 'visible';
	vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('live stream states (NEWS-384)', () => {
	it('opens /api/stream and goes live', () => {
		const { stream, states } = setup();
		stream.start();
		expect(latest().url).toBe('/api/stream');
		latest().open();
		expect(states).toEqual(['live']);
		stream.stop();
		expect(latest().closed).toBe(true);
	});

	it('passes on the kinds of a change event and ignores a bad one', () => {
		const { stream, changes } = setup();
		stream.start();
		latest().open();
		latest().emit('change', '{"kinds":["breaking","entry"]}');
		latest().emit('change', 'not json');
		latest().emit('change', '{"kinds":[]}');
		expect(changes).toEqual([['breaking', 'entry']]);
		stream.stop();
	});

	it('retries with backoff, then reads once when it comes back', async () => {
		const { stream, states, resyncs } = setup();
		stream.start();
		latest().open();
		latest().fail();
		expect(states.at(-1)).toBe('reconnecting');
		expect(FakeSource.all).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(LIVE_BACKOFF_MS[0] - 1);
		expect(FakeSource.all).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(FakeSource.all).toHaveLength(2);
		latest().fail();
		await vi.advanceTimersByTimeAsync(LIVE_BACKOFF_MS[1]);
		expect(FakeSource.all).toHaveLength(3);
		latest().open();
		expect(states.at(-1)).toBe('live');
		expect(resyncs).toHaveLength(1);
		stream.stop();
	});

	it('retries a first failed connect quietly, then says reconnecting', async () => {
		const { stream, states } = setup();
		stream.start();
		latest().fail();
		expect(states).toEqual([]);
		await vi.advanceTimersByTimeAsync(LIVE_BACKOFF_MS[0]);
		latest().fail();
		expect(states).toEqual(['reconnecting']);
		stream.stop();
	});

	it('is off after the retries give up, and tries again when the tab is shown', async () => {
		const { stream, states } = setup();
		stream.start();
		for (const wait of LIVE_BACKOFF_MS) {
			latest().fail();
			await vi.advanceTimersByTimeAsync(wait);
		}
		latest().fail();
		expect(states.at(-1)).toBe('off');
		const count = FakeSource.all.length;
		await vi.advanceTimersByTimeAsync(60_000);
		expect(FakeSource.all).toHaveLength(count);
		show('hidden');
		show('visible');
		expect(FakeSource.all).toHaveLength(count + 1);
		latest().open();
		expect(states.at(-1)).toBe('live');
		stream.stop();
	});

	it('tries again from off when the page asks, after a good read', async () => {
		const { stream, states } = setup();
		stream.start();
		latest().open();
		for (const wait of [0, ...LIVE_BACKOFF_MS]) {
			await vi.advanceTimersByTimeAsync(wait);
			latest().fail();
		}
		expect(states.at(-1)).toBe('off');
		const count = FakeSource.all.length;
		stream.retry();
		expect(FakeSource.all).toHaveLength(count + 1);
		latest().open();
		expect(states.at(-1)).toBe('live');
		// Not off: retry does nothing.
		stream.retry();
		expect(FakeSource.all).toHaveLength(count + 1);
		stream.stop();
	});

	it('closes while the tab is hidden (paused) and reconnects on return', () => {
		const { stream, states, resyncs } = setup();
		stream.start();
		latest().open();
		const first = latest();
		show('hidden');
		expect(first.closed).toBe(true);
		expect(states.at(-1)).toBe('paused');
		show('visible');
		expect(FakeSource.all).toHaveLength(2);
		latest().open();
		expect(states.at(-1)).toBe('live');
		// The header's tab-visible re-check reads on return; the stream does not read twice.
		expect(resyncs).toHaveLength(0);
		stream.stop();
	});

	it('starts paused in a hidden tab', () => {
		visibility = 'hidden';
		const { stream, states } = setup();
		stream.start();
		expect(FakeSource.all).toHaveLength(0);
		expect(states).toEqual(['paused']);
		stream.stop();
	});

	it("reconnects at once on the server's bye, staying live", () => {
		const { stream, states, resyncs } = setup();
		stream.start();
		latest().open();
		latest().emit('bye', '{}');
		expect(FakeSource.all[0]?.closed).toBe(true);
		expect(FakeSource.all).toHaveLength(2);
		latest().open();
		expect(states).toEqual(['live']);
		// One read for anything sent while it reconnected.
		expect(resyncs).toHaveLength(1);
		stream.stop();
	});

	it('does nothing after stop', async () => {
		const { stream, states } = setup();
		stream.start();
		latest().open();
		latest().fail();
		stream.stop();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(FakeSource.all).toHaveLength(1);
		show('visible');
		expect(FakeSource.all).toHaveLength(1);
		expect(states).toEqual(['live', 'reconnecting']);
	});
});
