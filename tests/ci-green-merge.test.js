import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
const skill = readFileSync(
	join(root, '.cursor/skills/news-ship-loop/SKILL.md'),
	'utf8',
);

describe('NEWS-103 require green CI before merge', () => {
	it('runs the merge gate on pull_request and push to main', () => {
		assert.match(ci, /pull_request:/);
		assert.match(ci, /push:/);
		assert.match(ci, /branches:\s*\n\s*-\s*main/);
		assert.doesNotMatch(ci, /secrets\./i);
		assert.doesNotMatch(ci, /\$\{\{\s*secrets\./);
	});

	it('checks, builds and tests the site, and runs the repo checks', () => {
		for (const [name, run] of [
			['Check', 'bun run check'],
			['Build', 'bun run build'],
			['Unit tests', 'bun run test:unit'],
		]) {
			assert.match(ci, new RegExp(`- name: ${name}\\n\\s+working-directory: apps/web\\n\\s+run: ${run}\\n`), name);
		}
		assert.match(ci, /- name: Repo checks\n\s+run: npm run test:repo\n/);
		const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
		assert.match(pkg.scripts['test:repo'], /^node --test /);
	});

	it('installs the root and the site with lockfiles', () => {
		assert.match(ci, /run: npm ci\n/);
		assert.match(ci, /bun-version:\s*'1\./);
		assert.match(ci, /bun install --frozen-lockfile --cwd apps\/web/);
	});

	it('ship-loop refuses merge when required checks are red or pending', () => {
		assert.match(skill, /gh pr checks/);
		assert.match(skill, /refuse merge on red\/pending/i);
		assert.match(skill, /only merge when required checks are green/i);
		assert.match(skill, /MVP build & typecheck/);
	});
});
