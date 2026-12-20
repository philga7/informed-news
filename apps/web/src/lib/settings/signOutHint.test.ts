import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { SIGNED_IN_HINT_KEY, readSignedInHint, writeSignedInHint } from '$lib/landing/signedInHint';
import { signOut } from './settingsClient';

/** NEWS-457 review: signing out clears the signed-in hint, so `/` never shows Home to the next visitor. */

function fakeStorage(): Storage {
	const map = new Map<string, string>();
	return {
		getItem: (key: string) => map.get(key) ?? null,
		setItem: (key: string, value: string) => void map.set(key, value),
		removeItem: (key: string) => void map.delete(key),
		clear: () => map.clear(),
		key: () => null,
		length: 0,
	} as Storage;
}

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;

beforeEach(() => {
	vi.stubGlobal('localStorage', fakeStorage());
	writeSignedInHint(true);
});
afterEach(() => {
	active?.restore();
	active = null;
	vi.unstubAllGlobals();
});

describe('sign out and the signed-in hint', () => {
	it('clears the hint once the server ends the session', async () => {
		active = installBriefFetchMock(() => jsonResponse(200, { ok: true }));
		expect(readSignedInHint()).toBe(true);
		expect(await signOut()).toBe(true);
		expect(window.localStorage.getItem(SIGNED_IN_HINT_KEY)).toBeNull();
	});

	it('keeps the hint when the sign out fails', async () => {
		active = installBriefFetchMock(() => jsonResponse(500, { ok: false }));
		expect(await signOut()).toBe(false);
		expect(readSignedInHint()).toBe(true);
	});
});
