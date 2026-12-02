import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

describe('NEWS-41 default npm run dev entry', () => {
	it('starts the shell with mvp/server, not Kite or the archived React feed', () => {
		const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
		const { dev, shell } = pkg.scripts;

		assert.match(dev, /npm run shell/);
		assert.match(dev, /npm run server/);
		assert.doesNotMatch(dev, /npm run kite/);
		assert.doesNotMatch(dev, /npm run web\b/);
		assert.doesNotMatch(dev, /mvp\/web/);
		assert.doesNotMatch(dev, /_legacy\/mvp-web/);
		assert.match(shell, /apps\/web/);
		assert.equal(pkg.scripts.kite, undefined);
		assert.equal(pkg.scripts.web, undefined);
		assert.equal(pkg.scripts['dev:mvp-web'], undefined);
		assert.equal(existsSync(join(root, 'apps/kite')), false);
	});

	it('documents the shell as the only UI in README and AGENTS.md', () => {
		const readme = readFileSync(join(root, 'README.md'), 'utf8');
		// Canonical path is AGENTS.md (Linux CI is case-sensitive).
		const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');

		assert.match(readme, /localhost:5173/);
		assert.match(readme, /Default:\*\* mvp\/server \+ shell UI/);
		assert.doesNotMatch(readme, /Default `npm run dev` is still the MVP UI/);
		assert.doesNotMatch(readme, /Default:\*\* mvp\/server \+ Kite UI/);

		assert.match(agents, /apps\/web/);
		assert.match(agents, /mvp\/server \+ shell/);
		assert.doesNotMatch(agents, /Primary architecture is the MVP/);
	});
});
