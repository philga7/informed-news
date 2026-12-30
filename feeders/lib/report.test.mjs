// Each run of a feed reports to the site (NEWS-551).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataError, EXIT, runFeeder } from './run.mjs';

const TOKEN = 'tok-SECRET-1';
const GOOD = { rows: 20, atLeast: 10, coversTo: '2026-12-29' };
const ITEM = { kind: 'morning', id: 'x' };
const FAILED = { feed: 'test', outcome: 'failed' };

/** Run a feed; `site` answers each report in turn, then 200s. `ingest` is the status for the item. */
async function run(build, { argv = [], site = [], ingest = 201, reports = true, token = TOKEN, onPosted } = {}) {
	const file = join(mkdtempSync(join(tmpdir(), 'report-')), 'env');
	writeFileSync(file, `INGEST_BASE_URL=https://site.example/\n${token ? `TEST_TOKEN=${token}\n` : ''}`);
	const sent = [];
	const err = [];
	const fetch = async (url, init) => {
		if (String(url) === 'https://site.example/api/ingest/feed-report') {
			sent.push({ auth: init.headers.authorization, body: JSON.parse(init.body) });
			const next = site.shift() ?? 200;
			if (next instanceof Error) throw next;
			return new Response('{}', { status: next });
		}
		if (ingest >= 400) return new Response('{}', { status: ingest });
		return new Response(JSON.stringify({ results: [{ index: 0, status: ingest, outcome: 'created' }] }));
	};
	const code = await runFeeder(
		{ name: 'test', tokenKey: 'TEST_TOKEN', reports, build, onPosted },
		{ argv, processEnv: { FEEDERS_ENV_FILE: file }, fetch, now: () => new Date('2026-12-30T12:00:00Z'), sleep: async () => {}, stdout: () => {}, stderr: (s) => err.push(s) }
	);
	return { code, sent, bodies: sent.map((s) => s.body), err: err.join('\n') };
}

const reads = (then) => async (ctx) => {
	ctx.good(GOOD);
	return then;
};

test('a run that read its source and posted reports what it read, with its own token', async () => {
	const r = await run(reads(ITEM));
	assert.equal(r.code, EXIT.OK);
	assert.deepEqual(r.sent, [{ auth: `Bearer ${TOKEN}`, body: { feed: 'test', outcome: 'worked', ...GOOD } }]);
});

test('nothing new to post after a good reading still worked', async () => {
	for (const then of [{ items: [] }, { skip: 'already shown' }]) assert.deepEqual((await run(reads(then))).bodies, [{ feed: 'test', outcome: 'worked', ...GOOD }]);
});

test('a run that stops before reading its source reports a skip, with no reading', async () => {
	assert.deepEqual((await run(async () => ({ skip: 'not a trading day' }))).bodies, [{ feed: 'test', outcome: 'skipped' }]);
});

test('a source that fails is reported with its reason, on one line, with secrets removed', async () => {
	const r = await run(async () => {
		throw new DataError(`no answer\nfor ${TOKEN}`);
	});
	assert.equal(r.code, EXIT.DATA);
	assert.deepEqual(r.bodies, [{ ...FAILED, reason: 'no answer for [redacted]' }]);
	const long = await run(async () => {
		throw new DataError('x'.repeat(900));
	});
	assert.equal(long.bodies[0].reason.length, 500);
});

test('fewer rows than the source always gives is a failure, never a quiet day', async () => {
	const r = await run(async (ctx) => {
		ctx.good({ ...GOOD, rows: 9 });
		return ITEM;
	});
	assert.equal(r.code, EXIT.DATA);
	assert.deepEqual(r.bodies, [{ ...FAILED, reason: 'the source gave 9 rows, and at least 10 are expected' }]);
	const uncounted = await run(async (ctx) => {
		ctx.good({ ...GOOD, rows: undefined });
		return ITEM;
	});
	assert.equal(uncounted.code, EXIT.DATA);
});

test('a good reading whose post fails is a failure that still carries the reading', async () => {
	const refused = await run(reads(ITEM), { ingest: 422 });
	assert.equal(refused.code, EXIT.INVALID);
	assert.deepEqual(refused.bodies, [{ ...FAILED, ...GOOD, reason: 'the site refused the batch (422)' }]);
	const after = await run(reads(ITEM), {
		onPosted() {
			throw new Error('not shown');
		}
	});
	assert.equal(after.bodies[0].outcome, 'failed');
});

test('a report the site cannot take never changes how the run ends', async () => {
	for (const [site, calls, line] of [
		[[404], 1, null],
		[[403], 1, /not taken \(HTTP 403\)/],
		[[503, 503], 2, /not taken \(HTTP 503\)/],
		[[new TypeError('down'), new TypeError('down')], 2, /not taken \(network error\)/],
		[[503, 200], 2, null]
	]) {
		const r = await run(reads(ITEM), { site });
		assert.equal(r.code, EXIT.OK);
		assert.equal(r.sent.length, calls);
		if (line) assert.match(r.err, line);
		else assert.doesNotMatch(r.err, /not taken/);
	}
});

test('nothing is reported on a dry run, with no token, or by a job that is not a feed', async () => {
	for (const options of [{ argv: ['--dry-run'] }, { token: null }, { reports: false }]) assert.deepEqual((await run(reads(ITEM), options)).sent, []);
});
