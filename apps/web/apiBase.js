// NEWS-423: where the shell sends its /api calls, fixed when the shell is built.
// Only the static build (SHELL_TARGET=static, for Cloudflare) reads PUBLIC_API_BASE, and it
// must be set there: a static shell has no API of its own. The default (VPS) build always
// keeps calls on its own origin, so a stray PUBLIC_API_BASE in a shell cannot change it.
// The value is an origin only, such as https://news-api.informedcrew.com; plain http is
// allowed only for localhost (the cross-origin e2e stack). Anything else stops the build.
// It is read from the process environment, not from an .env file.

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

/**
 * The base for this build: '' for the default build; the checked PUBLIC_API_BASE, which
 * must be set, for SHELL_TARGET=static.
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
export function buildApiBase(env) {
	if ((env.SHELL_TARGET?.trim() || 'node') !== 'static') return '';
	const base = resolveApiBase(env.PUBLIC_API_BASE);
	if (base === '') {
		throw new Error('SHELL_TARGET=static needs PUBLIC_API_BASE (the API origin); use bun run build:cloudflare');
	}
	return base;
}

/**
 * NEWS-430: the Content-Security-Policy for the static (Cloudflare) shell, as SvelteKit
 * `kit.csp.directives`. SvelteKit adds the hash of the inline start script to script-src
 * and writes the policy into index.html as a meta tag; frame-ancestors cannot go in a meta
 * tag, so it stays in cloudflare/_headers.
 * - connect-src: the shell's own origin and the API (fetch and the live stream).
 * - img-src https: any publisher's https images (Phil, Dec 15), ready for when the shell shows them.
 * - style-src 'unsafe-inline': app.html's style="display: contents" and any other style
 *   attribute (SvelteKit adds no style hashes while 'unsafe-inline' is present).
 * Cloudflare features that inject scripts (Rocket Loader, Web Analytics auto-injection,
 * Zaraz) would be blocked: keep them off for the shell's domain, or add their origins here.
 * @param {string} apiBase an origin from buildApiBase (must not be empty)
 */
export function shellCsp(apiBase) {
	if (apiBase === '') throw new Error('shellCsp needs the API origin');
	return {
		'default-src': ['self'],
		'script-src': ['self'],
		'style-src': ['self', 'unsafe-inline'],
		'connect-src': ['self', apiBase],
		'img-src': ['self', 'https:'],
		'font-src': ['self'],
		'base-uri': ['self'],
		'form-action': ['self'],
		'object-src': ['none'],
	};
}
