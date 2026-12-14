import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * NEWS-403: the server caches the shell fonts for a year as immutable, so a new font file under
 * the same name would never reach a returning browser. Replacing a font fails here until the
 * ?v= version in fonts.css and app.html is bumped and the hash below updated with it.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '1';
const FONTS = {
	'Geist-Variable.woff2': '3626eba547294501c8a4d662c7d9ea3b49734409a4c5a1ccf12fa86429b1687e',
	'GeistMono-Variable.woff2': '5d93ee62680bbec1abc5405c2658311f9396f6f9a821ef8551ec463887e600d4',
};

describe('NEWS-403 shell fonts are pinned to their cache version', () => {
	for (const [file, sha] of Object.entries(FONTS)) {
		it(`${file} matches the bytes cached as v=${VERSION}`, () => {
			const bytes = readFileSync(join(root, 'apps/web/static/shell/fonts', file));
			assert.equal(createHash('sha256').update(bytes).digest('hex'), sha);
		});

		it(`fonts.css and app.html both ask for ${file}?v=${VERSION}`, () => {
			const url = `/shell/fonts/${file}?v=${VERSION}`;
			for (const source of ['apps/web/src/lib/fonts.css', 'apps/web/src/app.html']) {
				const text = readFileSync(join(root, source), 'utf8');
				assert.ok(text.includes(url), `${source} should use ${url}`);
				assert.ok(!text.includes(`/shell/fonts/${file}'`) && !text.includes(`/shell/fonts/${file}"`), `${source} has an unversioned ${file}`);
			}
		});
	}
});
