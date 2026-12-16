import adapterNode from '@sveltejs/adapter-node';
import adapterStatic from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { buildApiBase, shellCsp } from './apiBase.js';

// NEWS-423: two builds of the same shell.
// - default (SHELL_TARGET unset or "node"): adapter-node, served by mvp/server on the VPS.
// - SHELL_TARGET=static: plain files in build-static/ for Cloudflare Workers Static Assets.
//   No page is prerendered; index.html is the SPA fallback that wrangler.jsonc serves for
//   every address that is not a file, so deep links and the /brief and /latest redirects
//   run in the browser.
const target = process.env.SHELL_TARGET?.trim() || 'node';
if (target !== 'node' && target !== 'static') {
	throw new Error(`SHELL_TARGET must be "node" or "static", got ${JSON.stringify(target)}`);
}
// The cross-origin e2e stack writes its own static build (a localhost API base) elsewhere,
// so it never leaves a test build in build-static/ for a deploy to pick up.
const staticOut = process.env.SHELL_STATIC_OUT?.trim() || 'build-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),
	kit: {
		adapter:
			target === 'static'
				? adapterStatic({ pages: staticOut, assets: staticOut, fallback: 'index.html', strict: true })
				: adapterNode(),
		appDir: 'shell/_app',
		// NEWS-430: the static build carries a Content-Security-Policy (index.html meta tag,
		// with the start script's hash); the VPS build is unchanged.
		...(target === 'static' ? { csp: { mode: 'hash', directives: shellCsp(buildApiBase(process.env)) } } : {}),
	},
};

export default config;
