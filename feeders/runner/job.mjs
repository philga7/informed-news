// What every runner job shares (NEWS-417): settings, the lock, the state file (spend), the failure line.
import { open, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadEnv, ConfigError, redact } from '../lib/env.mjs';
import { sendFailureLine } from '../lib/telegram.mjs';
import { stateStore } from '../lib/state.mjs';
import { EXIT } from '../lib/run.mjs';
import { IngestError } from '../lib/ingest.mjs';
import { ClaudeError } from './claude.mjs';
import { spendLedger } from './spend.mjs';

export const RUNNER_KEYS = [
	'INGEST_BASE_URL',
	'ANTHROPIC_API_KEY',
	'RUNNER_MODEL',
	'RUNNER_DAILY_CAP_USD',
	'RUNNER_PRICE_INPUT_PER_MTOK',
	'RUNNER_PRICE_CACHE_READ_PER_MTOK',
	'RUNNER_PRICE_OUTPUT_PER_MTOK',
	'RUNNER_PRICE_SEARCH_PER_1K',
	'FEEDERS_STATE_DIR'
];
const NUMBER_KEYS = ['RUNNER_DAILY_CAP_USD', 'RUNNER_PRICE_INPUT_PER_MTOK', 'RUNNER_PRICE_CACHE_READ_PER_MTOK', 'RUNNER_PRICE_OUTPUT_PER_MTOK', 'RUNNER_PRICE_SEARCH_PER_1K'];
const LOCK_STALE_MS = 30 * 60_000;
const INGEST_EXIT = { auth: EXIT.AUTH, invalid: EXIT.INVALID, unavailable: EXIT.UNAVAILABLE, error: EXIT.ERROR };

export function defaults(deps) {
	return {
		argv: process.argv.slice(2),
		processEnv: process.env,
		fetch: globalThis.fetch,
		now: () => new Date(),
		sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
		stdout: (s) => process.stdout.write(`${s}\n`),
		stderr: (s) => process.stderr.write(`${s}\n`),
		...deps
	};
}

/** The exit code for an error from a step. */
export function exitFor(err) {
	if (err instanceof ClaudeError) return EXIT.CLAUDE;
	if (err instanceof IngestError) return INGEST_EXIT[err.kind] ?? EXIT.ERROR;
	if (err instanceof ConfigError) return EXIT.CONFIG;
	return EXIT.ERROR;
}

/**
 * Run `body(job)` as the runner job `name` (its state file is `<name>.json`, its lock `<name>.lock`).
 * `tokenKey` is the job's ingest token. job: { env, d, dryRun, log, state, save(), notify(text), touch(),
 * spend (the shared ledger, spend.mjs), token }.
 * `body` returns an exit code. Settings problems exit 2 before anything is fetched.
 */
export async function runJob(name, tokenKey, body, deps = {}) {
	const d = defaults(deps);
	const dryRun = d.argv.includes('--dry-run');
	let env = {};
	const log = (s) => d.stdout(redact(`${name}: ${s}`, env));
	const notify = async (text) => {
		d.stderr(redact(text, env));
		if (dryRun) return;
		if (!(await sendFailureLine(text, { env, fetch: d.fetch }))) d.stderr(`${name}: the Telegram line was not sent`);
	};

	try {
		env = await loadEnv(d.processEnv);
	} catch (err) {
		d.stderr(`${name}: ${err instanceof ConfigError ? err.message : 'the env file could not be read'}`);
		return EXIT.CONFIG;
	}
	const missing = [...RUNNER_KEYS, tokenKey].find((k) => !env[k]);
	if (missing) {
		await notify(`informed-news ${name} failed: ${missing} is not set in the env file`);
		return EXIT.CONFIG;
	}
	const badNumber = NUMBER_KEYS.find((k) => !(Number(env[k]) >= 0));
	if (badNumber) {
		await notify(`informed-news ${name} failed: ${badNumber} must be a number`);
		return EXIT.CONFIG;
	}

	// One run at a time: cron starts a run every few minutes, and a check with web search can be slow.
	// The lock holds the time it was last touched; a run touches it before each step (`touch`).
	const dir = env.FEEDERS_STATE_DIR;
	const lockFile = join(dir, `${name}.lock`);
	const touch = () => writeFile(lockFile, String(d.now().getTime()), { mode: 0o600 });
	try {
		await mkdir(dir, { recursive: true, mode: 0o700 });
		let lock;
		try {
			lock = await open(lockFile, 'wx', 0o600);
		} catch {
			const since = Number(await readFile(lockFile, 'utf8').catch(() => '0'));
			if (d.now().getTime() - since < LOCK_STALE_MS) {
				log('already running; this run is skipped');
				return EXIT.OK;
			}
			await rm(lockFile, { force: true });
			try {
				lock = await open(lockFile, 'wx', 0o600);
			} catch {
				log('already running (another run took the stale lock); this run is skipped');
				return EXIT.OK;
			}
		}
		await lock.writeFile(String(d.now().getTime()));
		await lock.close();
	} catch {
		await notify(`informed-news ${name} failed: the state directory or its lock could not be used`);
		return EXIT.ERROR;
	}

	const store = stateStore(dir, name);
	const state = await store.read();
	const save = async () => {
		try {
			await store.write(state);
		} catch {
			d.stderr(`${name}: the state file could not be written`);
		}
	};
	try {
		return await body({ env, d, dryRun, log, state, save, notify, touch, spend: spendLedger(dir, name), token: env[tokenKey] });
	} catch (err) {
		await notify(`informed-news ${name} failed: ${err?.message ?? 'unexpected error'}`);
		return exitFor(err);
	} finally {
		await save();
		await rm(lockFile, { force: true });
	}
}
