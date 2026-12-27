import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SIGNED_IN_HINT_KEY } from '$lib/landing/signedInHint';
import { beginWrite, endWrite } from './pendingWrites';
import { watchSession } from './sessionRecheck';

/** NEWS-512: the one session check the reader pages share. */

type Answer = { resolve: (response: Response) => void; reject: (error: Error) => void };

let asked: { url: string; init: RequestInit | undefined; answer: Answer }[] = [];
let stop: (() => void) | null = null;

function setVisibility(state: DocumentVisibilityState): void {
	vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
	document.dispatchEvent(new Event('visibilitychange'));
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	asked = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(
			(url: string, init?: RequestInit) =>
				new Promise<Response>((resolve, reject) => asked.push({ url, init, answer: { resolve, reject } })),
		),
	);
});

afterEach(() => {
	stop?.();
	stop = null;
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('watchSession', () => {
	it('reads /api/me, uncached and with the cookie, only when the tab becomes visible', () => {
		stop = watchSession(vi.fn());
		expect(asked).toEqual([]);
		setVisibility('hidden');
		expect(asked).toEqual([]);
		setVisibility('visible');
		expect(asked.map(({ url, init }) => ({ url, init }))).toEqual([
			{ url: '/api/me', init: { credentials: 'include', cache: 'no-store' } },
		]);
	});

	it('reports a 401 and clears the signed-in hint', async () => {
		const removeItem = vi.spyOn(window.localStorage, 'removeItem');
		const onEnded = vi.fn();
		stop = watchSession(onEnded);
		setVisibility('visible');
		asked[0]?.answer.resolve(new Response(null, { status: 401 }));
		await settle();
		expect(onEnded).toHaveBeenCalledTimes(1);
		expect(removeItem).toHaveBeenCalledWith(SIGNED_IN_HINT_KEY);
	});

	it('reports nothing for any other answer, or none', async () => {
		const onEnded = vi.fn();
		stop = watchSession(onEnded);
		for (const status of [200, 403, 404, 429, 500, 502, 503, 504]) {
			setVisibility('visible');
			asked.at(-1)?.answer.resolve(new Response(null, { status }));
			await settle();
		}
		setVisibility('visible');
		asked.at(-1)?.answer.reject(new TypeError('Failed to fetch'));
		await settle();
		expect(onEnded).not.toHaveBeenCalled();
	});

	it('drops an older 401 that lands after a newer check has started (signed in again meanwhile)', async () => {
		const onEnded = vi.fn();
		stop = watchSession(onEnded);
		setVisibility('visible');
		setVisibility('hidden');
		setVisibility('visible');
		asked[1]?.answer.resolve(new Response('{}', { status: 200 }));
		await settle();
		asked[0]?.answer.resolve(new Response(null, { status: 401 }));
		await settle();
		expect(onEnded).not.toHaveBeenCalled();
	});

	it('skips the check while a write is out, and does not replay it (NEWS-374)', async () => {
		stop = watchSession(vi.fn());
		beginWrite();
		try {
			setVisibility('visible');
			expect(asked).toEqual([]);
		} finally {
			endWrite();
		}
		await settle();
		expect(asked).toEqual([]);
		setVisibility('visible');
		expect(asked).toHaveLength(1);
	});

	it('drops a 401 when a write began while the check was out (a password change ends the old session)', async () => {
		const onEnded = vi.fn();
		stop = watchSession(onEnded);
		setVisibility('visible');
		beginWrite();
		endWrite();
		asked[0]?.answer.resolve(new Response(null, { status: 401 }));
		await settle();
		expect(onEnded).not.toHaveBeenCalled();
		setVisibility('visible');
		asked[1]?.answer.resolve(new Response(null, { status: 401 }));
		await settle();
		expect(onEnded).toHaveBeenCalledTimes(1);
	});

	it('reports nothing after it is stopped', async () => {
		const onEnded = vi.fn();
		const end = watchSession(onEnded);
		setVisibility('visible');
		end();
		asked[0]?.answer.resolve(new Response(null, { status: 401 }));
		await settle();
		setVisibility('visible');
		expect(onEnded).not.toHaveBeenCalled();
		expect(asked).toHaveLength(1);
	});
});
