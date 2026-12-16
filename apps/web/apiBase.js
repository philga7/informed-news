// NEWS-423: where the shell sends its /api calls, fixed when the shell is built.
// PUBLIC_API_BASE empty (or unset) keeps calls on the shell's own origin: the VPS
// build and the Vite dev proxy. Set, it is an origin only, such as
// https://news-api.informedcrew.com. Plain http is allowed only for localhost
// (the cross-origin e2e stack). Anything else stops the build.

/**
 * @param {string | undefined} raw
 * @returns {string} '' or an origin with no trailing slash
 */
export function resolveApiBase(raw) {
	const value = (raw ?? '').trim();
	if (value === '') return '';
	let url;
	try {
		url = new URL(value);
	} catch {
		throw new Error(`PUBLIC_API_BASE must be an origin such as https://news-api.example.com (got ${JSON.stringify(value)})`);
	}
	const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
		throw new Error(`PUBLIC_API_BASE must use https (http only for localhost), got ${JSON.stringify(value)}`);
	}
	if (url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
		throw new Error(`PUBLIC_API_BASE must be an origin only (no path, query or credentials), got ${JSON.stringify(value)}`);
	}
	return url.origin;
}
