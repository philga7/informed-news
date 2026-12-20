/**
 * NEWS-457: a reader who signed in leaves this hint in the browser, so that `/` still goes to
 * Home (and its own "can't reach" state) when the API is down. Only a hint: the session is the
 * server's. A 401 clears it, and it never replaces the check.
 */
export const SIGNED_IN_HINT_KEY = 'informed-news:signed-in';

export function readSignedInHint(): boolean {
	try {
		return window.localStorage.getItem(SIGNED_IN_HINT_KEY) === 'true';
	} catch {
		return false;
	}
}

export function writeSignedInHint(signedIn: boolean): void {
	try {
		if (signedIn) window.localStorage.setItem(SIGNED_IN_HINT_KEY, 'true');
		else window.localStorage.removeItem(SIGNED_IN_HINT_KEY);
	} catch {
		// Storage can be off; the hint is only a convenience.
	}
}
