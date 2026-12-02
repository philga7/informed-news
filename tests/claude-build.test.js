import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const workflow = readFileSync(join(root, '.github/workflows/claude.yml'), 'utf8');
const review = readFileSync(join(root, '.github/workflows/claude-review.yml'), 'utf8');

function parseOnKeys(source) {
	const start = source.indexOf('on:\n');
	const end = source.indexOf('\npermissions:');
	assert.ok(start >= 0 && end > start, 'on: block');
	const block = source.slice(start, end);
	return [...block.matchAll(/^  ([a-z_]+):/gm)].map((match) => match[1]);
}

function claudeArgsToolString(source, flag) {
	const match = source.match(new RegExp(`${flag} "([^"]*)"`));
	assert.ok(match, `missing ${flag}`);
	return match[1];
}

describe('NEWS-180 claude build workflow', () => {
	it('pins the official action and the OAuth secret only', () => {
		assert.match(workflow, /anthropics\/claude-code-action@v1/);
		assert.match(
			workflow,
			/claude_code_oauth_token:\s*\$\{\{\s*secrets\.CLAUDE_CODE_OAUTH_TOKEN\s*\}\}/,
		);
		const secrets = [...workflow.matchAll(/secrets\.[A-Z0-9_]+/g)].map((match) => match[0]);
		assert.deepEqual([...new Set(secrets)], ['secrets.CLAUDE_CODE_OAUTH_TOKEN']);
		assert.doesNotMatch(workflow, /anthropic_api_key/i);
		assert.doesNotMatch(workflow, /sk-ant-/);
		assert.doesNotMatch(workflow, /allowed_bots/);
		assert.doesNotMatch(workflow, /allowed_non_write_users/);
		assert.doesNotMatch(workflow, /github_token/);
	});

	it('runs only for a collaborator @claude mention, with actions read', () => {
		assert.deepEqual(parseOnKeys(workflow), [
			'issue_comment',
			'pull_request_review_comment',
			'pull_request_review',
			'issues',
		]);
		assert.match(workflow, /\njobs:\n  build:\n/);
		assert.match(workflow, /issue_comment/);
		assert.match(workflow, /pull_request_review_comment/);
		assert.match(workflow, /pull_request_review/);
		assert.match(workflow, /issues:/);
		assert.match(workflow, /@claude/);
		assert.match(workflow, /OWNER/);
		assert.match(workflow, /MEMBER/);
		assert.match(workflow, /COLLABORATOR/);
		assert.match(workflow, /actions:\s*read/);
		assert.match(workflow, /contents:\s*write/);
		assert.match(workflow, /pull-requests:\s*write/);
		assert.match(workflow, /issues:\s*write/);
		assert.match(workflow, /id-token:\s*write/);
		assert.match(
			workflow,
			/claude-build-\$\{\{ github\.event\.issue\.number \|\| github\.event\.pull_request\.number \}\}/,
		);
		assert.match(workflow, /cancel-in-progress:\s*false/);
		assert.match(workflow, /name:\s*claude-build/);
		assert.match(workflow, /fetch-depth:\s*1/);
		assert.match(workflow, /additional_permissions:[\s\S]*actions:\s*read/);
		const beforeJobs = workflow.slice(0, workflow.indexOf('jobs:'));
		assert.doesNotMatch(beforeJobs, /\nconcurrency:/);
		assert.doesNotMatch(workflow, /pull_request_target/);
		assert.doesNotMatch(workflow, /\n\s*schedule:/);
		assert.doesNotMatch(workflow, /\n {2}pull_request:\n/);
		assert.doesNotMatch(workflow, /^\s*ref:/m);
		assert.match(workflow, /--model claude-sonnet-5-5/);
		assert.doesNotMatch(workflow, /--model claude-opus-5-5/);
		assert.match(workflow, /--max-turns 100/);
		assert.doesNotMatch(workflow, /--max-turns 30/);
		assert.match(
			workflow,
			/^ {10}# real Small tickets \(about 3 TDD tasks plus docs\) need more than 30 turns; 30 only fit one-line smoke tests\.\n {10}# Small TDD tickets pin Sonnet\. A one-run Opus or Fable override is a manual edit of this line, not a second workflow\. See docs\/DECISIONS\.md\.\n {10}claude_args: \|\n {12}--max-turns 100\n {12}--model claude-sonnet-5-5$/m,
		);
		assert.match(workflow, /open a PR, never merge, follow CLAUDE\.md and the work-hours hold/);
	});

	it('has no merge step and denies merge, force-push, and extra installs', () => {
		const runs = [...workflow.matchAll(/^\s*run:\s*(.+)$/gm)].map((match) => match[1]);
		assert.deepEqual(runs, [
			'npm ci',
			'npm ci --prefix mvp/server',
			'bun install --frozen-lockfile --cwd apps/web',
			'node scripts/stage-claude-checkout-auth.mjs',
		]);
		assert.equal(workflow.includes('bun install --frozen-lockfile --cwd apps/kite'), false);
		assert.equal(workflow.includes('Install Kite dependencies'), false);
		const allowed = claudeArgsToolString(workflow, '--allowedTools');
		const disallowed = claudeArgsToolString(workflow, '--disallowedTools');
		for (const needle of [
			'gh pr merge',
			'git push origin main',
			'git push --force',
			'npm install',
			'bun install',
			'gh issue create',
		]) {
			assert.match(disallowed, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
			assert.doesNotMatch(allowed, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
		}
		assert.match(workflow, /uses: actions\/checkout@v7/);
		const tools = allowed.split(',');
		assert.ok(!tools.includes('Bash(git:*)'), 'Bash(git:*) must not be allowed');
		for (const readOnly of [
			'Bash(git status:*)',
			'Bash(git diff:*)',
			'Bash(git log:*)',
			'Bash(git show:*)',
		]) {
			assert.ok(tools.includes(readOnly), `${readOnly} must be allowed`);
		}
	});

	it('opens its own pull request as claude[bot] with gh pr create and no new token', () => {
		assert.match(workflow, /pull-requests:\s*write/);
		const allowed = claudeArgsToolString(workflow, '--allowedTools');
		assert.ok(allowed.split(',').includes('Bash(gh pr create:*)'));
		assert.doesNotMatch(workflow, /github_token/);
		assert.match(workflow, /track_progress:\s*true/);
		assert.match(workflow, /Run `gh pr create`/);
		assert.match(workflow, /Do not post a compare link/);
		assert.match(workflow, /claude\[bot\]/);
		assert.match(workflow, /Do not pass a personal access token/);
		assert.match(workflow, /^\s*prompt:/m);
	});

	it('lets Claude run node --test and keeps broader node, git, npx, curl, and installs out', () => {
		const allowed = claudeArgsToolString(workflow, '--allowedTools');
		const disallowed = claudeArgsToolString(workflow, '--disallowedTools');
		const tools = allowed.split(',');
		for (const entry of ['Bash(node --test:*)', 'Bash(node --test)']) {
			assert.ok(tools.includes(entry), `${entry} must be allowed`);
		}
		for (const banned of [
			'Bash(node:*)',
			'Bash(git:*)',
			'Bash(npx:*)',
			'Bash(curl:*)',
			'Bash(npm install)',
			'Bash(npm install:*)',
			'Bash(bun install)',
			'Bash(bun install:*)',
		]) {
			assert.ok(!tools.includes(banned), `${banned} must stay out`);
		}
		assert.doesNotMatch(allowed, /Bash\(npx/);
		assert.doesNotMatch(allowed, /Bash\(curl/);
		assert.match(disallowed, /Bash\(npx:\*\)/);
		assert.match(disallowed, /Bash\(curl:\*\)/);
		assert.match(disallowed, /npm install/);
		assert.match(disallowed, /bun install/);
	});

	it('installs root and mvp/server lockfiles before Claude and keeps install tools forbidden', () => {
		const checkout = workflow.indexOf('actions/checkout@v7');
		const setupNode = workflow.indexOf('actions/setup-node@v4');
		const rootCi = workflow.search(/^\s*run: npm ci$/m);
		const serverCi = workflow.indexOf('run: npm ci --prefix mvp/server');
		const action = workflow.indexOf('anthropics/claude-code-action@v1');
		assert.ok(checkout !== -1 && setupNode > checkout, 'setup-node after checkout');
		assert.ok(setupNode !== -1 && setupNode < action, 'setup-node before the Claude step');
		assert.ok(rootCi > setupNode && rootCi < action, 'root npm ci before the Claude step');
		assert.ok(
			serverCi > rootCi && serverCi < action,
			'mvp/server npm ci before the Claude step',
		);
		assert.match(workflow, /node-version:\s*'22'/);
		assert.match(workflow, /cache:\s*'npm'/);
		assert.match(
			workflow,
			/cache-dependency-path:\s*\|\n\s+package-lock\.json\n\s+mvp\/server\/package-lock\.json/,
		);
		const allowed = claudeArgsToolString(workflow, '--allowedTools').split(',');
		const disallowed = claudeArgsToolString(workflow, '--disallowedTools').split(',');
		for (const banned of [
			'Bash(npm ci)',
			'Bash(npm ci:*)',
			'Bash(npm install)',
			'Bash(npm install:*)',
			'Bash(bun install)',
			'Bash(bun install:*)',
			'Bash(npx:*)',
			'Bash(curl:*)',
		]) {
			assert.ok(!allowed.includes(banned), `${banned} must stay forbidden`);
			assert.ok(disallowed.includes(banned), `${banned} must be disallowed`);
		}
	});

	it('installs bun 1.4.3 and shell deps before Claude, keeps Kite out, and still denies bun install', () => {
		const setup = workflow.indexOf('oven-sh/setup-bun@v2');
		const shellInstall = workflow.indexOf('bun install --frozen-lockfile --cwd apps/web');
		const action = workflow.indexOf('anthropics/claude-code-action@v1');
		assert.equal(
			workflow.includes('apps/kite'),
			false,
			'apps/kite must stay out of the Claude build job',
		);
		assert.ok(setup !== -1 && setup < action, 'setup-bun before the Claude step');
		assert.ok(
			shellInstall > setup && shellInstall < action,
			'frozen shell install after setup-bun and before the Claude step',
		);
		assert.match(workflow, /bun-version:\s*1\.4\.3/);
		const allowed = claudeArgsToolString(workflow, '--allowedTools');
		const tools = allowed.split(',');
		const disallowed = claudeArgsToolString(workflow, '--disallowedTools');
		for (const entry of [
			'Bash(bun run --cwd apps/web test:unit)',
			'Bash(bun run --cwd apps/web test:unit:*)',
			'Bash(bun run --cwd apps/web check)',
			'Bash(bun run --cwd apps/web check:*)',
		]) {
			assert.ok(tools.includes(entry), `${entry} must be allowed`);
		}
		assert.equal(
			tools.some((entry) => entry.includes('apps/kite')),
			false,
			'apps/kite must stay out of --allowedTools',
		);
		assert.match(disallowed, /bun install/);
		assert.doesNotMatch(allowed, /bun install/);
	});

	it('uses a job name the review workflow does not use', () => {
		assert.match(review, /name:\s*claude-review/);
		assert.doesNotMatch(review, /name:\s*claude-mention/);
		assert.doesNotMatch(review, /name:\s*claude-build/);
		assert.match(workflow, /claude-mention/);
		assert.match(workflow, /name:\s*claude-build/);
		assert.match(workflow, /only this job \(name claude-build\)/);
	});

	it('hands follow-up pushes to the Claude app token without a new secret', () => {
		const checkout = workflow.indexOf('uses: actions/checkout@v7');
		const stage = workflow.indexOf('node scripts/stage-claude-checkout-auth.mjs');
		const action = workflow.indexOf('uses: anthropics/claude-code-action@v1');
		assert.ok(checkout !== -1 && stage > checkout && stage < action, 'stage after checkout, before the action');
		const checkoutBlock = workflow.slice(checkout, workflow.indexOf('- name: Setup Node.js', checkout));
		assert.match(checkoutBlock, /persist-credentials:\s*false/);
		assert.match(workflow, /bot_id:\s*"209825114"/);
		assert.match(workflow, /bot_name:\s*"claude\[bot\]"/);
		assert.doesNotMatch(workflow, /41898282/);
		assert.doesNotMatch(workflow, /github_token/);
		assert.doesNotMatch(workflow, /secrets\.(?!CLAUDE_CODE_OAUTH_TOKEN)/);
		assert.match(workflow, /\njobs:\n  build:\n/);
		assert.doesNotMatch(workflow, /\n {2}review:\n/);
		assert.doesNotMatch(review, /issue_comment:/);
		assert.doesNotMatch(review, /pull_request_review_comment:/);
		assert.doesNotMatch(review, /pull_request_review:/);
		assert.match(review, /\non:\n {2}pull_request:\n/);
	});

	it('evaluates the workflow if against sample payloads', () => {
		const result = spawnSync('node', ['scripts/check-claude-build-if.mjs'], {
			cwd: root,
			encoding: 'utf8',
		});
		assert.equal(result.status, 0, result.stderr + result.stdout);
		assert.match(result.stdout, /RUN owner @claude issue_comment/);
		assert.match(result.stdout, /SKIP non-collaborator @claude issue_comment/);
		assert.match(result.stdout, /SKIP owner issue_comment without @claude/);
		assert.match(result.stdout, /ok 15\/15/);
	});
});
