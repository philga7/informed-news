import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { agoText, checkNow, readChecks, skipCheck, whenText } from './adminChecksClient';

afterEach(() => vi.unstubAllGlobals());

const WIRE = { id: 's1', title: 'Gaza stabilisation force', agentName: 'story-desk', lastCheckedAt: null, nextCheckAt: '2026-12-20T14:00:00.000Z', state: 'due' };

describe('readChecks (NEWS-401)', () => {
	it('reads the checks and their counts', async () => {
		const mock = installBriefFetchMock(() =>
			jsonResponse(200, { ok: true, counts: { missed: 0, late: 0, due: 1, upcoming: 0 }, checks: [WIRE, { nope: 1 }] }),
		);
		const read = await readChecks();
		expect(mock.calls[0]?.url).toBe('/api/admin/checks');
		expect(read).toEqual({ kind: 'ready', checks: [WIRE] });
	});

	it('answers signed-out on 401 and unavailable otherwise, never throwing', async () => {
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		expect(await readChecks()).toEqual({ kind: 'signed-out' });
		installBriefFetchMock(() => jsonResponse(404, { ok: false, error: 'not found' }));
		expect(await readChecks()).toEqual({ kind: 'unavailable' });
		vi.stubGlobal('fetch', () => Promise.reject(new Error('down')));
		expect(await readChecks()).toEqual({ kind: 'unavailable' });
	});
});

describe('checkNow and skipCheck (NEWS-401)', () => {
	it('post to the admin story routes NEWS-452 built', async () => {
		const mock = installBriefFetchMock(() => jsonResponse(200, { ok: true, story: {} }));
		expect(await checkNow('a/b')).toEqual({ kind: 'done' });
		expect(await skipCheck('s1')).toEqual({ kind: 'done' });
		expect(mock.calls.map((c) => [c.method, c.url, c.body])).toEqual([
			['POST', '/api/admin/stories/a%2Fb/check-now', {}],
			['POST', '/api/admin/stories/s1/skip', {}],
		]);
	});

	it('gives the server words on a refusal, and signed-out on 401', async () => {
		installBriefFetchMock(() => jsonResponse(409, { ok: false, error: 'the story is closed; an agent re-posts it open to check it again' }));
		expect(await checkNow('s1')).toEqual({ kind: 'refused', message: 'the story is closed; an agent re-posts it open to check it again' });
		installBriefFetchMock(() => jsonResponse(403, { ok: false, error: 'sign in with your email to change stories' }));
		expect(await skipCheck('s1')).toEqual({ kind: 'refused', message: 'sign in with your email to change stories' });
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		expect(await skipCheck('s1')).toEqual({ kind: 'signed-out' });
		vi.stubGlobal('fetch', () => Promise.reject(new Error('down')));
		expect(await checkNow('s1')).toEqual({ kind: 'refused', message: 'data unavailable' });
	});
});

describe('whenText and agoText (NEWS-401)', () => {
	const now = new Date(2026, 11, 20, 22, 30); // Sun Dec 20, 10:30 PM local
	it('shows today as a time, this week with the weekday, otherwise with the date', () => {
		expect(whenText(new Date(2026, 11, 20, 21, 0).toISOString(), now)).toBe('9:00 PM');
		expect(whenText(new Date(2026, 11, 18, 9, 0).toISOString(), now)).toBe('Fri 9:00 AM');
		expect(whenText(new Date(2026, 11, 22, 9, 0).toISOString(), now)).toBe('Tue 9:00 AM');
		expect(whenText(new Date(2026, 10, 2, 9, 0).toISOString(), now)).toBe('Nov 2, 9:00 AM');
		expect(whenText(null, now)).toBe('never');
		expect(whenText('nonsense', now)).toBe('never');
	});
	it('says how long ago, in minutes, hours and minutes, or hours', () => {
		const ago = (ms: number) => agoText(new Date(now.getTime() - ms).toISOString(), now);
		expect(ago(26 * 60_000)).toBe('26 m ago');
		expect(ago(86 * 60_000)).toBe('1 h 26 m ago');
		expect(ago(120 * 60_000)).toBe('2 h ago');
		expect(ago(37 * 3_600_000)).toBe('37 h ago');
		expect(ago(-60_000)).toBe('');
	});
});
