import { afterEach, describe, expect, it, vi } from 'vitest';
import { FEATURED } from './featuredStory.fixture';
import { isFeaturedStory, liveUpdatedText, loadFeaturedStory } from './featuredStory';

afterEach(() => {
	vi.restoreAllMocks();
});

describe('isFeaturedStory (the NEWS-486 answer)', () => {
	it('accepts the route answer', () => {
		expect(isFeaturedStory(FEATURED)).toBe(true);
		expect(isFeaturedStory({ ...FEATURED, cadence: null, nowSummary: null, firstEntryAt: null, firstEntryPrecision: null })).toBe(true);
	});

	it('refuses anything that is not that shape', () => {
		expect(isFeaturedStory(null)).toBe(false);
		expect(isFeaturedStory({ ...FEATURED, title: 3 })).toBe(false);
		expect(isFeaturedStory({ ...FEATURED, status: 'bogus' })).toBe(false);
		expect(isFeaturedStory({ ...FEATURED, entries: 'x' })).toBe(false);
		expect(isFeaturedStory({ ...FEATURED, entries: [{ ...FEATURED.entries[0], label: 'nope' }] })).toBe(false);
		expect(isFeaturedStory({ ...FEATURED, entries: [{ ...FEATURED.entries[0], precision: 'hour' }] })).toBe(false);
		expect(isFeaturedStory({ ...FEATURED, entries: [{ ...FEATURED.entries[0], sources: [{ outlet: 1, url: null }] }] })).toBe(false);
	});
});

describe('loadFeaturedStory', () => {
	it('reads /api/public/featured and returns the story on a 200', async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(FEATURED), { status: 200 }));
		expect(await loadFeaturedStory(fetchMock)).toEqual(FEATURED);
		expect(fetchMock).toHaveBeenCalledWith('/api/public/featured', { credentials: 'include', cache: 'no-store' });
	});

	it('returns null on a 204, a 429, a 503, a bad body and a network error', async () => {
		expect(await loadFeaturedStory(async () => new Response(null, { status: 204 }))).toBeNull();
		expect(await loadFeaturedStory(async () => new Response('{"error":"too many requests"}', { status: 429 }))).toBeNull();
		expect(await loadFeaturedStory(async () => new Response('{"error":"data unavailable"}', { status: 503 }))).toBeNull();
		expect(await loadFeaturedStory(async () => new Response('not json', { status: 200 }))).toBeNull();
		expect(await loadFeaturedStory(async () => new Response('{"id":"x"}', { status: 200 }))).toBeNull();
		expect(
			await loadFeaturedStory(async () => {
				throw new TypeError('Failed to fetch');
			}),
		).toBeNull();
	});
});

describe('liveUpdatedText (grill: "live · updated 2h ago", from the newest entry)', () => {
	const now = Date.parse('2026-12-20T15:00:00.000Z');

	it('counts from the newest of the entries', () => {
		expect(liveUpdatedText(FEATURED.entries, now)).toBe('live \u00B7 updated 2h ago');
		expect(liveUpdatedText([...FEATURED.entries].reverse(), now)).toBe('live \u00B7 updated 2h ago');
	});

	it('words minutes, hours and days', () => {
		const at = (iso: string) => [{ occurredAt: iso, precision: 'time' as const }];
		expect(liveUpdatedText(at('2026-12-20T14:59:40.000Z'), now)).toBe('live \u00B7 updated just now');
		expect(liveUpdatedText(at('2026-12-20T14:48:00.000Z'), now)).toBe('live \u00B7 updated 12m ago');
		expect(liveUpdatedText(at('2026-12-19T14:00:00.000Z'), now)).toBe('live \u00B7 updated 1d ago');
		expect(liveUpdatedText(at('2026-12-15T14:00:00.000Z'), now)).toBe('live \u00B7 updated 5d ago');
		// An entry dated a little ahead of the reader's clock is "just now", not a negative age.
		expect(liveUpdatedText(at('2026-12-20T15:03:00.000Z'), now)).toBe('live \u00B7 updated just now');
	});

	it('counts a day-only entry by its UTC date, with no hours', () => {
		const day = (iso: string) => [{ occurredAt: iso, precision: 'day' as const }];
		expect(liveUpdatedText(day('2026-12-20T00:00:00.000Z'), now)).toBe('live \u00B7 updated today');
		expect(liveUpdatedText(day('2026-12-19T00:00:00.000Z'), now)).toBe('live \u00B7 updated 1d ago');
		expect(liveUpdatedText(day('2026-12-17T00:00:00.000Z'), now)).toBe('live \u00B7 updated 3d ago');
	});

	it('says only "live" with no entries', () => {
		expect(liveUpdatedText([], now)).toBe('live');
	});
});
