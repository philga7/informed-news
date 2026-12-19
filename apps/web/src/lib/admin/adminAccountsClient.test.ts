import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import {
	accountsSummary,
	createUser,
	disableUser,
	enableUser,
	followsText,
	readUsers,
	resetPassword,
	shortDate,
	type AdminUser,
} from './adminAccountsClient';

afterEach(() => vi.unstubAllGlobals());

const WIRE = {
	id: 'u2',
	email: 'sam@example.com',
	displayName: 'Sam',
	createdAt: '2026-12-31T12:00:00.000Z',
	disabledAt: null,
	admin: false,
	follows: { stories: 3, topics: 1 },
	started: true,
};

const user = (over: Partial<AdminUser> = {}): AdminUser => ({
	id: 'u2',
	email: 'sam@example.com',
	displayName: 'Sam',
	createdAt: '2026-12-31T12:00:00.000Z',
	disabledAt: null,
	admin: false,
	followedStories: 3,
	started: true,
	...over,
});

describe('readUsers (NEWS-463)', () => {
	it('reads the list and flattens the follow counts', async () => {
		const mock = installBriefFetchMock(() => jsonResponse(200, { ok: true, users: [WIRE] }));
		const read = await readUsers();
		expect(read).toEqual({ kind: 'ready', users: [user()] });
		expect(mock.calls[0]?.url).toBe('/api/admin/users');
	});

	it.each([
		['a 404', 404, { ok: false, error: 'not found' }],
		['a 503', 503, { ok: false, error: 'data unavailable' }],
		['a body with no list', 200, { ok: true }],
	])('is unavailable for %s', async (_name, status, body) => {
		installBriefFetchMock(() => jsonResponse(status, body));
		expect(await readUsers()).toEqual({ kind: 'unavailable' });
	});

	it('is unavailable when the read fails', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
		expect(await readUsers()).toEqual({ kind: 'unavailable' });
	});
});

describe('account changes (NEWS-463)', () => {
	it('creates with { email, displayName } and returns the password once', async () => {
		const mock = installBriefFetchMock(() => jsonResponse(201, { ok: true, user: WIRE, password: 'rx-7Vq-Lm2-K9a' }));
		const result = await createUser('sam@example.com', 'Sam');
		expect(result).toEqual({ kind: 'done', user: user(), password: 'rx-7Vq-Lm2-K9a' });
		expect(mock.calls[0]).toMatchObject({ url: '/api/admin/users', method: 'POST' });
		expect(mock.calls[0]?.body).toEqual({ email: 'sam@example.com', displayName: 'Sam' });
	});

	it('shows the server words for a refusal, and data unavailable when there are none', async () => {
		installBriefFetchMock(() => jsonResponse(409, { ok: false, error: 'that email is taken' }));
		expect(await createUser('a@b.c', 'A')).toEqual({ kind: 'refused', message: 'that email is taken' });
		installBriefFetchMock(() => jsonResponse(500, 'oops'));
		expect(await createUser('a@b.c', 'A')).toEqual({ kind: 'refused', message: 'data unavailable' });
	});

	it('shows the 403 an MVP-password-only session gets, as the server words it', async () => {
		installBriefFetchMock(() => jsonResponse(403, { ok: false, error: 'sign in with your email to change accounts' }));
		expect(await disableUser('u2')).toEqual({ kind: 'refused', message: 'sign in with your email to change accounts' });
	});

	it('posts disable, enable and password to the account id', async () => {
		const mock = installBriefFetchMock(() => jsonResponse(200, { ok: true, user: WIRE, password: 'new-pass' }));
		await disableUser('u 2');
		await enableUser('u2');
		const reset = await resetPassword('u2');
		expect(mock.calls.map((call) => `${call.method} ${call.url}`)).toEqual([
			'POST /api/admin/users/u%202/disable',
			'POST /api/admin/users/u2/enable',
			'POST /api/admin/users/u2/password',
		]);
		expect(reset).toMatchObject({ kind: 'done', password: 'new-pass' });
	});

	it('answers a refusal when the call fails', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
		expect(await enableUser('u2')).toEqual({ kind: 'refused', message: 'data unavailable' });
	});
});

describe('page text (NEWS-463)', () => {
	it('counts accounts and active ones', () => {
		expect(accountsSummary([user(), user({ id: 'u3', disabledAt: '2026-12-02T00:00:00Z' })])).toBe('2 accounts · 1 active · invite only');
		expect(accountsSummary([user()])).toBe('1 account · 1 active · invite only');
	});

	it('words Follows as the drawing does', () => {
		expect(followsText(user({ followedStories: 9 }))).toBe('9 stories');
		expect(followsText(user({ followedStories: 1 }))).toBe('1 story');
		expect(followsText(user({ followedStories: 0, started: false }))).toBe('0 · not started');
		expect(followsText(user({ disabledAt: '2026-12-02T00:00:00Z' }))).toBe('—');
	});

	it('draws a short date, and nothing for a bad one', () => {
		expect(shortDate('2026-12-15T12:00:00.000Z')).toBe('Dec 15');
		expect(shortDate('nope')).toBe('');
	});
});

describe('401 means signed out (NEWS-463)', () => {
	it('reads a 401 as signed-out', async () => {
		installBriefFetchMock(() => jsonResponse(401, { ok: false, error: 'Unauthorized' }));
		expect(await readUsers()).toEqual({ kind: 'signed-out' });
	});

	it('reads a 401 on a change as signed-out', async () => {
		installBriefFetchMock(() => jsonResponse(401, { ok: false, error: 'Unauthorized' }));
		expect(await resetPassword('u2')).toEqual({ kind: 'signed-out' });
	});
});
