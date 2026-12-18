import { afterEach, describe, expect, it, vi } from 'vitest';
import { readViewerAdmin } from './viewerAdmin';

afterEach(() => {
	vi.unstubAllGlobals();
});

function stubMe(status: number, body: unknown) {
	const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

describe('readViewerAdmin (NEWS-445)', () => {
	it('is true only when /api/me says admin: true', async () => {
		const fetchMock = stubMe(200, { ok: true, user: { id: 'u1' }, admin: true });
		expect(await readViewerAdmin()).toBe(true);
		expect(fetchMock).toHaveBeenCalledWith('/api/me', expect.objectContaining({ credentials: 'include' }));
	});

	it.each([
		['a reader', 200, { ok: true, user: { id: 'u2' }, admin: false }],
		['no admin field', 200, { ok: true, user: null }],
		['a truthy non-boolean', 200, { ok: true, admin: 'true' }],
		['signed out', 401, { ok: false, error: 'Unauthorized' }],
		['accounts unavailable', 503, { ok: false }],
	])('is false for %s', async (_name, status, body) => {
		stubMe(status, body);
		expect(await readViewerAdmin()).toBe(false);
	});

	it('is false when the read fails', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
		expect(await readViewerAdmin()).toBe(false);
	});

	it('shares one read between calls made together, and reads again after', async () => {
		const fetchMock = stubMe(200, { ok: true, admin: true });
		const [a, b] = await Promise.all([readViewerAdmin(), readViewerAdmin()]);
		expect([a, b]).toEqual([true, true]);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		await readViewerAdmin();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});
