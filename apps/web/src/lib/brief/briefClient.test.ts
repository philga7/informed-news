import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from './fetchMock';
import { loadBrief, parseBriefStatus, sharedHrefVisit } from './briefClient';

const missingHref = '/latest/world/99?shared=1';

describe('sharedHrefVisit', () => {
	it('clears the latch when the shared story is missing so the same href runs again', () => {
		const first = sharedHrefVisit(missingHref, '', false);
		expect(first).toEqual({ action: 'missing', latch: '' });
		if (first.action !== 'missing') return;
		// replaceState does not change page.url. The next click is a real navigation
		// of the same href, and an uncleared latch would skip it.
		const again = sharedHrefVisit(missingHref, first.latch, false);
		expect(again).toEqual({ action: 'missing', latch: '' });
	});

	it('keeps the latch when the story is found so a later stories update does not re-enter', () => {
		const href = '/latest/world/1?shared=1';
		const first = sharedHrefVisit(href, '', true);
		expect(first).toEqual({ action: 'found', latch: href });
		if (first.action !== 'found') return;
		expect(sharedHrefVisit(href, first.latch, true)).toEqual({ action: 'skip' });
	});
});

describe('parseBriefStatus', () => {
	it('reads the version and the sign-in, and ignores what an older server still sends', () => {
		expect(
			parseBriefStatus({ ok: true, version: '0.41.0', signedIn: true, keysOn: true, refresh: { running: false } }),
		).toEqual({ version: '0.41.0', signedIn: true });
	});

	it('treats missing fields as signed out, version unknown', () => {
		expect(parseBriefStatus({ ok: true })).toEqual({ version: 'unknown', signedIn: false });
		expect(parseBriefStatus(null)).toBeNull();
	});
});

describe('loadBrief status', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('signed out, reads the overview only: no request the server refuses (NEWS-365)', async () => {
		const urls: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: RequestInfo | URL) => {
				urls.push(String(input));
				return String(input) === '/api/brief/overview'
					? jsonResponse(200, { ok: true, version: '0.41.0', signedIn: false })
					: jsonResponse(401, { ok: false });
			}),
		);
		const loaded = await loadBrief();
		expect(urls).toEqual(['/api/brief/overview']);
		expect(loaded.stories).toEqual([]);
		expect(loaded.overview).toBeNull();
		expect(loaded.status).toMatchObject({ version: '0.41.0', signedIn: false });
	});

});
