import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// NEWS-423: the shell on Cloudflare is an assets-only Worker at news.informedcrew.com,
// built static against the API's public name. The VPS build stays adapter-node.
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (file) => readFileSync(join(root, file), 'utf8');

/** wrangler.jsonc without its // comments (no comment markers sit inside its strings). */
function readJsonc(file) {
	return JSON.parse(
		read(file)
			.split('\n')
			.map((line) => line.replace(/^\s*\/\/.*$/, ''))
			.join('\n'),
	);
}

describe('NEWS-423 shell on Cloudflare', () => {
	const wrangler = readJsonc('apps/web/wrangler.jsonc');

	it('is an assets-only Worker: no script, so no request runs Worker code', () => {
		assert.equal(wrangler.main, undefined);
		assert.equal(wrangler.assets.binding, undefined);
		assert.equal(wrangler.assets.run_worker_first, undefined);
		assert.equal(wrangler.assets.directory, './build-static');
	});

	it('serves index.html for every address that is not a file (deep links)', () => {
		assert.equal(wrangler.assets.not_found_handling, 'single-page-application');
	});

	it('is reachable only on its custom domain (no workers.dev, no preview URLs)', () => {
		assert.equal(wrangler.workers_dev, false);
		assert.equal(wrangler.preview_urls, false);
		assert.deepEqual(wrangler.routes, [{ pattern: 'news.informedcrew.com', custom_domain: true }]);
		assert.match(wrangler.compatibility_date, /^\d{4}-\d{2}-\d{2}$/);
	});

	it('builds static with the API public name, and the default build stays adapter-node', () => {
		const scripts = JSON.parse(read('apps/web/package.json')).scripts;
		assert.equal(scripts.build, 'vite build');
		assert.equal(scripts['build:static'], 'SHELL_TARGET=static vite build && node cloudflare/add-headers.mjs');
		assert.equal(scripts['build:cloudflare'], 'PUBLIC_API_BASE=https://news-api.informedcrew.com bun run build:static');
		assert.match(scripts['deploy:cloudflare'], /^bun run build:cloudflare && bunx wrangler@\d+\.\d+\.\d+ deploy$/);
		const svelteConfig = read('apps/web/svelte.config.js');
		assert.match(svelteConfig, /process\.env\.SHELL_TARGET\?\.trim\(\) \|\| 'node'/);
		assert.match(svelteConfig, /process\.env\.SHELL_STATIC_OUT\?\.trim\(\) \|\| 'build-static'/);
		assert.match(svelteConfig, /pages: staticOut, assets: staticOut, fallback: 'index\.html'/);
		// NEWS-430: only the static build gets the Content-Security-Policy.
		assert.match(
			svelteConfig,
			/\.\.\.\(target === 'static' \? \{ csp: \{ mode: 'hash', directives: shellCsp\(buildApiBase\(process\.env\)\) \} \} : \{\}\)/,
		);
		assert.match(read('Dockerfile'), /RUN bun install --frozen-lockfile && bun run build\n/);
	});

	it('sends the VPS shell\'s security headers, plus HSTS, and caches hashed files for a year', () => {
		const headers = read('apps/web/cloudflare/_headers');
		const block = (pattern) => {
			const start = headers.indexOf(`\n${pattern}\n`);
			assert.ok(start >= 0, `no ${pattern} block`);
			const rest = headers.slice(start + pattern.length + 2);
			return rest.slice(0, rest.search(/\n(?!  )|$/));
		};
		const all = block('/*');
		for (const line of [
			'X-Content-Type-Options: nosniff',
			'X-Frame-Options: DENY',
			"Content-Security-Policy: frame-ancestors 'none'",
			'Referrer-Policy: strict-origin-when-cross-origin',
			'Strict-Transport-Security: max-age=31536000',
		]) {
			assert.ok(all.includes(`  ${line}`), line);
		}
		assert.ok(block('/shell/_app/immutable/*').includes('  Cache-Control: public, max-age=31536000, immutable'));
		// Only the static build gets the file: nothing in static/ (served by the VPS build too).
		assert.equal(existsSync(join(root, 'apps/web/static/_headers')), false);
	});

	it('keeps the static build and Wrangler state out of git and the image', () => {
		for (const file of ['.gitignore', '.dockerignore']) {
			const lines = read(file).split('\n').map((line) => line.trim());
			assert.ok(lines.includes('apps/web/build-static'), `${file}: apps/web/build-static`);
			assert.ok(lines.includes('apps/web/.wrangler'), `${file}: apps/web/.wrangler`);
			assert.ok(lines.includes('apps/web/build-e2e-static'), `${file}: apps/web/build-e2e-static`);
		}
	});
});
