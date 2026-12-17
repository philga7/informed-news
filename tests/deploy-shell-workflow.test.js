import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// NEWS-432: the public shell deploys from GitHub, built host-neutral, with only the last step on
// Cloudflare.
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (file) => readFileSync(join(root, file), 'utf8');
const workflow = read('.github/workflows/deploy-shell.yml');
// The workflow without its comment lines, for checks that comments may mention.
const code = (text) => text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');

function stepBlock(name) {
	const marker = `- name: ${name}`;
	const start = workflow.indexOf(marker);
	assert.ok(start !== -1, `missing ${name} step`);
	const next = workflow.indexOf('\n      - name:', start + marker.length);
	return next === -1 ? workflow.slice(start) : workflow.slice(start, next);
}

// NEWS-435: the shell follows live. It is never deployed by a release; it runs by hand (or by
// Grok Bot) after live is promoted, and a guard refuses any tag the live API does not run.
describe('NEWS-435 the shell deploys only to a version the live API runs', () => {
	const release = read('.github/workflows/release.yml');
	const at = (name) => workflow.indexOf(`- name: ${name}`);

	it('is not called by the release workflow, which cuts the tag and stops', () => {
		assert.doesNotMatch(code(release), /deploy-shell/);
	});

	it('runs only by hand, with a tag and a rollback switch that defaults to off', () => {
		const on = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\nconcurrency:'));
		assert.doesNotMatch(on, /workflow_call/);
		assert.doesNotMatch(workflow, /workflow_call/);
		assert.doesNotMatch(on, /push:|branches|pull_request|schedule/);
		assert.match(on, /\n {2}workflow_dispatch:\n {4}inputs:\n {6}tag:\n/);
		assert.match(on, /\n {6}rollback:\n[\s\S]*?type: boolean\n {8}default: false\n/);
		assert.match(workflow, /RELEASE_TAG: \$\{\{ inputs\.tag \}\}/);
	});

	it('reads the API address from the repo variable, for the guard and the build alike', () => {
		assert.match(workflow, /\n {6}PUBLIC_API_BASE: \$\{\{ vars\.PUBLIC_API_BASE \}\}\n/);
		assert.match(stepBlock('Check the API address'), /\^https:\/\//);
		// Not build:cloudflare, whose address is fixed in package.json.
		assert.match(stepBlock('Build the static shell'), /bun run --cwd apps\/web build:static\n/);
		assert.doesNotMatch(code(workflow), /news-api\.informedcrew\.com/);
	});

	it('checks the live version before the checkout and the build, skipped only by rollback', () => {
		const guard = stepBlock('Check that live runs this version');
		assert.ok(at('Check the API address') < at('Check that live runs this version'));
		assert.ok(at('Check that live runs this version') < at('Checkout the release'));
		assert.ok(at('Check that live runs this version') < at('Build the static shell'));
		assert.match(guard, /if: inputs\.rollback != true\n/);
		assert.match(guard, /"\$PUBLIC_API_BASE\/healthz"/);
		assert.match(guard, /curl -fsS --max-time \d+/);
		assert.match(guard, /live API is at \$live, not \$RELEASE_TAG: promote live first/);
		assert.match(guard, /exit 1/);
		// Only the guard and the rollback check look at rollback; no other step is skipped by it.
		const rollbackIfs = [...workflow.matchAll(/if: .*rollback.*/g)].map((m) => m[0]);
		assert.deepEqual(rollbackIfs, ['if: inputs.rollback != true', 'if: inputs.rollback == true']);
	});

	it('lets rollback skip the guard but never go past the version live reports', () => {
		const at = (name) => workflow.indexOf(`- name: ${name}`);
		const check = stepBlock('Check the rollback');
		assert.ok(at('Check the rollback') < at('Checkout the release'));
		assert.match(check, /if: inputs\.rollback == true\n/);
		assert.match(check, /"\$PUBLIC_API_BASE\/healthz"/);
		assert.match(check, /sort -V/);
		assert.match(check, /is newer than the live API[\s\S]*?exit 1/);
		// An unreadable API refuses (the shell would be built against it); no `|| true` on curl.
		assert.match(check, /if ! body="\$\(curl -fsS[^\n]*\)"; then\n[^\n]*Could not read[^\n]*\n\s*exit 1/);
		// So does a body that isn't JSON (a wrong origin answering 200); only JSON with no version passes.
		assert.match(check, /if ! have="\$\(jq -er [^\n]*\)"; then\n[^\n]*Could not parse[^\n]*\n\s*exit 1/);
		assert.doesNotMatch(check, /\|\| true/);
		assert.match(check, /guard was skipped[\s\S]*GITHUB_STEP_SUMMARY/);
	});

	it('checks the tag before checking it out, and the token before deploying', () => {
		assert.ok(at('Check the release tag') < at('Checkout the release'));
		assert.ok(at('Check the Cloudflare token') < at('Deploy to Cloudflare'));
		assert.match(stepBlock('Check the release tag'), /\^v\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/);
		const checkout = stepBlock('Checkout the release');
		assert.match(checkout, /ref: refs\/tags\/\$\{\{ env\.RELEASE_TAG \}\}/);
		assert.match(checkout, /persist-credentials: false/);
	});

	it('never puts an input or event value straight into a shell script', () => {
		for (const [, script] of workflow.matchAll(/run: \|?\n?([\s\S]*?)(?=\n {6}- name:|\n*$)/g)) {
			assert.doesNotMatch(script, /\$\{\{\s*(inputs|github\.event)/, script);
		}
	});

	it('runs one deploy at a time without cancelling one, with read-only repo access', () => {
		assert.match(workflow, /concurrency:\n {2}group: deploy-shell\n {2}cancel-in-progress: false\n/);
		assert.match(workflow, /\npermissions:\n {2}contents: read\n\njobs:/);
	});

	it('builds with the same Bun as CI and the Cloudflare build script', () => {
		const ciBun = /bun-version: '([^']+)'/.exec(read('.github/workflows/ci.yml'))?.[1];
		assert.ok(ciBun);
		assert.match(stepBlock('Setup Bun'), new RegExp(`bun-version: '${ciBun.replace(/\./g, '\\.')}'`));
		assert.match(stepBlock('Install shell dependencies'), /bun install --frozen-lockfile --cwd apps\/web/);
		assert.match(stepBlock('Keep the build'), /path: apps\/web\/build-static/);
	});

	it('deploys with the Wrangler pinned in package.json, only when the token is set', () => {
		const script = JSON.parse(read('apps/web/package.json')).scripts['deploy:cloudflare'];
		const pinned = /bunx (wrangler@\d+\.\d+\.\d+) deploy/.exec(script)?.[1];
		assert.ok(pinned, script);
		const deploy = stepBlock('Deploy to Cloudflare');
		assert.match(deploy, /if: steps\.token\.outputs\.configured == 'true'/);
		assert.ok(deploy.includes(`bunx ${pinned} deploy --tag "$RELEASE_TAG"`), deploy);
		assert.match(deploy, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
		assert.match(deploy, /CLOUDFLARE_ACCOUNT_ID: \$\{\{ vars\.CLOUDFLARE_ACCOUNT_ID \}\}/);
	});

	it('uses no secret but the Cloudflare token', () => {
		const secrets = [...workflow.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]);
		assert.deepEqual([...new Set(secrets)], ['CLOUDFLARE_API_TOKEN']);
	});
});
