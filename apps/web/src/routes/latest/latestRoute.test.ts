import { isRedirect } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadBrief } from '$lib/brief/briefClient';
import { jsonResponse } from '$lib/brief/fetchMock';
import { legacyBriefTarget } from '$lib/topics/myTopics';

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

/** The real Brief read against these answers, by address; anything else is refused (401). */
function server(answers: Record<string, () => Response>): void {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL) => answers[String(input)]?.() ?? jsonResponse(401, { ok: false })),
	);
}

const OVERVIEW = '/api/brief/overview';
const LATEST = '/api/batches/latest';
const signedInOverview = () => jsonResponse(200, { ok: true, signedIn: true, sections: [], quiet: [] });
const SIGN_IN_FIRST = '/shell/sign-in?next=%2Flatest%2Fworld%2F1';

describe('old Brief addresses (NEWS-312)', () => {
	const brief = async () => ({
		stories: [{ id: 'a' }, { id: 'b' }],
		overview: { sections: [{ topicId: 'iran', storyIds: ['b'], moreIds: [] }] },
	});

	it('/brief, /latest and /latest/<category> go to All topics without reading the Brief', async () => {
		const load = vi.fn(brief);
		for (const path of ['/brief', '/brief/', '/latest', '/latest/', '/latest/world']) {
			expect(await legacyBriefTarget(path, load)).toBe('/shell/topics');
		}
		expect(load).not.toHaveBeenCalled();
	});

	it('a shared story link goes to its topic page with the story open', async () => {
		expect(await legacyBriefTarget('/latest/world/1', brief)).toBe('/shell/topics/iran?story=b');
		expect(await legacyBriefTarget('/latest/world/0', brief)).toBe('/shell/topics');
	});

	it('a failed Brief read goes to All topics', async () => {
		expect(
			await legacyBriefTarget('/latest/world/1', async () => {
				throw new Error('down');
			}),
		).toBe('/shell/topics');
	});

	it('signed out, a story link goes to sign-in and keeps the link to come back to (NEWS-506)', async () => {
		server({ [OVERVIEW]: () => jsonResponse(200, { ok: true, version: '1.0.0', signedIn: false }) });
		expect(await legacyBriefTarget('/latest/world/1', loadBrief)).toBe(SIGN_IN_FIRST);
	});

	it('a refused Brief read (401) is signed out too (NEWS-506)', async () => {
		// The session ended between the overview and the rest of the read.
		server({ [OVERVIEW]: signedInOverview });
		expect(await legacyBriefTarget('/latest/world/1', loadBrief)).toBe(SIGN_IN_FIRST);
		// The overview could not be read, and the rest is refused.
		server({ [OVERVIEW]: () => jsonResponse(500, { ok: false }) });
		expect(await legacyBriefTarget('/latest/world/1', loadBrief)).toBe(SIGN_IN_FIRST);
		// Refused further down the read.
		server({ [OVERVIEW]: signedInOverview, [LATEST]: () => jsonResponse(200, { id: 'b1' }) });
		expect(await legacyBriefTarget('/latest/world/1', loadBrief)).toBe(SIGN_IN_FIRST);
	});

	it('a network failure or a 500 goes to All topics, not to sign-in (NEWS-506)', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new TypeError('offline');
			}),
		);
		expect(await legacyBriefTarget('/latest/world/1', loadBrief)).toBe('/shell/topics');
		const broken = () => jsonResponse(500, { ok: false });
		server({ [OVERVIEW]: broken, [LATEST]: broken });
		expect(await legacyBriefTarget('/latest/world/1', loadBrief)).toBe('/shell/topics');
		server({ [OVERVIEW]: signedInOverview, [LATEST]: broken });
		expect(await legacyBriefTarget('/latest/world/1', loadBrief)).toBe('/shell/topics');
	});

	it('signed out, the addresses that need no read still go to All topics (NEWS-506)', async () => {
		server({});
		for (const path of ['/brief', '/latest', '/latest/world']) {
			expect(await legacyBriefTarget(path, loadBrief)).toBe('/shell/topics');
		}
		expect(fetch).not.toHaveBeenCalled();
	});

	it('each old route uses the redirect load; only the story link runs in the browser', async () => {
		vi.doMock('$lib/brief/briefClient', () => ({ loadBrief: brief }));
		const { legacyBriefLoad } = await import('$lib/topics/legacyBriefLoad');
		try {
			await legacyBriefLoad({ url: new URL('http://x/latest/world/1?shared=1') });
			expect.unreachable();
		} catch (error) {
			expect(isRedirect(error)).toBe(true);
			expect((error as { location: string; status: number }).location).toBe('/shell/topics/iran?story=b');
			expect((error as { status: number }).status).toBe(307);
		}
		for (const route of ['../brief/+page', './+page', './[categoryId]/+page']) {
			const mod = (await import(/* @vite-ignore */ `${route}.ts`)) as { ssr?: boolean; load: unknown };
			expect(mod.ssr).toBeUndefined();
			expect(mod.load).toBe(legacyBriefLoad);
		}
		const story = (await import('./[categoryId]/[storyIndex]/+page')) as { ssr: boolean; load: unknown };
		expect(story.ssr).toBe(false);
		expect(story.load).toBe(legacyBriefLoad);
	});
});
