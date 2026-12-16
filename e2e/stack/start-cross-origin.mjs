#!/usr/bin/env node
// NEWS-423: the cross-origin stack. The shell is a static build (as on Cloudflare) on
// E2E_XO_SHELL_PORT, and the API (mvp/server, no shell handler) on E2E_XO_API_PORT with
// CORS_ORIGINS naming the shell's origin. Both are on localhost, so the session cookie is
// same-site, as news.informedcrew.com and news-api.informedcrew.com are.
//
// It needs a scratch Postgres (sign-in by email, stories and live push all need it):
// E2E_POSTGRES_SCRATCH=yes to say the database is a throwaway, E2E_POSTGRES_PASSWORD, and
// optionally E2E_POSTGRES_HOST (localhost or 127.0.0.1 only), E2E_POSTGRES_PORT and
// E2E_POSTGRES_USER. The database is the live instance's name, informed_news, so never point
// this at a real cluster (a laptop copy or an SSH tunnel to the VPS included). Each run adds its own account,
// agent and story with a fresh suffix, so runs can repeat on the same database.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { E2E_XO_API_PORT, E2E_XO_DATA_DIR, E2E_XO_RUN_FILE, E2E_XO_SHELL_PORT } from './config.mjs';
import { writeScenario } from './scenarios.mjs';
import { createStaticShellServer } from './staticShell.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const serverDir = path.join(root, 'mvp/server');
const tsx = path.join(serverDir, 'node_modules/.bin/tsx');
const shellOrigin = `http://localhost:${E2E_XO_SHELL_PORT}`;
/** @type {import('node:child_process').ChildProcess | null} */
let api = null;
/** @type {import('node:http').Server | null} */
let shell = null;
const apiOrigin = `http://localhost:${E2E_XO_API_PORT}`;

const pgPassword = process.env.E2E_POSTGRES_PASSWORD ?? '';
const pgHost = process.env.E2E_POSTGRES_HOST?.trim() || '127.0.0.1';
if (process.env.E2E_POSTGRES_SCRATCH !== 'yes') {
	fail('set E2E_POSTGRES_SCRATCH=yes to confirm the Postgres is a throwaway: this run writes accounts, agents and stories into informed_news');
}
if (pgPassword === '') fail('E2E_POSTGRES_PASSWORD is required (a scratch Postgres; see the header of this file)');
if (pgHost !== '127.0.0.1' && pgHost !== 'localhost') fail(`E2E_POSTGRES_HOST must be localhost or 127.0.0.1, got ${pgHost}`);

// 1. The static shell, built against the API's origin, in its own folder.
const staticDir = path.join(root, 'apps/web/build-e2e-static');
rmSync(staticDir, { recursive: true, force: true });
run('bun', ['run', '--cwd', 'apps/web', 'build:static'], root, {
	SHELL_STATIC_OUT: 'build-e2e-static',
	PUBLIC_API_BASE: apiOrigin,
});

// 2. A fresh MVP data dir and env file (no AI keys, refresh off), plus the scratch database.
rmSync(E2E_XO_DATA_DIR, { recursive: true, force: true });
mkdirSync(E2E_XO_DATA_DIR, { recursive: true });
// Scenario images point at an https host that never answers: the shell's CSP allows https
// images only (NEWS-430), and the API serves none. The shell shows no images today; this
// keeps the run clean for when it does.
writeScenario(E2E_XO_DATA_DIR, 'topics', { imageBaseUrl: 'https://images.example.invalid' });
const envFile = path.join(E2E_XO_DATA_DIR, '.env.e2e');
writeFileSync(
	envFile,
	[
		`PORT=${E2E_XO_API_PORT}`,
		'MVP_PASSWORD=informed-news-e2e-xo-only',
		'MVP_PASSWORD_HASH=',
		'SESSION_SECRET=informed-news-e2e-xo-session-secret',
		'REFRESH_INTERVAL_HOURS=off',
		'TRIAGE_ENABLED=false',
		'OLLAMA_API_KEY=',
		'TYPESAFE_API_KEY=',
		`POSTGRES_HOST=${pgHost}`,
		`POSTGRES_PORT=${process.env.E2E_POSTGRES_PORT?.trim() || '5432'}`,
		`POSTGRES_USER=${process.env.E2E_POSTGRES_USER?.trim() || 'informed_news'}`,
		`POSTGRES_PASSWORD=${pgPassword}`,
		'POSTGRES_DB=informed_news',
		'INFORMED_NEWS_INSTANCE=live',
		`CORS_ORIGINS=${shellOrigin}`,
		'',
	].join('\n'),
);
const serverEnv = { MVP_ENV_FILE: envFile, MVP_DATA_DIR: E2E_XO_DATA_DIR };

// 3. This run's account and agent.
const suffix = Date.now().toString(36);
const account = { email: `xo-${suffix}@example.com`, password: `xo-password-${suffix}` };
run(tsx, ['src/cli/users.ts', 'add', '--email', account.email, '--name', 'Cross Origin', '--password-stdin'], serverDir, serverEnv, `${account.password}\n`);
const agentOut = run(tsx, ['src/cli/agents.ts', 'add', '--name', `xo-agent-${suffix}`], serverDir, serverEnv);
const token = /Token \(shown once\): (\S+)/.exec(agentOut)?.[1];
if (!token) fail(`no agent token in: ${agentOut}`);

// 4. The API, without the shell handler: only the static server serves pages.
api = spawn(tsx, ['src/index.ts'], {
	cwd: serverDir,
	env: { ...process.env, ...serverEnv, PORT: String(E2E_XO_API_PORT), WEB_BUILD_DIR: '' },
	stdio: 'inherit',
});
api.on('exit', (code) => stop(code ?? 1));
await waitFor(`${apiOrigin}/health`);

// 5. One story with one update, posted by the run's agent.
const storyId = `xo-story-${suffix}`;
const storyTitle = `Cross-origin harbour story ${suffix}`;
const now = new Date(Date.now() - 60_000).toISOString();
const ingest = await fetch(`${apiOrigin}/api/ingest`, {
	method: 'POST',
	headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
	body: JSON.stringify({
		items: [
			{ kind: 'story', id: storyId, role: 'hub', title: storyTitle, status: 'developing' },
			{
				kind: 'entry',
				id: `${storyId}-e1`,
				storyId,
				precision: 'time',
				occurredAt: now,
				headline: 'Harbour reopens after the storm',
				label: 'reported',
			},
		],
	}),
});
const posted = /** @type {{ results?: Array<{ status: number }> }} */ (await ingest.json().catch(() => ({})));
if (!ingest.ok || !posted.results?.every((result) => result.status < 300)) {
	fail(`ingest ${ingest.status}: ${JSON.stringify(posted)}`);
}
writeFileSync(E2E_XO_RUN_FILE, JSON.stringify({ ...account, token, storyId, storyTitle, apiOrigin, shellOrigin }, null, 2));

// 6. The static shell server, with the Cloudflare SPA fallback.
shell = createStaticShellServer(staticDir);
shell.listen(E2E_XO_SHELL_PORT, 'localhost', () => console.log(`e2e-xo: shell ${shellOrigin}, API ${apiOrigin}`));

let stopping = false;
/** @param {number} code */
function stop(code) {
	if (stopping) return;
	stopping = true;
	shell?.close();
	if (api && api.exitCode === null && api.signalCode === null) api.kill('SIGTERM');
	process.exitCode = code;
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

/** @param {string} message @returns {never} */
function fail(message) {
	console.error(`e2e-xo: ${message}`);
	// Never leave the API holding its port when setup fails after it started.
	if (api && api.exitCode === null && api.signalCode === null) api.kill('SIGTERM');
	process.exit(1);
}

/**
 * @param {string} command @param {string[]} args @param {string} cwd
 * @param {Record<string, string>} env @param {string} [input]
 * @returns {string} stdout
 */
function run(command, args, cwd, env, input) {
	const result = spawnSync(command, args, { cwd, env: { ...process.env, ...env }, input, encoding: 'utf8' });
	if (result.status !== 0) fail(`${path.basename(command)} ${args.join(' ')} exited ${result.status}: ${result.stderr || result.error?.message}`);
	return result.stdout;
}

/** @param {string} url */
async function waitFor(url) {
	for (let i = 0; i < 120; i++) {
		try {
			if ((await fetch(url)).ok) return;
		} catch {
			// not up yet
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	fail(`${url} did not come up`);
}
