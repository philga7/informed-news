import { isRedirect } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { legacyBriefTarget } from '$lib/topics/myTopics';

afterEach(() => vi.restoreAllMocks());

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
