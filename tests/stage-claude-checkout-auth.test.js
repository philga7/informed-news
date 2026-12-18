import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const script = join(root, 'scripts/stage-claude-checkout-auth.mjs');
const token = 'ghs_stage_token_not_a_secret';

/**
 * `base` without git config passed through env vars (GIT_CONFIG_COUNT, GIT_CONFIG_KEY_n,
 * GIT_CONFIG_VALUE_n, GIT_CONFIG_PARAMETERS). A Claude cloud session sets an insteadOf rule that
 * way, which turns the SSH origin below into https (NEWS-473). Only the test repo's own config,
 * and what each test sets, applies.
 */
function withoutEnvGitConfig(base) {
	return Object.fromEntries(
		Object.entries(base).filter(([key]) => !/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/.test(key)),
	);
}

function git(cwd, args) {
	const result = spawnSync('git', args, {
		cwd,
		encoding: 'utf8',
		env: { ...withoutEnvGitConfig(process.env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
	});
	assert.equal(result.status, 0, `${args.join(' ')}\n${result.stderr}`);
	return result.stdout.trim();
}

function initRepo() {
	const dir = mkdtempSync(join(tmpdir(), 'stage-claude-auth-'));
	git(dir, ['init', '-b', 'main']);
	git(dir, ['remote', 'add', 'origin', 'https://github.com/philga7/informed-news.git']);
	return dir;
}

function run(cwd, env = {}, base = process.env) {
	return spawnSync('node', [script], {
		cwd,
		encoding: 'utf8',
		env: {
			...withoutEnvGitConfig(base),
			GIT_CONFIG_GLOBAL: '/dev/null',
			GIT_CONFIG_SYSTEM: '/dev/null',
			GITHUB_TOKEN: token,
			...env,
		},
	});
}

describe('NEWS-237 stage Claude checkout auth', () => {
	it('puts the workflow token on origin and leaves no extraheader', () => {
		const dir = initRepo();
		const result = run(dir);
		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stdout.includes(token), false);
		assert.equal(result.stderr.includes(token), false);
		const url = git(dir, ['remote', 'get-url', 'origin']);
		assert.equal(url, `https://x-access-token:${token}@github.com/philga7/informed-news.git`);
		const listed = git(dir, ['config', '--list', '--show-origin']);
		assert.equal(listed.toLowerCase().includes('extraheader'), false);
	});

	it('clears an includeIf.gitdir checkout header before stamping origin', () => {
		const dir = initRepo();
		const cred = join(dir, 'creds.config');
		git(dir, ['config', '--file', cred, 'http.https://github.com/.extraheader', 'AUTHORIZATION: basic dGVzdA==']);
		git(dir, ['config', '--local', `includeIf.gitdir:${dir}/.git.path`, cred]);
		git(dir, ['config', '--local', `includeIf.gitdir:${dir}/.git/worktrees/*.path`, cred]);
		const result = run(dir);
		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(cred, 'utf8').toLowerCase().includes('extraheader'), false);
		const listed = git(dir, ['config', '--list', '--show-origin']);
		assert.equal(listed.toLowerCase().includes('extraheader'), false);
		assert.equal(
			git(dir, ['remote', 'get-url', 'origin']),
			`https://x-access-token:${token}@github.com/philga7/informed-news.git`,
		);
	});

	it('refuses a missing token and a non-https origin without printing a token', () => {
		const missing = run(initRepo(), { GITHUB_TOKEN: '' });
		assert.notEqual(missing.status, 0);
		assert.match(missing.stderr, /GITHUB_TOKEN/);

		const ssh = initRepo();
		git(ssh, ['remote', 'set-url', 'origin', 'git@github.com:philga7/informed-news.git']);
		const refused = run(ssh);
		assert.notEqual(refused.status, 0);
		assert.equal(refused.stdout.includes(token), false);
		assert.equal(refused.stderr.includes(token), false);
		assert.equal(git(ssh, ['remote', 'get-url', 'origin']), 'git@github.com:philga7/informed-news.git');
	});

	it('ignores git config passed through env vars: an SSH origin is still refused (NEWS-473)', () => {
		// A Claude cloud session rewrites git@github.com: to https through GIT_CONFIG_COUNT/KEY/VALUE.
		const rewriting = {
			...process.env,
			GIT_CONFIG_COUNT: '1',
			GIT_CONFIG_KEY_0: 'url.https://github.com/.insteadOf',
			GIT_CONFIG_VALUE_0: 'git@github.com:',
			GIT_CONFIG_PARAMETERS: "'url.https://github.com/.insteadof'='ssh://git@github.com/'",
		};
		const ssh = initRepo();
		git(ssh, ['remote', 'set-url', 'origin', 'git@github.com:philga7/informed-news.git']);
		const refused = run(ssh, {}, rewriting);
		assert.notEqual(refused.status, 0);
		assert.equal(refused.stdout.includes(token), false);
		assert.equal(refused.stderr.includes(token), false);
		assert.equal(git(ssh, ['remote', 'get-url', 'origin']), 'git@github.com:philga7/informed-news.git');
	});
});
