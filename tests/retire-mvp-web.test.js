import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

describe('NEWS-46 retire mvp/web', () => {
	it('archives the React feed under _legacy/mvp-web', () => {
		assert.equal(existsSync(join(root, 'mvp/web')), false);
		assert.equal(existsSync(join(root, '_legacy/mvp-web/package.json')), true);
		assert.equal(existsSync(join(root, '_legacy/mvp-web/README.md')), true);
		assert.equal(existsSync(join(root, 'mvp/server/package.json')), true);
	});

	it('removes mvp/web from default install/dev/typecheck scripts', () => {
		const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
		assert.match(pkg.scripts.dev, /npm run shell/);
		assert.match(pkg.scripts.dev, /npm run server/);
		assert.equal(pkg.scripts.web, undefined);
		assert.equal(pkg.scripts['dev:mvp-web'], undefined);
		assert.doesNotMatch(pkg.scripts['install:all'], /mvp\/web/);
		assert.doesNotMatch(pkg.scripts.typecheck, /mvp\/web/);
		assert.match(pkg.scripts.typecheck, /mvp\/server/);
		assert.match(pkg.scripts.build, /_legacy\/mvp-web/);
	});

	it('has no Vercel config: the shell is on Cloudflare (NEWS-423, NEWS-429)', () => {
		assert.equal(existsSync(join(root, 'vercel.json')), false);
	});

	it('documents archive in README and AGENTS.md', () => {
		const readme = readFileSync(join(root, 'README.md'), 'utf8');
		const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
		assert.match(readme, /_legacy\/mvp-web/);
		assert.doesNotMatch(readme, /Frozen UI \| `mvp\/web`/);
		assert.doesNotMatch(readme, /npm run dev:mvp-web/);
		assert.match(agents, /_legacy\/mvp-web/);
		assert.doesNotMatch(agents, /mvp\/web\/\s+# Frozen/);
		assert.doesNotMatch(agents, /npm run dev:mvp-web/);
	});
});
