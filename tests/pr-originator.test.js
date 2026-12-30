import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveOriginator } from '../scripts/resolve-pr-originator.mjs';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

const base = { labels: [], branch: 'feat/news-1-x', actor: 'someone', headAuthor: 'Someone', commitAuthors: ['Someone'] };

function runCli(env) {
	return spawnSync(process.execPath, [join(root, 'scripts/resolve-pr-originator.mjs')], {
		env: { PATH: process.env.PATH, ...env },
		encoding: 'utf8',
	});
}

describe('pilot: resolve the PR originator label', () => {
	it('does nothing when an originator label is already set', () => {
		for (const label of ['builder-claude', 'builder-grok', 'phil']) {
			const r = resolveOriginator({ ...base, labels: ['bug', label], branch: 'grok/fix/x', actor: 'claude[bot]' });
			assert.equal(r.label, null, label);
			assert.equal(r.skip, true, label);
		}
	});

	it('takes the branch prefix first', () => {
		assert.equal(resolveOriginator({ ...base, branch: 'claude/pilot-x', actor: 'philga7' }).label, 'builder-claude');
		assert.equal(resolveOriginator({ ...base, branch: 'grok/fix/news-2-y', actor: 'philga7' }).label, 'builder-grok');
		assert.equal(resolveOriginator({ ...base, branch: 'phil/docs/z', actor: 'claude[bot]', headAuthor: 'Claude' }).label, 'phil');
	});

	it('falls back to the actor and the head commit author', () => {
		assert.equal(resolveOriginator({ ...base, actor: 'claude[bot]' }).label, 'builder-claude');
		assert.equal(resolveOriginator({ ...base, actor: 'philga7', headAuthor: 'Claude' }).label, 'builder-claude');
		assert.equal(resolveOriginator({ ...base, actor: 'cursor[bot]' }).label, 'builder-grok');
		assert.equal(resolveOriginator({ ...base, actor: 'InformedGrokBot' }).label, 'builder-grok');
		assert.equal(
			resolveOriginator({ ...base, actor: 'philga7', headAuthor: 'Phil', commitAuthors: ['Phil', 'Phil'] }).label,
			'phil',
		);
	});

	it('a Cursor or Grok actor wins over a Claude head commit', () => {
		assert.equal(resolveOriginator({ ...base, actor: 'cursor[bot]', headAuthor: 'Claude', commitAuthors: ['Claude'] }).label, 'builder-grok');
		assert.equal(resolveOriginator({ ...base, actor: 'InformedGrokBot', headAuthor: 'Claude' }).label, 'builder-grok');
	});

	it('the workflow reads the PR author, which is stable across pushes', () => {
		assert.match(read('.github/workflows/label-originator.yml'), /PR_ACTOR: \$\{\{ github\.event\.pull_request\.user\.login \}\}/);
	});

	it('a login that only contains the letters is not Grok or Cursor', () => {
		for (const actor of ['grokster', 'precursor-dev', 'cursorial']) {
			assert.equal(resolveOriginator({ ...base, actor }).label, null, actor);
		}
		for (const actor of ['cursor[bot]', 'grok', 'grok-bot', 'grokbot[bot]', 'InformedGrokBot', 'informed-grok']) {
			assert.equal(resolveOriginator({ ...base, actor }).label, 'builder-grok', actor);
		}
	});

	it('the webhook sends run_attempt and no retried POST', () => {
		const wf = read('.github/workflows/ci-failure-notify.yml');
		assert.match(wf, /run_attempt:/);
		assert.doesNotMatch(wf, /--retry \d/);
	});

	it('a philga7 PR with any Claude commit is Claude-built', () => {
		assert.equal(
			resolveOriginator({ ...base, actor: 'philga7', headAuthor: 'Phil', commitAuthors: ['Claude', 'Phil'] }).label,
			'builder-claude',
		);
	});

	it('leaves an unknown originator unlabelled rather than guessing', () => {
		const r = resolveOriginator({ ...base, actor: 'dependabot[bot]', headAuthor: 'dependabot[bot]' });
		assert.equal(r.label, null);
		assert.equal(r.skip, false);
	});

	it('does not read "Claude" inside another word as Claude', () => {
		assert.equal(resolveOriginator({ ...base, actor: 'philga7', headAuthor: 'Claudette', commitAuthors: ['Claudette'] }).label, 'phil');
	});

	it('the CLI prints only the label', () => {
		const r = runCli({ PR_LABELS: '["bug"]', PR_BRANCH: 'claude/x', PR_ACTOR: 'philga7', HEAD_AUTHOR: 'Claude', COMMIT_AUTHORS: 'Claude' });
		assert.equal(r.status, 0, r.stderr);
		assert.equal(r.stdout.trim(), 'builder-claude');
		const none = runCli({ PR_LABELS: '["phil"]', PR_BRANCH: 'claude/x', PR_ACTOR: 'philga7' });
		assert.equal(none.status, 0, none.stderr);
		assert.equal(none.stdout.trim(), '');
	});
});

describe('pilot: Label PR originator workflow', () => {
	const wf = read('.github/workflows/label-originator.yml');

	it('runs on pull_request opened, reopened and synchronize with only the permissions it needs', () => {
		assert.match(wf, /^name: Label PR originator$/m);
		assert.match(wf, /pull_request:\n {4}types: \[opened, reopened, synchronize\]/);
		assert.match(wf, /permissions:\n {2}contents: read\n {2}pull-requests: write\n/);
		assert.doesNotMatch(wf, /pull_request_target/);
	});

	it('skips fork PRs and passes untrusted values through env', () => {
		assert.match(wf, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
		assert.match(wf, /PR_BRANCH: \$\{\{ github\.event\.pull_request\.head\.ref \}\}/);
		const runs = [...wf.matchAll(/run: \|\n((?: {10}.*\n|\n)+)/g)].map((m) => m[1]).join('\n');
		assert.doesNotMatch(runs, /\$\{\{/);
		assert.match(wf, /node scripts\/resolve-pr-originator\.mjs/);
	});
});

describe('pilot: Notify PR CI failure workflow', () => {
	const wf = read('.github/workflows/ci-failure-notify.yml');

	it('follows CI and PR title, only for failures off main', () => {
		assert.match(wf, /^name: Notify PR CI failure$/m);
		assert.match(wf, /workflow_run:\n {4}workflows: \["CI", "PR title"\]\n {4}types: \[completed\]/);
		assert.match(wf, /github\.event\.workflow_run\.conclusion == 'failure'/);
		assert.match(wf, /github\.event\.workflow_run\.head_branch != 'main'/);
		assert.match(wf, /permissions:\n {2}contents: read\n {2}pull-requests: read\n/);
	});

	it('posts the agreed payload with a bearer secret it never prints', () => {
		for (const key of ['event', 'repo', 'pr_number', 'branch', 'sha', 'workflow', 'run_id', 'run_url', 'actor', 'labels']) {
			assert.match(wf, new RegExp(`\\b${key}:`), key);
		}
		assert.match(wf, /"pr-ci-failed"/);
		assert.match(wf, /WEBHOOK_URL: \$\{\{ secrets\.GROKBOT_PR_CI_WEBHOOK_URL \}\}/);
		assert.match(wf, /WEBHOOK_SECRET: \$\{\{ secrets\.GROKBOT_PR_CI_WEBHOOK_SECRET \}\}/);
		assert.match(wf, /Authorization: Bearer/);
		assert.doesNotMatch(wf, /echo[^\n]*\$\{?WEBHOOK_SECRET/);
		assert.doesNotMatch(wf, /set -x/);
		assert.match(wf, /::warning::/);
	});

	it('keeps untrusted run values out of the scripts', () => {
		const runs = [...wf.matchAll(/run: \|\n((?: {10}.*\n|\n)+)/g)].map((m) => m[1]).join('\n');
		assert.ok(runs.length > 0);
		assert.doesNotMatch(runs, /\$\{\{/);
	});
});

describe('pilot: conventions are written down', () => {
	it('CLAUDE.md and CONTRIBUTING.md carry the originator and gate rules', () => {
		for (const path of ['CLAUDE.md', 'CONTRIBUTING.md']) {
			const text = read(path);
			for (const word of ['builder-claude', 'builder-grok', '`phil`', 'claude/', 'grok/', 'phil/', 'Gate 3', 'shell-production']) {
				assert.ok(text.includes(word), `${path}: ${word}`);
			}
		}
	});

	it('the docs say QA starts on the ping and shell-production needs no approval', () => {
		const runbook = read('docs/RUNBOOK.md');
		assert.match(runbook, /Leave \*\*Required reviewers\*\* off/);
		assert.match(runbook, /QA starts on Claude's ping/);
		for (const path of ['CLAUDE.md', 'CONTRIBUTING.md', 'docs/RUNBOOK.md', 'docs/ROADMAP.md']) {
			const text = read(path);
			assert.doesNotMatch(text, /can_admins_bypass: false/, path);
			assert.doesNotMatch(text, /until Phil OKs/, path);
			assert.doesNotMatch(text, /waits for Phil's approval \(Gate 3\)/, path);
			assert.doesNotMatch(text, /promotion on the VPS waits for Phil/, path);
			// The bot's webhook address stays out of the repo's docs.
			assert.doesNotMatch(text, /api2\.cursor\.sh/, path);
		}
	});
});
