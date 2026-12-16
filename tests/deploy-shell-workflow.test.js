import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// NEWS-432: the public shell deploys from GitHub on each release tag (or by hand with a tag to
// roll back), built host-neutral, with only the last step on Cloudflare.
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (file) => readFileSync(join(root, file), 'utf8');
const workflow = read('.github/workflows/deploy-shell.yml');

function stepBlock(name) {
	const marker = `- name: ${name}`;
	const start = workflow.indexOf(marker);
	assert.ok(start !== -1, `missing ${name} step`);
	const next = workflow.indexOf('\n      - name:', start + marker.length);
	return next === -1 ? workflow.slice(start) : workflow.slice(start, next);
}

describe('NEWS-432 deploy the shell on release', () => {
	it('runs on a release tag or by hand with a tag, never on a branch or pull request', () => {
		const on = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\nconcurrency:'));
		assert.match(on, /push:\n {4}tags:\n {6}- 'v\*\.\*\.\*'\n/);
		assert.match(on, /workflow_dispatch:\n {4}inputs:\n {6}tag:\n/);
		assert.doesNotMatch(on, /branches|pull_request/);
		assert.match(stepBlock('Check the release tag'), /\^v\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/);
		assert.match(stepBlock('Checkout the release'), /ref: refs\/tags\/\$\{\{ env\.RELEASE_TAG \}\}/);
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
		assert.match(stepBlock('Build the static shell'), /bun run --cwd apps\/web build:cloudflare/);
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
