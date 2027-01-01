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

	it('typechecks, runs server and provenance tests, and the shell steps', () => {
		assert.match(ci, /npm run typecheck/);
		assert.match(ci, /npm test\b/);
		assert.match(ci, /- name: Provenance tests\n\s+run: npm run test:repo\n/);
		assert.equal(ci.includes('test:kite'), false);
		assert.equal(ci.includes('Kite provenance'), false);
		assert.match(ci, /- name: Install shell\n/);
		assert.match(ci, /- name: Shell check\n/);
		assert.match(ci, /- name: Build shell\n/);
		assert.match(ci, /- name: Shell unit tests\n/);
		// NEWS-548: the unit tests also run a year ahead.
		assert.match(ci, /TEST_CLOCK_OFFSET_DAYS: \$\{\{ matrix\.days \}\}/);
		assert.match(ci, /- name: Test shell build\n/);
		assert.doesNotMatch(ci, /_legacy\/mvp-web/);
		for (const needle of [
			'Install Kite',
			'Kite unit tests',
			'Kite check',
			'Product-path build (Kite)',
			'working-directory: apps/kite',
			'--cwd apps/kite',
		]) {
			assert.equal(ci.includes(needle), false, `CI must not include ${JSON.stringify(needle)}`);
		}
		assert.doesNotMatch(ci, /apps\/kite/);
	});

	it('typechecks e2e after the server typecheck and leaves Playwright e2e local', () => {
		const serverTypecheck = ci.indexOf('npm run typecheck\n');
		const e2eTypecheck = ci.indexOf('npm run typecheck:e2e');
		assert.ok(serverTypecheck !== -1, 'server Typecheck step is missing');
		assert.ok(e2eTypecheck !== -1, 'Typecheck e2e step is missing');
		assert.ok(
			serverTypecheck < e2eTypecheck,
			'Typecheck e2e must run after the server Typecheck step',
		);
		// The local-stay comment names `npm run test:e2e`. The rest of the workflow must not.
		const withoutLocalNote = ci.replace(
			/# Playwright e2e stays local \(`npm run test:e2e`\) until the hermetic\n/,
			'',
		);
		assert.equal(withoutLocalNote.includes('test:e2e'), false);
		assert.equal(ci.includes('test:kite'), false);
		assert.equal(ci.includes('playwright test'), false);
		assert.match(ci, /Playwright e2e stays local/);
	});

	it('names the repo and e2e scripts without Kite', () => {
		const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
		assert.equal(pkg.scripts['test:kite'], undefined);
		assert.equal(pkg.scripts['test:e2e:kite'], undefined);
		assert.match(pkg.scripts['test:repo'], /^node --test /);
		assert.equal(pkg.scripts['test:e2e'], 'playwright test e2e');

		const claude = readFileSync(join(root, '.github/workflows/claude.yml'), 'utf8');
		assert.match(claude, /Bash\(npm run test:repo\)/);
		assert.match(claude, /Bash\(npm run test:repo:\*\)/);
		assert.equal(claude.includes('test:kite'), false);
	});

	it('installs root, mvp/server, and the shell with lockfiles', () => {
		assert.match(ci, /npm ci\b/);
		assert.match(ci, /npm ci --prefix mvp\/server/);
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
