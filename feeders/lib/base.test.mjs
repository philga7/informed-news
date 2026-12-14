// Feeder base (NEWS-414): env file, dry run, ingest results, one Telegram line on failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runFeeder, EXIT, DataError } from './run.mjs';
import { parseEnv } from './env.mjs';
import { etDate, etIso } from './time.mjs';

const TOKEN = 'tok-weather-SECRET-123';
const BOT = '999:bot-SECRET-abc';
const CHAT = '-100777';

function setup(extra = '') {
	const dir = mkdtempSync(join(tmpdir(), 'feeders-'));
	const state = join(dir, 'state');
	const file = join(dir, 'feeders.env');
	writeFileSync(
		file,
		[
			'# feeders env',
			'INGEST_BASE_URL=https://site.example',
			`TEST_FEEDER_TOKEN=${TOKEN}`,
			`TELEGRAM_BOT_TOKEN="${BOT}"`,
			`TELEGRAM_CHAT_ID=${CHAT}`,
			`FEEDERS_STATE_DIR=${state}`,
			extra
		].join('\n')
	);
	return { dir, file, state };
}

/** A fake fetch: ingest answers come from `ingest` (a list, one per call); Telegram calls are recorded. */
function fakeFetch({ ingest = [] } = {}) {
	const calls = { ingest: [], telegram: [] };
	const queue = [...ingest];
	const fn = async (url, init = {}) => {
		const u = String(url);
		if (u.startsWith('https://api.telegram.org/')) {
			calls.telegram.push({ url: u, body: JSON.parse(init.body) });
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}
		if (u === 'https://site.example/api/ingest') {
			calls.ingest.push({ init, body: JSON.parse(init.body) });
			const next = queue.shift();
			if (next instanceof Error) throw next;
			if (!next) throw new Error('unexpected ingest call');
			return new Response(JSON.stringify(next.body ?? {}), { status: next.status });
		}
		throw new Error(`unexpected fetch ${u}`);
	};
	fn.calls = calls;
	return fn;
}

function io() {
	const out = [];
	const err = [];
	return { out, err, stdout: (s) => out.push(s), stderr: (s) => err.push(s) };
}

const ITEM = { kind: 'morning', id: 'test:2026-12-14', card: 'weather', body: 'b', postedAt: '2026-12-14T06:30:00-05:00' };

function spec(build = async () => ITEM) {
	return { name: 'test', tokenKey: 'TEST_FEEDER_TOKEN', build };
}

function batch(...results) {
	return { status: 200, body: { results } };
}

async function run(opts) {
	const { file } = opts.setup ?? setup();
	const fetch = opts.fetch ?? fakeFetch();
	const o = io();
	const code = await runFeeder(opts.spec ?? spec(), {
		argv: opts.argv ?? [],
		processEnv: { FEEDERS_ENV_FILE: file },
		fetch,
		now: () => new Date('2026-12-14T11:30:00Z'),
		sleep: async () => {},
		stdout: o.stdout,
		stderr: o.stderr
	});
	return { code, fetch, ...o };
}

function allText(r) {
	return [...r.out, ...r.err, ...r.fetch.calls.telegram.map((c) => JSON.stringify(c.body))].join('\n');
}

test('parseEnv reads KEY=value lines, quotes and comments', () => {
	const env = parseEnv('# c\nA=1\nB="two words"\n\nC=\'x=y\'\nexport D=4\n');
	assert.deepEqual(env, { A: '1', B: 'two words', C: 'x=y', D: '4' });
});

test('ET helpers: date and offset across the UTC day boundary', () => {
	// 03:30 UTC on Dec 15 is 10:30 PM ET on Dec 14.
	assert.equal(etDate(new Date('2026-12-15T03:30:00Z')), '2026-12-14');
	assert.equal(etIso(new Date('2026-12-15T03:30:00Z')), '2026-12-14T22:30:00-05:00');
	// Summer time carries -04:00.
	assert.equal(etIso(new Date('2026-07-01T12:00:00Z')), '2026-07-01T08:00:00-04:00');
});

test('no FEEDERS_ENV_FILE: config exit, nothing posted', async () => {
	const fetch = fakeFetch();
	const o = io();
	const code = await runFeeder(spec(), { argv: [], processEnv: {}, fetch, now: () => new Date(), sleep: async () => {}, stdout: o.stdout, stderr: o.stderr });
	assert.equal(code, EXIT.CONFIG);
	assert.equal(fetch.calls.ingest.length, 0);
});

test('missing token: exits non-zero without posting, one Telegram line', async () => {
	const s = setup();
	writeFileSync(s.file, readFileSync(s.file, 'utf8').replace(/^TEST_FEEDER_TOKEN=.*$/m, ''));
	const r = await run({ setup: s });
	assert.equal(r.code, EXIT.CONFIG);
	assert.equal(r.fetch.calls.ingest.length, 0);
	assert.equal(r.fetch.calls.telegram.length, 1);
	assert.match(r.fetch.calls.telegram[0].body.text, /TEST_FEEDER_TOKEN/);
});

test('dry run prints the item and never posts, even with no token', async () => {
	const s = setup();
	writeFileSync(s.file, readFileSync(s.file, 'utf8').replace(/^TEST_FEEDER_TOKEN=.*$/m, ''));
	const r = await run({ setup: s, argv: ['--dry-run'] });
	assert.equal(r.code, EXIT.OK);
	assert.equal(r.fetch.calls.ingest.length, 0);
	assert.equal(r.fetch.calls.telegram.length, 0);
	assert.match(r.out.join('\n'), /"id": "test:2026-12-14"/);
});

test('201 created: exit 0, Bearer token sent, state file written, token never printed', async () => {
	const s = setup();
	const r = await run({ setup: s, fetch: fakeFetch({ ingest: [batch({ index: 0, status: 201, outcome: 'created', kind: 'morning', id: ITEM.id })] }) });
	assert.equal(r.code, EXIT.OK);
	assert.equal(r.fetch.calls.ingest.length, 1);
	assert.equal(r.fetch.calls.ingest[0].init.headers.authorization, `Bearer ${TOKEN}`);
	assert.deepEqual(r.fetch.calls.ingest[0].body, { items: [ITEM] });
	assert.equal(r.fetch.calls.telegram.length, 0);
	const state = JSON.parse(readFileSync(join(s.state, 'test.json'), 'utf8'));
	assert.equal(state.lastSuccessAt, '2026-12-14T06:30:00-05:00');
	assert.doesNotMatch(allText(r), /SECRET/);
});

test('200 unchanged: exit 0, no Telegram line', async () => {
	const r = await run({ fetch: fakeFetch({ ingest: [batch({ index: 0, status: 200, outcome: 'unchanged' })] }) });
	assert.equal(r.code, EXIT.OK);
	assert.equal(r.fetch.calls.telegram.length, 0);
});

test('409 conflict: left as is, exit 0, no Telegram line', async () => {
	const r = await run({ fetch: fakeFetch({ ingest: [batch({ index: 0, status: 409, outcome: 'conflict', error: 'different content' })] }) });
	assert.equal(r.code, EXIT.OK);
	assert.equal(r.fetch.calls.ingest.length, 1);
	assert.equal(r.fetch.calls.telegram.length, 0);
	assert.match(r.out.join('\n'), /left as is/);
});

test('401: auth exit and one Telegram line, no retry', async () => {
	const r = await run({ fetch: fakeFetch({ ingest: [{ status: 401, body: { error: 'unauthorized' } }] }) });
	assert.equal(r.code, EXIT.AUTH);
	assert.equal(r.fetch.calls.ingest.length, 1);
	assert.equal(r.fetch.calls.telegram.length, 1);
	assert.doesNotMatch(allText(r), /SECRET/);
});

test('422 with no fix hook: invalid exit, one Telegram line', async () => {
	const r = await run({ fetch: fakeFetch({ ingest: [batch({ index: 0, status: 422, outcome: 'invalid', error: 'body is required' })] }) });
	assert.equal(r.code, EXIT.INVALID);
	assert.equal(r.fetch.calls.telegram.length, 1);
	assert.match(r.fetch.calls.telegram[0].body.text, /body is required/);
});

test('422 is fixed once through the fix hook, then posted', async () => {
	const s = spec();
	let fixes = 0;
	s.fix = (item, error) => {
		fixes += 1;
		assert.equal(error, 'too long');
		return { ...item, body: 'short' };
	};
	const r = await run({
		spec: s,
		fetch: fakeFetch({
			ingest: [batch({ index: 0, status: 422, outcome: 'invalid', error: 'too long' }), batch({ index: 0, status: 201, outcome: 'created' })]
		})
	});
	assert.equal(r.code, EXIT.OK);
	assert.equal(fixes, 1);
	assert.equal(r.fetch.calls.ingest[1].body.items[0].body, 'short');
});

test('422 twice: the fix is tried once only', async () => {
	const s = spec();
	s.fix = (item) => ({ ...item, body: 'short' });
	const r = await run({
		spec: s,
		fetch: fakeFetch({
			ingest: [batch({ index: 0, status: 422, outcome: 'invalid', error: 'x' }), batch({ index: 0, status: 422, outcome: 'invalid', error: 'x' })]
		})
	});
	assert.equal(r.code, EXIT.INVALID);
	assert.equal(r.fetch.calls.ingest.length, 2);
	assert.equal(r.fetch.calls.telegram.length, 1);
});

test('503 then 201: retried once, exit 0', async () => {
	const r = await run({ fetch: fakeFetch({ ingest: [{ status: 503, body: {} }, batch({ index: 0, status: 201, outcome: 'created' })] }) });
	assert.equal(r.code, EXIT.OK);
	assert.equal(r.fetch.calls.ingest.length, 2);
});

test('5xx after one retry: unavailable exit, one Telegram line', async () => {
	const r = await run({ fetch: fakeFetch({ ingest: [{ status: 500, body: {} }, { status: 503, body: {} }] }) });
	assert.equal(r.code, EXIT.UNAVAILABLE);
	assert.equal(r.fetch.calls.ingest.length, 2);
	assert.equal(r.fetch.calls.telegram.length, 1);
});

test('network error after one retry: unavailable exit', async () => {
	const r = await run({ fetch: fakeFetch({ ingest: [new TypeError('fetch failed'), new TypeError('fetch failed')] }) });
	assert.equal(r.code, EXIT.UNAVAILABLE);
	assert.equal(r.fetch.calls.ingest.length, 2);
	assert.equal(r.fetch.calls.telegram.length, 1);
});

test('an item-level 503 in a batch is retried once', async () => {
	const r = await run({
		fetch: fakeFetch({ ingest: [batch({ index: 0, status: 503, outcome: 'unavailable' }), batch({ index: 0, status: 200, outcome: 'unchanged' })] })
	});
	assert.equal(r.code, EXIT.OK);
	assert.equal(r.fetch.calls.ingest.length, 2);
});

test('missing source data: data exit, nothing posted, one Telegram line', async () => {
	const r = await run({
		spec: spec(async () => {
			throw new DataError('ECMWF data missing after one retry');
		})
	});
	assert.equal(r.code, EXIT.DATA);
	assert.equal(r.fetch.calls.ingest.length, 0);
	assert.equal(r.fetch.calls.telegram.length, 1);
	assert.match(r.fetch.calls.telegram[0].body.text, /^informed-news test feeder failed: ECMWF data missing/);
});

test('a skip posts nothing and exits 0', async () => {
	const r = await run({ spec: spec(async () => ({ skip: 'not a trading day' })) });
	assert.equal(r.code, EXIT.OK);
	assert.equal(r.fetch.calls.ingest.length, 0);
	assert.match(r.out.join('\n'), /not a trading day/);
});

test('the failure line never carries a secret, even when the error text does', async () => {
	const r = await run({
		spec: spec(async () => {
			throw new DataError(`upstream said ${TOKEN} and ${BOT}`);
		})
	});
	assert.equal(r.fetch.calls.telegram.length, 1);
	assert.equal(r.fetch.calls.telegram[0].body.chat_id, CHAT);
	assert.doesNotMatch(allText(r).replace(/api\.telegram\.org\/bot[^"\s]*/g, ''), /SECRET/);
	assert.match(r.fetch.calls.telegram[0].body.text, /\[redacted\]/);
});

test('more than 100 items are posted in batches of 100', async () => {
	const items = Array.from({ length: 205 }, (_, i) => ({ ...ITEM, id: `test:${i}` }));
	const ok = (n) => batch(...Array.from({ length: n }, (_, i) => ({ index: i, status: 201, outcome: 'created' })));
	const r = await run({ spec: spec(async () => ({ items })), fetch: fakeFetch({ ingest: [ok(100), ok(100), ok(5)] }) });
	assert.equal(r.code, EXIT.OK);
	assert.deepEqual(r.fetch.calls.ingest.map((c) => c.body.items.length), [100, 100, 5]);
});

test('the state file is not written on a dry run', async () => {
	const s = setup();
	await run({ setup: s, argv: ['--dry-run'] });
	assert.equal(existsSync(join(s.state, 'test.json')), false);
});

test('ET helpers on the DST change days', () => {
	// Mar 8, 2026: 2 AM EST becomes 3 AM EDT (07:00 UTC).
	assert.equal(etIso(new Date('2026-03-08T06:59:00Z')), '2026-03-08T01:59:00-05:00');
	assert.equal(etIso(new Date('2026-03-08T07:00:00Z')), '2026-03-08T03:00:00-04:00');
	// Nov 1, 2026: 2 AM EDT becomes 1 AM EST (06:00 UTC); 1:30 happens twice.
	assert.equal(etIso(new Date('2026-11-01T05:30:00Z')), '2026-11-01T01:30:00-04:00');
	assert.equal(etIso(new Date('2026-11-01T06:30:00Z')), '2026-11-01T01:30:00-05:00');
	assert.equal(etDate(new Date('2026-11-01T04:30:00Z')), '2026-11-01');
});

test('an item that fails the feeder\'s own check: invalid exit, nothing posted, one Telegram line', async () => {
	const s = spec();
	s.validate = (item) => (item.body === 'b' ? 'body too plain' : null);
	const r = await run({ spec: s });
	assert.equal(r.code, EXIT.INVALID);
	assert.equal(r.fetch.calls.ingest.length, 0);
	assert.equal(r.fetch.calls.telegram.length, 1);
	assert.match(r.fetch.calls.telegram[0].body.text, /test:2026-12-14 breaks the ingest rules: body too plain/);
});

test('dry run runs the check too: an invalid item exits 4, prints no item, sends no line', async () => {
	const s = spec();
	s.validate = () => 'bad';
	const r = await run({ spec: s, argv: ['--dry-run'] });
	assert.equal(r.code, EXIT.INVALID);
	assert.equal(r.fetch.calls.telegram.length, 0);
	assert.doesNotMatch(r.out.join('\n'), /"id"/);
});

test('results are matched by index, and a short answer is an error', async () => {
	const items = [ITEM, { ...ITEM, id: 'test:b' }];
	const r1 = await run({
		spec: spec(async () => ({ items })),
		fetch: fakeFetch({ ingest: [batch({ index: 1, status: 201, outcome: 'created' }, { index: 0, status: 200, outcome: 'unchanged' })] })
	});
	assert.equal(r1.code, EXIT.OK);
	assert.match(r1.out.join('\n'), /1 unchanged, 1 created|1 created, 1 unchanged/);
	const r2 = await run({ spec: spec(async () => ({ items })), fetch: fakeFetch({ ingest: [batch({ index: 0, status: 201, outcome: 'created' })] }) });
	assert.equal(r2.code, EXIT.ERROR);
	assert.equal(r2.fetch.calls.telegram.length, 1);
});

test('a whole batch refused with 422 is an invalid exit', async () => {
	const r = await run({ fetch: fakeFetch({ ingest: [{ status: 422, body: { error: 'too many rows' } }] }) });
	assert.equal(r.code, EXIT.INVALID);
	assert.match(r.fetch.calls.telegram[0].body.text, /too many rows/);
});

test('a mixed batch: one item 503 and one 422 with a fix, both land on the second try', async () => {
	const s = spec(async () => ({ items: [ITEM, { ...ITEM, id: 'test:b' }] }));
	s.fix = (item) => ({ ...item, body: 'fixed' });
	const r = await run({
		spec: s,
		fetch: fakeFetch({
			ingest: [
				batch({ index: 0, status: 503, outcome: 'unavailable' }, { index: 1, status: 422, outcome: 'invalid', error: 'x' }),
				batch({ index: 0, status: 201, outcome: 'created' }, { index: 1, status: 201, outcome: 'created' })
			]
		})
	});
	assert.equal(r.code, EXIT.OK);
	assert.deepEqual(r.fetch.calls.ingest[1].body.items.map((i) => [i.id, i.body]), [
		['test:2026-12-14', 'b'],
		['test:b', 'fixed']
	]);
});

test('an error in onPosted is an error exit, not a throw', async () => {
	const s = spec();
	s.onPosted = () => {
		throw new Error('boom');
	};
	const r = await run({ spec: s, fetch: fakeFetch({ ingest: [batch({ index: 0, status: 201, outcome: 'created' })] }) });
	assert.equal(r.code, EXIT.ERROR);
	assert.equal(r.fetch.calls.telegram.length, 1);
});

test('a run with nothing new still saves the state', async () => {
	const st = setup();
	const s = spec(async (ctx) => {
		ctx.state.data.seen = ['x'];
		return { items: [] };
	});
	const r = await run({ setup: st, spec: s });
	assert.equal(r.code, EXIT.OK);
	assert.deepEqual(JSON.parse(readFileSync(join(st.state, 'test.json'), 'utf8')).seen, ['x']);
});

test('the failure line is one line, and stderr is redacted too', async () => {
	const r = await run({
		spec: spec(async () => {
			throw new DataError(`line one\nline two ${TOKEN}`);
		})
	});
	assert.doesNotMatch(r.fetch.calls.telegram[0].body.text, /\n/);
	assert.doesNotMatch(r.err.join('\n'), /SECRET/);
});

test('an item-level 503, then a request-level 503 on the re-post, still gets the request retry', async () => {
	const r = await run({
		fetch: fakeFetch({ ingest: [batch({ index: 0, status: 503, outcome: 'unavailable' }), { status: 503, body: {} }, batch({ index: 0, status: 201, outcome: 'created' })] })
	});
	assert.equal(r.code, EXIT.OK);
	assert.equal(r.fetch.calls.ingest.length, 3);
});
