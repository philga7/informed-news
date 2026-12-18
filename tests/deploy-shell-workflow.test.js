import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
		assert.match(guard, /"\$VERSION_URL"/);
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
		assert.match(check, /"\$VERSION_URL"/);
		assert.match(check, /sort -V/);
		assert.match(check, /is newer than the live API[\s\S]*?exit 1/);
		// An unreadable API refuses (the shell would be built against it); no `|| true` on curl.
		assert.match(check, /body="\$\(curl -fsS[^\n]*\)" \|\| rc=\$\?/);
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

// NEWS-472: some GitHub-hosted runners can't reach the VPS on 443 (dropped upstream, in
// Hostinger's network), so the guard can read the live version from LIVE_VERSION_URL, a
// Cloudflare-proxied check hostname. These tests run the step scripts in bash with a fake curl.
describe('NEWS-472 the live version can be read through a check hostname', () => {
	const script = (name) => {
		const block = stepBlock(name);
		const body = block.slice(block.indexOf('run: |\n') + 'run: |\n'.length);
		return body.split('\n').map((line) => line.replace(/^ {10}/, '')).join('\n');
	};

	// Fake curl: answers from FAKE_<n>_URL / FAKE_<n>_BODY / FAKE_<n>_RC for n = 1, 2.
	const fakeCurl = `#!/usr/bin/env bash
url="\${@: -1}"
for n in 1 2; do
  u="FAKE_\${n}_URL"; b="FAKE_\${n}_BODY"; r="FAKE_\${n}_RC"
  if [ "\${!u}" = "$url" ]; then
    if [ "\${!r:-0}" != 0 ]; then echo "curl: fake failure" >&2; exit "\${!r}"; fi
    printf '%s' "\${!b}"; exit 0
  fi
done
echo "curl: unexpected url $url" >&2; exit 6
`;

	function run(names, env) {
		const dir = mkdtempSync(join(tmpdir(), 'deploy-shell-'));
		writeFileSync(join(dir, 'curl'), fakeCurl);
		chmodSync(join(dir, 'curl'), 0o755);
		const ghEnv = join(dir, 'github_env');
		const summary = join(dir, 'summary');
		writeFileSync(ghEnv, '');
		writeFileSync(summary, '');
		let vars = { ...env };
		let out = '';
		for (const name of names) {
			const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', script(name)], {
				env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_ENV: ghEnv, GITHUB_STEP_SUMMARY: summary, ...vars },
				encoding: 'utf8',
			});
			out += result.stdout + result.stderr;
			if (result.status !== 0) return { status: result.status, out };
			// Like Actions: lines written to GITHUB_ENV reach later steps.
			for (const line of readFileSync(ghEnv, 'utf8').split('\n').filter(Boolean)) {
				const eq = line.indexOf('=');
				vars = { ...vars, [line.slice(0, eq)]: line.slice(eq + 1) };
			}
		}
		return { status: 0, out, vars };
	}

	const API = 'https://news-api.example.com';
	const CHECK = 'https://news-api-version.example.com/healthz';
	const ok = (version) => JSON.stringify({ status: 'ok', version });
	const guard = ['Check the API address', 'Check that live runs this version'];
	const rollback = ['Check the API address', 'Check the rollback'];

	it('reads the repo variable into the job env', () => {
		assert.match(workflow, /\n {6}LIVE_VERSION_URL: \$\{\{ vars\.LIVE_VERSION_URL \}\}\n/);
	});

	it('without LIVE_VERSION_URL, reads PUBLIC_API_BASE/healthz as before', () => {
		const r = run(guard, {
			RELEASE_TAG: 'v1.2.3', PUBLIC_API_BASE: API, LIVE_VERSION_URL: '',
			FAKE_1_URL: `${API}/healthz`, FAKE_1_BODY: ok('1.2.3'),
		});
		assert.equal(r.status, 0, r.out);
		assert.equal(r.vars.VERSION_URL, `${API}/healthz`);
	});

	it('with LIVE_VERSION_URL, reads the version there and checks PUBLIC_API_BASE agrees', () => {
		const r = run(guard, {
			RELEASE_TAG: 'v1.2.3', PUBLIC_API_BASE: API, LIVE_VERSION_URL: CHECK,
			FAKE_1_URL: CHECK, FAKE_1_BODY: ok('1.2.3'),
			FAKE_2_URL: `${API}/healthz`, FAKE_2_BODY: ok('1.2.3'),
		});
		assert.equal(r.status, 0, r.out);
		assert.equal(r.vars.VERSION_URL, CHECK);
	});

	it('passes with only a warning when PUBLIC_API_BASE cannot be reached from the runner', () => {
		const r = run(guard, {
			RELEASE_TAG: 'v1.2.3', PUBLIC_API_BASE: API, LIVE_VERSION_URL: CHECK,
			FAKE_1_URL: CHECK, FAKE_1_BODY: ok('1.2.3'),
			FAKE_2_URL: `${API}/healthz`, FAKE_2_RC: '28',
		});
		assert.equal(r.status, 0, r.out);
		assert.match(r.out, /::warning::.*could not connect/i);
	});

	it('refuses when PUBLIC_API_BASE fails for any reason but a dropped connection (a typo, an HTTP error, a bad certificate)', () => {
		for (const rc of ['6', '22', '60']) {
			for (const steps of [guard, rollback]) {
				const r = run(steps, {
					RELEASE_TAG: 'v1.2.3', PUBLIC_API_BASE: API, LIVE_VERSION_URL: CHECK,
					FAKE_1_URL: CHECK, FAKE_1_BODY: ok('1.2.3'),
					FAKE_2_URL: `${API}/healthz`, FAKE_2_RC: rc,
				});
				assert.equal(r.status, 1, `rc ${rc}\n${r.out}`);
				assert.match(r.out, /::error::Could not read .*PUBLIC_API_BASE/);
			}
		}
	});

	it('rollback through LIVE_VERSION_URL refuses an answer with no version', () => {
		const r = run(rollback, {
			RELEASE_TAG: 'v1.2.0', PUBLIC_API_BASE: API, LIVE_VERSION_URL: CHECK,
			FAKE_1_URL: CHECK, FAKE_1_BODY: JSON.stringify({ status: 'ok' }),
			FAKE_2_URL: `${API}/healthz`, FAKE_2_RC: '28',
		});
		assert.equal(r.status, 1, r.out);
		assert.match(r.out, /::error::LIVE_VERSION_URL answered no version/);
	});

	it('refuses when PUBLIC_API_BASE answers a different version, or is not the API', () => {
		for (const body of [ok('1.2.2'), '<html>not the api</html>']) {
			const r = run(guard, {
				RELEASE_TAG: 'v1.2.3', PUBLIC_API_BASE: API, LIVE_VERSION_URL: CHECK,
				FAKE_1_URL: CHECK, FAKE_1_BODY: ok('1.2.3'),
				FAKE_2_URL: `${API}/healthz`, FAKE_2_BODY: body,
			});
			assert.equal(r.status, 1, r.out);
			assert.match(r.out, /::error::.*PUBLIC_API_BASE.*LIVE_VERSION_URL/);
		}
	});

	it('refuses a LIVE_VERSION_URL that is not an https /healthz address', () => {
		for (const bad of ['http://x.example.com/healthz', 'https://x.example.com/', 'https://x.example.com/healthz?a=1']) {
			const r = run(['Check the API address'], { PUBLIC_API_BASE: API, LIVE_VERSION_URL: bad });
			assert.equal(r.status, 1, `${bad}\n${r.out}`);
			assert.match(r.out, /::error::The repo variable LIVE_VERSION_URL/);
		}
	});

	it('names the RUNBOOK section when the version read times out or cannot connect', () => {
		for (const rc of ['28', '7']) {
			for (const steps of [guard, rollback]) {
				const r = run(steps, {
					RELEASE_TAG: 'v1.2.3', PUBLIC_API_BASE: API, LIVE_VERSION_URL: '',
					FAKE_1_URL: `${API}/healthz`, FAKE_1_RC: rc,
				});
				assert.equal(r.status, 1, r.out);
				assert.match(r.out, /::error::Could not read .*If the guard times out/);
			}
		}
	});

	it('gives no network hint for other failures, such as an HTTP error', () => {
		const r = run(guard, {
			RELEASE_TAG: 'v1.2.3', PUBLIC_API_BASE: API, LIVE_VERSION_URL: '',
			FAKE_1_URL: `${API}/healthz`, FAKE_1_RC: '22',
		});
		assert.equal(r.status, 1, r.out);
		assert.match(r.out, /::error::Could not read/);
		assert.doesNotMatch(r.out, /If the guard times out/);
	});

	it('still refuses a tag live does not run, and rollback still refuses a tag newer than live', () => {
		const g = run(guard, {
			RELEASE_TAG: 'v1.2.4', PUBLIC_API_BASE: API, LIVE_VERSION_URL: CHECK,
			FAKE_1_URL: CHECK, FAKE_1_BODY: ok('1.2.3'), FAKE_2_URL: `${API}/healthz`, FAKE_2_BODY: ok('1.2.3'),
		});
		assert.equal(g.status, 1, g.out);
		assert.match(g.out, /live API is at v1\.2\.3, not v1\.2\.4/);
		const rb = run(rollback, {
			RELEASE_TAG: 'v1.2.4', PUBLIC_API_BASE: API, LIVE_VERSION_URL: CHECK,
			FAKE_1_URL: CHECK, FAKE_1_BODY: ok('1.2.3'), FAKE_2_URL: `${API}/healthz`, FAKE_2_BODY: ok('1.2.3'),
		});
		assert.equal(rb.status, 1, rb.out);
		assert.match(rb.out, /newer than the live API/);
		const back = run(rollback, {
			RELEASE_TAG: 'v1.2.0', PUBLIC_API_BASE: API, LIVE_VERSION_URL: CHECK,
			FAKE_1_URL: CHECK, FAKE_1_BODY: ok('1.2.3'), FAKE_2_URL: `${API}/healthz`, FAKE_2_BODY: ok('1.2.3'),
		});
		assert.equal(back.status, 0, back.out);
	});

	it('rollback also refuses when PUBLIC_API_BASE answers a different version than LIVE_VERSION_URL', () => {
		const r = run(rollback, {
			RELEASE_TAG: 'v1.2.0', PUBLIC_API_BASE: API, LIVE_VERSION_URL: CHECK,
			FAKE_1_URL: CHECK, FAKE_1_BODY: ok('1.2.3'), FAKE_2_URL: `${API}/healthz`, FAKE_2_BODY: ok('1.1.0'),
		});
		assert.equal(r.status, 1, r.out);
		assert.match(r.out, /::error::.*PUBLIC_API_BASE.*LIVE_VERSION_URL/);
	});

	it('documents the timeout and the check hostname in the RUNBOOK', () => {
		const runbook = read('docs/RUNBOOK.md');
		assert.match(runbook, /### If the guard times out/);
		assert.match(runbook, /LIVE_VERSION_URL/);
	});
});
