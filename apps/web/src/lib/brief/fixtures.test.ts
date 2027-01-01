import { expect, it } from 'vitest';
import {
	briefCard,
	installBriefFetchMock,
	jsonResponse,
	lessLikeThisSavedBody,
	lessLikeThisUrl,
	removeSeedSavedBody,
	removeSeedUrl,
	storyForLessLikeThis,
} from '$lib/brief';
import type { RecordedBriefFetch } from '$lib/brief';

it('builds the less-like-this and remove-seed bodies', () => {
	expect(lessLikeThisSavedBody('Courts')).toEqual({
		ok: true,
		created: true,
		topic: { name: 'Courts' },
		topics: [],
	});
	expect(lessLikeThisSavedBody('Courts', false).created).toBe(false);
	expect(removeSeedSavedBody()).toEqual({ ok: true });
});

it('encodes a slash in less-like-this and remove-seed urls', () => {
	expect(lessLikeThisUrl('a/b')).toBe('/api/brief/stories/a%2Fb/less-like-this');
	expect(removeSeedUrl('a/b')).toBe('/api/brief/stories/a%2Fb/remove');
});

it('maps a brief card onto the less-like-this story shape', () => {
	expect(storyForLessLikeThis(briefCard())).toEqual({
		title: 'Royal row deepens',
		informed_publisher_domain: 'dailymail.co.uk',
	});
});

it('mocks fetch, records the call, and restores the original fetch', async () => {
	const { calls, restore } = installBriefFetchMock(() =>
		jsonResponse(200, { ok: true }),
	);
	try {
		const response = await fetch('/api/topics', { credentials: 'include' });
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/json');
		expect(await response.json()).toEqual({ ok: true });
		expect(calls).toEqual([
			{
				url: '/api/topics',
				method: 'GET',
				body: undefined,
				credentials: 'include',
			} satisfies RecordedBriefFetch,
		]);

		await fetch('/api/topics', {
			method: 'POST',
			body: JSON.stringify({ name: 'Courts' }),
		});
		expect(calls[1]).toEqual({
			url: '/api/topics',
			method: 'POST',
			body: { name: 'Courts' },
			credentials: undefined,
		});

		await fetch('/api/topics', { method: 'POST', body: new URLSearchParams('a=1') });
		expect(calls[2]).toEqual({
			url: '/api/topics',
			method: 'POST',
			body: undefined,
			credentials: undefined,
		});

		restore();
		await expect(fetch('/api/topics')).rejects.toThrow();
	} finally {
		restore();
	}
});
