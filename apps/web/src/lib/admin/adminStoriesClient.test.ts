import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import {
	featureAction,
	filterStories,
	isViewOnly,
	parseStory,
	readStories,
	reassignStory,
	removeStory,
	reassignPreviewText,
	setVisibility,
	storyAction,
	whoSees,
	type AdminStory,
} from './adminStoriesClient';

afterEach(() => {
	vi.unstubAllGlobals();
});

const wireStory = (over: Record<string, unknown> = {}) => ({
	id: 's1',
	title: 'Story one',
	role: 'hub',
	hubId: null,
	status: 'developing',
	visibility: 'shared',
	owner: null,
	visibilitySetAt: null,
	featured: false,
	agent: { id: 'a1', name: 'story-desk' },
	readerWritten: false,
	branches: 0,
	entries: 3,
	followers: 2,
	lastCheckedAt: null,
	nextCheckAt: '2026-12-21T09:00:00.000Z',
	removed: null,
	...over,
});

const story = (over: Record<string, unknown> = {}): AdminStory => parseStory(wireStory(over))!;

describe('parseStory', () => {
	it('reads the NEWS-452 row', () => {
		expect(story()).toMatchObject({ id: 's1', title: 'Story one', visibility: 'shared', featured: false, followers: 2 });
		expect(story({ owner: { id: 'u1', displayName: 'Riley' }, visibility: 'private' }).owner).toEqual({ id: 'u1', displayName: 'Riley' });
		expect(story({ removed: { at: '2026-12-19T12:00:00.000Z', reason: 'dupe', by: null } }).removed).toEqual({
			at: '2026-12-19T12:00:00.000Z',
			reason: 'dupe',
		});
	});

	it('drops a row that is not a story', () => {
		expect(parseStory(null)).toBeNull();
		expect(parseStory({ id: 1 })).toBeNull();
		expect(parseStory(wireStory({ visibility: 'secret' }))).toBeNull();
	});
});

describe('readStories', () => {
	it('returns the rows and counts', async () => {
		const mock = installBriefFetchMock(() =>
			jsonResponse(200, { ok: true, counts: { public: 1, private: 0, closed: 0, removed: 0 }, stories: [wireStory(), { bad: true }] }),
		);
		const read = await readStories();
		expect(read).toMatchObject({ kind: 'ready', counts: { public: 1, private: 0, closed: 0, removed: 0 } });
		expect(read.kind === 'ready' && read.stories.map((s) => s.id)).toEqual(['s1']);
		expect(mock.calls[0]).toMatchObject({ url: '/api/admin/stories', method: 'GET' });
	});

	it('says signed out on a 401 and unavailable otherwise', async () => {
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		expect(await readStories()).toEqual({ kind: 'signed-out' });
		installBriefFetchMock(() => jsonResponse(503, { ok: false, error: 'data unavailable' }));
		expect(await readStories()).toEqual({ kind: 'unavailable' });
	});
});

describe('the story actions', () => {
	it('posts each action to its route with its body, and returns the row', async () => {
		const mock = installBriefFetchMock((call) => jsonResponse(200, { ok: true, story: wireStory({ featured: call.url.endsWith('/feature') }) }));
		const done = await storyAction('s 1', 'feature');
		expect(done).toMatchObject({ kind: 'done', story: { featured: true } });
		await storyAction('s1', 'unfeature');
		await storyAction('s1', 'check-now');
		await storyAction('s1', 'skip');
		await storyAction('s1', 'close', { summary: 'Over.' });
		await removeStory('s1', 'a duplicate');
		await setVisibility('s1', null);
		await setVisibility('s1', 'u1');
		expect(mock.calls.map((call) => [call.url, call.method, call.body])).toEqual([
			['/api/admin/stories/s%201/feature', 'POST', {}],
			['/api/admin/stories/s1/unfeature', 'POST', {}],
			['/api/admin/stories/s1/check-now', 'POST', {}],
			['/api/admin/stories/s1/skip', 'POST', {}],
			['/api/admin/stories/s1/close', 'POST', { summary: 'Over.' }],
			['/api/admin/stories/s1/remove', 'POST', { reason: 'a duplicate' }],
			['/api/admin/stories/s1/visibility', 'POST', { visibility: 'shared' }],
			['/api/admin/stories/s1/visibility', 'POST', { visibility: 'private', ownerUserId: 'u1' }],
		]);
	});

	it("passes on the server's refusal, a 401, and a network failure", async () => {
		installBriefFetchMock(() => jsonResponse(409, { ok: false, error: 'a private story cannot be featured' }));
		expect(await storyAction('s1', 'feature')).toEqual({ kind: 'refused', message: 'a private story cannot be featured' });
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		expect(await storyAction('s1', 'feature')).toEqual({ kind: 'signed-out' });
		installBriefFetchMock(() => {
			throw new TypeError('Failed to fetch');
		});
		expect(await storyAction('s1', 'feature')).toEqual({ kind: 'refused', message: 'data unavailable' });
	});

	it('reassigns with a dry run first, and reads what would move', async () => {
		const mock = installBriefFetchMock(() =>
			jsonResponse(200, {
				ok: true,
				result: 'reassigned',
				dryRun: true,
				from: { id: 'a1', name: 'story-desk' },
				to: { id: 'a2', name: 'claude-runner' },
				moved: [{ id: 's1' }, { id: 's1-b' }],
				skipped: [{ id: 's1-c' }],
				story: wireStory(),
			}),
		);
		const preview = await reassignStory('s1', 'claude-runner', true);
		expect(mock.calls[0]).toMatchObject({ url: '/api/admin/stories/s1/reassign', body: { to: 'claude-runner', dryRun: true } });
		expect(preview.kind === 'done' && preview.reassign).toEqual({ dryRun: true, from: 'story-desk', to: 'claude-runner', moved: 2, skipped: 1 });
		expect(preview.kind === 'done' && reassignPreviewText(preview.reassign!)).toBe(
			'From story-desk to claude-runner: moves 2 stories (this one and 1 branch), skips 1 branch.',
		);
	});

	it('says so when the story already belongs to that agent', async () => {
		installBriefFetchMock(() =>
			jsonResponse(200, { ok: true, result: 'already-owned', owner: { id: 'a1', name: 'story-desk' }, story: wireStory() }),
		);
		expect(await reassignStory('s1', 'story-desk', true)).toEqual({ kind: 'refused', message: 'It already belongs to story-desk.' });
	});
});

describe('filterStories (Public, Private, Closed, Removed, as the server counts them)', () => {
	const rows = [
		story({ id: 'pub' }),
		story({ id: 'priv', visibility: 'private', owner: { id: 'u1', displayName: 'Riley' } }),
		story({ id: 'closed', status: 'closed' }),
		story({ id: 'gone', removed: { at: '2026-12-19T12:00:00.000Z', reason: 'x', by: null } }),
	];
	it('splits them', () => {
		expect(filterStories(rows, 'public').map((s) => s.id)).toEqual(['pub', 'closed']);
		expect(filterStories(rows, 'private').map((s) => s.id)).toEqual(['priv']);
		expect(filterStories(rows, 'closed').map((s) => s.id)).toEqual(['closed']);
		expect(filterStories(rows, 'removed').map((s) => s.id)).toEqual(['gone']);
	});
});

describe('row rules', () => {
	it('names who sees it', () => {
		expect(whoSees(story())).toBe('Everyone');
		expect(whoSees(story({ visibility: 'private', owner: { id: 'u1', displayName: 'Riley' } }))).toBe('Only Riley');
	});

	it("makes a reader's own story and a removed story view-only", () => {
		expect(isViewOnly(story())).toBe(false);
		expect(isViewOnly(story({ readerWritten: true, visibility: 'private', owner: { id: 'u1', displayName: 'Riley' } }))).toBe(true);
		expect(isViewOnly(story({ removed: { at: '2026-12-19T12:00:00.000Z', reason: 'x', by: null } }))).toBe(true);
	});

	it('NEWS-488: Feature on landing, or Featured · Unfeature, and no Feature on a private or removed story', () => {
		expect(featureAction(story())).toEqual({ label: 'Feature on landing', action: 'feature' });
		expect(featureAction(story({ featured: true }))).toEqual({ label: 'Featured \u00B7 Unfeature', action: 'unfeature' });
		expect(featureAction(story({ status: 'closed' }))).toEqual({ label: 'Feature on landing', action: 'feature' });
		expect(featureAction(story({ visibility: 'private', owner: { id: 'u1', displayName: 'Riley' } }))).toBeNull();
		// Featured and then made private: Unfeature stays, so the mark can be cleared.
		expect(featureAction(story({ visibility: 'private', featured: true, owner: { id: 'u1', displayName: 'Riley' } }))).toEqual({
			label: 'Featured \u00B7 Unfeature',
			action: 'unfeature',
		});
		expect(featureAction(story({ featured: true, removed: { at: '2026-12-19T12:00:00.000Z', reason: 'x', by: null } }))).toBeNull();
		expect(featureAction(story({ removed: { at: '2026-12-19T12:00:00.000Z', reason: 'x', by: null } }))).toBeNull();
	});
});
