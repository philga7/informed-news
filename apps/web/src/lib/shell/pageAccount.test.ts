import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountOf, createPageAccount } from './pageAccount';

/** NEWS-527: whose page this is, compared with who is signed in now. */

afterEach(() => vi.unstubAllGlobals());

function stubReload() {
	const reload = vi.fn();
	vi.stubGlobal('location', { ...window.location, reload });
	return reload;
}

describe('accountOf', () => {
	it('is the account id, null for a password-only session, and undefined when the body does not say', () => {
		expect(accountOf({ ok: true, user: { id: 'u1', email: 'a@b.c' } })).toBe('u1');
		expect(accountOf({ ok: true, user: null })).toBeNull();
		for (const body of [null, 'x', {}, { ok: true }, { ok: true, user: {} }, { ok: true, user: { id: 7 } }, { ok: false, user: null }]) {
			expect(accountOf(body)).toBeUndefined();
		}
	});
});

describe('createPageAccount', () => {
	it.each([
		['another account', 'u1', 'u2'],
		['no account after one', 'u1', null],
		['an account after none', null, 'u1'],
	])('reloads the page once for %s', (_name, first, next) => {
		const reload = stubReload();
		const account = createPageAccount();
		expect(account.changed(first)).toBe(false);
		expect(account.changed(next)).toBe(true);
		expect(account.changed(next)).toBe(true);
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('changes nothing for the same account or an unknown one, and an unknown one does not set it', () => {
		const reload = stubReload();
		const account = createPageAccount();
		for (const seen of [undefined, 'u1', undefined, 'u1']) expect(account.changed(seen)).toBe(false);
		const none = createPageAccount();
		expect([none.changed(null), none.changed(null)]).toEqual([false, false]);
		expect(reload).not.toHaveBeenCalled();
	});
});
