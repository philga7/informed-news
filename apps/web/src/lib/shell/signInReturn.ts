/**
 * Return to the same page after signing in (NEWS-301). The signed-out story page
 * links to `/shell/sign-in?next=<path and query>`; the sign-in page follows `next`
 * only when it is a path on this site. Any page can use this (NEWS-344).
 */

export const SIGN_IN_PATH = '/shell/sign-in';
const HOME_PATH = '/shell';

/**
 * The path, query and fragment to go to after sign-in, or null when `next` is
 * missing or could leave the site: it must start with one `/`, hold no backslash
 * or control character, and resolve on `origin`. The sign-in page itself is refused.
 */
export function safeReturnPath(next: string | null, origin: string): string | null {
	if (next === null || !next.startsWith('/') || next.startsWith('//')) return null;
	if (next.includes('\\')) return null;
	for (let index = 0; index < next.length; index += 1) {
		const code = next.charCodeAt(index);
		if (code <= 0x1f || code === 0x7f) return null;
	}
	let url: URL;
	try {
		url = new URL(next, origin);
	} catch {
		return null;
	}
	if (url.origin !== new URL(origin).origin) return null;
	if (url.pathname.replace(/\/+$/, '').toLowerCase() === SIGN_IN_PATH) return null;
	const path = `${url.pathname}${url.search}${url.hash}`;
	// Clean-up collapses dot segments: `/.//x` becomes `//x`, which a browser reads as another host.
	if (path.startsWith('//') || path.startsWith('/\\')) return null;
	return path;
}

/** The sign-in link for a page at `returnTo` (its path and query). Home needs no `next`. */
export function signInHref(returnTo: string): string {
	const path = safeReturnPath(returnTo, 'http://site.invalid');
	if (path === null || path === HOME_PATH) return SIGN_IN_PATH;
	return `${SIGN_IN_PATH}?next=${encodeURIComponent(path)}`;
}

/**
 * The sign-in link for a "log in" hint on the page being viewed: after signing in the reader comes
 * back here. Outside a browser, or on a page that cannot be returned to, it is the bare sign-in page.
 */
export function signInHere(): string {
	if (typeof window === 'undefined') return SIGN_IN_PATH;
	const { pathname, search } = window.location;
	// The dashboard is at `/` as well as `/shell`: either needs no `next`.
	return pathname === '/' && search === '' ? SIGN_IN_PATH : signInHref(`${pathname}${search}`);
}
