// The shared run for every feeder (NEWS-414): settings, dry run, post, results, state, one failure line.
//
// Exit codes (docs/RUNBOOK.md, Feeders):
//   0 posted (201), already posted with the same content (200), already posted with different content
//     and left as is (409), or nothing to post today
//   1 unexpected error          2 settings missing (env file, token, site URL)
//   3 source data missing after one retry          4 an item breaks the ingest rules: the feeder's own
//                                                    check, or the site's 422 after the feeder's one fix
//   5 the site refused the token (401)              6 the site unavailable (5xx or network) after one retry
//   7 the Claude call failed (the runner's jobs, NEWS-417)
import { loadEnv, ConfigError, redact } from './env.mjs';
import { DataError } from './http.mjs';
import { postItems, IngestError } from './ingest.mjs';
import { sendFailureLine } from './telegram.mjs';
import { reasonText, sendReport } from './report.mjs';
import { stateStore } from './state.mjs';
import { etIso } from './time.mjs';

export { DataError } from './http.mjs';
export { ConfigError } from './env.mjs';

export const EXIT = Object.freeze({ OK: 0, ERROR: 1, CONFIG: 2, DATA: 3, INVALID: 4, AUTH: 5, UNAVAILABLE: 6, CLAUDE: 7 });

const INGEST_EXIT = { auth: EXIT.AUTH, invalid: EXIT.INVALID, unavailable: EXIT.UNAVAILABLE, error: EXIT.ERROR };

function defaults(deps) {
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

/**
 * Run one feeder.
 * spec: { name, tokenKey, build(ctx) → item | { items, problem? } | { skip }, validate?(item) → error text | null,
 *         fix?(item, error) → item | null, onPosted?(results, ctx),
 *         oneFailureLine? — true for a feed that runs every few minutes: Telegram gets a line for the first failure
 *         in a row only (the site's Feeds box shows the rest; needs FEEDERS_STATE_DIR),
 *         reports? — true for a feed in feeders/sources.json: each run then reports to the site under `name` }
 * ctx:  { env, argv, now, fetch, sleep, log, dryRun, state: { data } }  — `state.data` is saved on success.
 *       ctx.good({ rows, atLeast, coversTo, stories? }) — the source was read whole: rows over the whole feed (before any
 *       is picked out), the fewest expected, and the last date covered. Fewer rows than that is a DataError.
 *       `stories` (Places only, NEWS-562) are the ids whose page holds what was read.
 *       ctx.keep() — save `state.data` now, so work already paid for outlasts a later failure.
 * `problem` ({ code, reason }) is for a feed of several sources when one of them failed: what the others gave is
 * posted and the state kept, and then the run fails with that reason. A feed that only finds the problem
 * after posting sets it as `ctx.problem` in onPosted, and the run ends the same way.
 * Resolves to the exit code; never throws.
 */
export async function runFeeder(spec, deps = {}) {
	const d = defaults(deps);
	const dryRun = d.argv.includes('--dry-run');
	const startedAt = d.now();
	let env = {};
	const log = (s) => d.stdout(redact(`${spec.name}: ${s}`, env));

	/** The state file as this run found it, for a feed with one failure line; null before it is read. */
	let stored = null;
	let store;
	/** What the source gave this run, once it was read. */
	let reading = null;
	/** Tell the site how the run went. Never on a dry run, and never a reason for the run to fail. */
	async function report(outcome, reason) {
		if (!spec.reports || dryRun || !env.INGEST_BASE_URL || !env[spec.tokenKey]) return;
		const body = { feed: spec.name, outcome, ...reading, ...(reason ? { reason: reasonText(redact(reason, env)) } : {}) };
		const problem = await sendReport(body, { baseUrl: env.INGEST_BASE_URL, token: env[spec.tokenKey], fetch: d.fetch, sleep: d.sleep });
		if (problem) d.stderr(`${spec.name}: the run report was not taken (${problem})`);
	}
	/** A run that read its source worked, even with nothing new to post; one that stopped before did not read it. */
	const done = () => report(reading ? 'worked' : 'skipped');

	async function fail(code, reason) {
		const text = `informed-news ${spec.name} feeder failed: ${reason}`;
		d.stderr(redact(text, env));
		if (dryRun) return code;
		if (stored?.failing) {
			log('still failing; Telegram already has a line');
		} else {
			const sent = await sendFailureLine(text, { env, fetch: d.fetch });
			if (!sent) d.stderr(`${spec.name}: the Telegram failure line was not sent`);
			if (sent && stored) await store.write({ ...stored, failing: true }).catch(() => {});
		}
		await report('failed', reason);
		return code;
	}

	try {
		env = await loadEnv(d.processEnv);
	} catch (err) {
		d.stderr(`${spec.name}: ${err instanceof ConfigError ? err.message : 'the env file could not be read'}`);
		return EXIT.CONFIG;
	}

	store = stateStore(env.FEEDERS_STATE_DIR, spec.name);
	const data = await store.read();
	if (spec.oneFailureLine) stored = structuredClone(data);
	delete data.failing;

	const token = env[spec.tokenKey];
	if (!dryRun) {
		if (!env.INGEST_BASE_URL) return fail(EXIT.CONFIG, 'INGEST_BASE_URL is not set in the env file');
		if (!token) return fail(EXIT.CONFIG, `${spec.tokenKey} is not set in the env file`);
	}

	if (!store.file && !dryRun) d.stderr(`${spec.name}: FEEDERS_STATE_DIR is not set, so no state file is kept`);
	const saveState = async (extra = {}) => {
		if (dryRun) return;
		try {
			await store.write({ ...ctx.state.data, lastSuccessAt: etIso(startedAt), ...extra });
		} catch {
			d.stderr(`${spec.name}: the state file could not be written`);
		}
	};
	const ctx = { env, argv: d.argv, now: d.now, fetch: d.fetch, sleep: d.sleep, log, dryRun, state: { data } };
	ctx.good = ({ rows, atLeast, coversTo, stories }) => {
		if (!(rows >= atLeast)) throw new DataError(`the source gave ${rows} rows, and at least ${atLeast} are expected`);
		reading = { rows, atLeast, coversTo, ...(stories ? { stories } : {}) };
	};

	ctx.keep = async () => {
		if (dryRun) return;
		const next = { ...structuredClone(ctx.state.data), ...(stored?.failing ? { failing: true } : {}) };
		if (stored) stored = next;
		await store.write(next);
	};
	/** The end of a run that posted what it had. */
	async function finish(extra) {
		const problem = ctx.problem ?? built?.problem;
		if (problem) {
			await ctx.keep().catch(() => d.stderr(`${spec.name}: the state file could not be written`));
			return fail(problem.code, problem.reason);
		}
		await saveState(extra);
		await done();
		return EXIT.OK;
	}

	let built;
	try {
		built = await spec.build(ctx);
	} catch (err) {
		if (err instanceof DataError) return fail(EXIT.DATA, err.message);
		if (err instanceof ConfigError) return fail(EXIT.CONFIG, err.message);
		if (err instanceof IngestError) return fail(INGEST_EXIT[err.kind] ?? EXIT.ERROR, err.message);
		return fail(EXIT.ERROR, `unexpected error while building (${err?.message ?? 'unknown'})`);
	}

	if (built?.skip) {
		log(`nothing to post: ${built.skip}`);
		await saveState();
		await done();
		return EXIT.OK;
	}
	const items = Array.isArray(built?.items) ? built.items : built ? [built] : [];
	if (!items.length) {
		log('nothing new to post');
		return finish();
	}

	if (spec.validate) {
		for (const item of items) {
			const problem = spec.validate(item);
			if (problem) return fail(EXIT.INVALID, `${item.id ?? item.day ?? 'an item'} breaks the ingest rules: ${problem}`);
		}
	}

	if (dryRun) {
		log(`dry run, ${items.length} item(s), nothing posted`);
		d.stdout(JSON.stringify(items.length === 1 ? items[0] : items, null, 2));
		return finish();
	}

	let results;
	try {
		results = await postItems(items, { baseUrl: env.INGEST_BASE_URL, token, fetch: d.fetch, sleep: d.sleep, fix: spec.fix });
	} catch (err) {
		if (err instanceof IngestError) return fail(INGEST_EXIT[err.kind] ?? EXIT.ERROR, err.message);
		return fail(EXIT.ERROR, `unexpected error while posting (${err?.message ?? 'unknown'})`);
	}

	const counts = {};
	for (const r of results) {
		const word = r.status === 409 ? 'conflict, left as is' : r.outcome;
		counts[word] = (counts[word] ?? 0) + 1;
		if (r.status === 409) log(`${r.id} is already stored with different content; left as is`);
	}
	log(`posted ${results.length} item(s): ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}`);

	try {
		if (spec.onPosted) await spec.onPosted(results, ctx);
	} catch (err) {
		return fail(EXIT.ERROR, `unexpected error after posting (${err?.message ?? 'unknown'})`);
	}
	return finish({ lastIds: results.slice(0, 20).map((r) => r.id) });
}
