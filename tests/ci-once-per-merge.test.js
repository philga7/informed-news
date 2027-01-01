import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const ci = read('.github/workflows/ci.yml');
const release = read('.github/workflows/release.yml');
const review = read('.github/workflows/claude-review.yml');

function jobBlock(source, id) {
	const marker = `\n  ${id}:\n`;
	const start = source.indexOf(marker);
	assert.ok(start !== -1, `missing job ${id}`);
	const rest = source.slice(start + marker.length);
	const next = rest.search(/\n  [a-z][a-z0-9_-]*:\n/);
	return next === -1 ? rest : rest.slice(0, next);
}

describe('NEWS-475 the tests run once per merge', () => {
	it('retires Pre-Release Validation; no workflow runs npm test except CI', () => {
		assert.equal(existsSync(join(root, '.github/workflows/pre-release-validate.yml')), false);
		for (const file of readdirSync(join(root, '.github/workflows'))) {
			const text = read(`.github/workflows/${file}`);
			assert.doesNotMatch(text, /pre-release-validate/, file);
			if (file !== 'ci.yml' && file !== 'claude.yml') {
				assert.doesNotMatch(text, /run: npm test\b/, file);
			}
		}
	});

	it('builds no _legacy app in any workflow', () => {
		for (const file of readdirSync(join(root, '.github/workflows'))) {
			assert.doesNotMatch(read(`.github/workflows/${file}`), /_legacy/, file);
		}
	});

	it('Release follows a green CI run for a push to main and checks out the tested commit', () => {
		const on = release.slice(release.indexOf('\non:\n'), release.indexOf('\nconcurrency:'));
		assert.match(on, /\n {2}workflow_run:\n {4}workflows: \[CI\]\n {4}types: \[completed\]\n {4}branches: \[main\]\n/);
		assert.doesNotMatch(on, /\n {2}push:|pull_request/);
		const job = jobBlock(release, 'release');
		assert.match(job, /github\.event\.workflow_run\.conclusion == 'success'/);
		assert.match(job, /github\.event\.workflow_run\.event == 'push'/);
		assert.match(job, /github\.event\.workflow_run\.head_branch == 'main'/);
		assert.match(job, /ref: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
		assert.match(job, /fetch-depth: 0/);
		assert.match(job, /ssh-key: \$\{\{ secrets\.RELEASE_DEPLOY_KEY \}\}/);
		assert.match(job, /run: npx semantic-release/);
		assert.doesNotMatch(job, /\n {4}needs:/);
		assert.match(release, /concurrency:\n {2}group: release\n {2}cancel-in-progress: false\n/);
		assert.match(release, /\npermissions:\n {2}contents: read\n/);
	});

	it('keeps the required check name on a gate that needs every CI job', () => {
		const gate = jobBlock(ci, 'gate');
		assert.match(gate, /^ {4}name: MVP build & typecheck$/m);
		assert.match(gate, /\n {4}needs: \[shell, shell-unit, server, container\]\n/);
		assert.match(gate, /\n {4}if: always\(\)\n/);
		assert.doesNotMatch(gate, /if: \$\{\{ !cancelled\(\) \}\}/);
		assert.match(gate, /needs\.\*\.result/);
		assert.match(gate, /"\$result" != "success"/);
		assert.equal([...ci.matchAll(/name: MVP build & typecheck/g)].length, 1);
	});

	it('turns the gate red when either unit test run fails (NEWS-548)', () => {
		const unit = jobBlock(ci, 'shell-unit');
		// Nothing may skip the tests or let a failure pass as success.
		assert.doesNotMatch(unit, /continue-on-error|\bif:|\|\|/);
		assert.match(unit, /\n {4}strategy:\n {6}fail-fast: false\n {6}matrix:\n {8}days: \[0, 366\]\n/);
		assert.match(
			unit,
			/- name: Shell unit tests\n {8}working-directory: apps\/web\n {8}env:\n {10}TEST_CLOCK_OFFSET_DAYS: \$\{\{ matrix\.days \}\}\n {8}run: bun run test:unit\n/,
		);
		assert.equal([...ci.matchAll(/run: bun run test:unit\b/g)].length, 1);
		// A matrix job reports failure when one of its runs fails. Run the gate's own script on that.
		const script = jobBlock(ci, 'gate').split('\n        run: |\n')[1];
		assert.ok(script, 'the gate has no script');
		const gate = (results) => spawnSync('bash', ['-e', '-c', script], { env: { ...process.env, RESULTS: results } }).status;
		assert.equal(gate('success success success success'), 0);
		for (const bad of ['failure', 'cancelled', 'skipped']) {
			assert.equal(gate(`success ${bad} success success`), 1, bad);
		}
	});

	it('installs only Node, Bun and the shell for the unit tests (NEWS-548)', () => {
		const unit = jobBlock(ci, 'shell-unit');
		assert.match(unit, /uses: actions\/setup-node@v7\n {8}with:\n {10}node-version: '22'\n/);
		assert.match(unit, /run: bun install --frozen-lockfile --cwd apps\/web\n/);
		assert.match(unit, /path: ~\/\.bun\/install\/cache\n\s+key: bun-\$\{\{ runner\.os \}\}-\$\{\{ hashFiles\('apps\/web\/bun\.lock'\) \}\}/);
		// The npm cache step fails a job that installed nothing with npm.
		assert.doesNotMatch(unit, /cache: 'npm'|npm ci|services:/);
	});

	it('runs the shell and server work in separate jobs, Postgres only for the server', () => {
		const shell = jobBlock(ci, 'shell');
		const server = jobBlock(ci, 'server');
		assert.doesNotMatch(shell, /services:|postgres/);
		assert.doesNotMatch(shell, /test:unit|Shell unit tests/, 'the unit tests have their own job (NEWS-548)');
		for (const step of ['Shell check', 'Build shell', 'Test shell build']) {
			assert.match(shell, new RegExp(`- name: ${step}\\n`), step);
		}
		assert.match(server, /services:\n\s+postgres:/);
		for (const step of ['Typecheck', 'Typecheck e2e', 'Test', 'Provenance tests']) {
			assert.match(server, new RegExp(`- name: ${step}\\n`), step);
		}
		const container = jobBlock(ci, 'container');
		assert.match(container, /- name: Build container image\n/);
		assert.doesNotMatch(container, /\n {4}if:/, 'the push condition stays on the steps');
	});

	it('cancels superseded pull request runs but never a run on main', () => {
		assert.match(
			ci,
			/\nconcurrency:\n {2}group: ci-\$\{\{ github\.event\.pull_request\.number \|\| github\.sha \}\}\n {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}\n/,
		);
		assert.match(
			review,
			/\nconcurrency:\n {2}group: claude-review-\$\{\{ github\.event\.pull_request\.number \}\}\n {2}cancel-in-progress: true\n/,
		);
	});

	it('caches both npm lockfiles and Bun packages, and installs psql only when missing', () => {
		const shell = jobBlock(ci, 'shell');
		assert.ok(shell.indexOf('run: npm ci\n') !== -1 && shell.indexOf('run: npm ci\n') < shell.indexOf('- name: Shell check'), 'root install before Shell check');
		assert.match(shell, /cache-dependency-path: \|\n\s+package-lock\.json\n\s+mvp\/server\/package-lock\.json\n/);
		assert.match(jobBlock(ci, 'server'), /cache-dependency-path: \|\n\s+package-lock\.json\n\s+mvp\/server\/package-lock\.json\n/);
		assert.match(jobBlock(ci, 'shell'), /path: ~\/\.bun\/install\/cache\n\s+key: bun-\$\{\{ runner\.os \}\}-\$\{\{ hashFiles\('apps\/web\/bun\.lock'\) \}\}/);
		assert.match(ci, /if command -v psql >\/dev\/null 2>&1; then/);
	});

	it('skips disk syncs only on the throwaway test Postgres, before the tests, and nowhere else', () => {
		const server = jobBlock(ci, 'server');
		const off = server.indexOf('ALTER SYSTEM SET fsync = off');
		assert.ok(off !== -1 && off < server.indexOf('run: npm test\n'), 'fsync off before npm test');
		assert.match(server, /pg_reload_conf\(\)/);
		assert.match(server, /pg_isready -h 127\.0\.0\.1 /, 'healthy only once Postgres answers over TCP');
		// On live or QA a crash would lose data.
		const elsewhere = [
			...readdirSync(root).filter((name) => /^compose.*\.yaml$/.test(name)),
			'mvp/server/src/store/postgres/schema.sql',
		];
		for (const file of elsewhere) assert.doesNotMatch(read(file), /fsync|full_page_writes/i, file);
	});

	it('hashes test passwords at the lowest bcrypt cost through a preload the server never loads', () => {
		const { scripts } = JSON.parse(read('mvp/server/package.json'));
		const preload = './src/testing/fastBcrypt.ts';
		for (const [name, command] of Object.entries(scripts)) {
			assert.equal(command.includes(`--import ${preload}`), name === 'test', name);
		}
		assert.match(read('mvp/server/tsconfig.build.json'), /"src\/testing\/fastBcrypt\.ts"/, 'left out of the build');
	});
});
