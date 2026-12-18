// OSINT card job on the Claude runner (NEWS-419). Rules: docs/feeders/osint.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadSources, checkOsint, parseOsintReply, runOsint, BODY_MIN, BODY_MAX } from './osint.mjs';
import { EXIT } from '../lib/run.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCES = JSON.parse(readFileSync(join(here, '..', 'osint', 'sources.json'), 'utf8'));
const ALL = Object.values(SOURCES.groups).flat();

// ---------- the source list ----------

test('the fixed source list is config, as agreed: 17 sites in four groups (NEWS-474 dropped the wires)', () => {
	const list = loadSources();
	assert.equal(list.length, 17);
	assert.deepEqual(list, ALL);
	assert.ok(list.includes('thedrive.com/the-war-zone'));
	assert.deepEqual(Object.keys(SOURCES.groups), ['Defense', 'Geopolitics', 'Investigations and cyber', 'Government']);
});

test('the list names no site that blocks Anthropic\'s crawler (NEWS-474)', () => {
	// Anthropic's web search refuses the whole request (HTTP 400, "not accessible to our user agent") when
	// allowed_domains names one of these, so one such entry stops the OSINT card every day (Dec 18, 2026).
	const BLOCKED = ['reuters.com', 'apnews.com'];
	const blocked = (d) => {
		const host = d.split('/')[0]; // an entry may carry a path
		return BLOCKED.find((b) => host === b || host.endsWith(`.${b}`));
	};
	for (const d of ['reuters.com', 'apnews.com/hub/x', 'www.reuters.com/world']) assert.ok(blocked(d), d);
	assert.equal(blocked('notreuters.com'), undefined);
	for (const d of loadSources()) assert.equal(blocked(d), undefined, `${d}: web search can't read it; see docs/feeders/osint.md`);
});

test('a bad entry in the list is refused: no scheme, no spaces, no duplicates', () => {
	const dir = mkdtempSync(join(tmpdir(), 'osint-src-'));
	const write = (groups) => {
		const f = join(dir, `${Math.random()}.json`);
		writeFileSync(f, JSON.stringify({ groups }));
		return f;
	};
	assert.throws(() => loadSources(write({ A: ['https://reuters.com'] })), /bare domain/);
	assert.throws(() => loadSources(write({ A: ['reuters .com'] })), /bare domain/);
	assert.throws(() => loadSources(write({ A: ['reuters.com'], B: ['reuters.com'] })), /twice/);
	assert.throws(() => loadSources(write({})), /empty/);
});

// ---------- output checks ----------

const GOOD_BODY = 'Iran and the US resumed indirect talks in Oman as CENTCOM moved a second carrier group into the Arabian Sea on Sunday.';

test('output checks: length about 120 to 150 characters, one or two sentences, Watch line starting lowercase', () => {
	assert.ok(GOOD_BODY.length >= 110 && GOOD_BODY.length <= 160, String(GOOD_BODY.length));
	assert.equal(checkOsint({ body: GOOD_BODY, watch: 'whether the carrier stays past Friday.' }), null);
	assert.match(checkOsint({ body: 'Too short.', watch: 'x' }), /characters/);
	assert.match(checkOsint({ body: 'x'.repeat(BODY_MAX + 1), watch: 'x' }), /characters/);
	assert.match(checkOsint({ body: 'One thing happened today in the region. Another thing happened too. And a third thing happened as well, quite late.', watch: 'x' }), /sentences/);
	assert.match(checkOsint({ body: GOOD_BODY, watch: 'Whether the carrier stays.' }), /lowercase/);
	assert.match(checkOsint({ body: GOOD_BODY, watch: '' }), /Watch/);
	assert.match(checkOsint({ body: `${GOOD_BODY.slice(0, 100)} reuters.com.`, watch: 'x' }), /link/);
	assert.match(checkOsint({ body: GOOD_BODY, watch: 'see https://x.example' }), /link/);
	assert.equal(BODY_MIN, 110);
	assert.equal(BODY_MAX, 160);
});

test('the reply is JSON with body and watch only', () => {
	assert.deepEqual(parseOsintReply('```json\n{"body": "b", "watch": "w"}\n```'), { body: 'b', watch: 'w' });
	assert.equal(parseOsintReply('no json'), null);
	assert.equal(parseOsintReply('{"body": "b"}'), null);
	assert.equal(parseOsintReply('{"body": "b", "watch": "w", "x": 1}'), null);
});

// ---------- the job ----------

const at = (ymd, et) => new Date(`${ymd}T${et}:00-05:00`);
const MON = '2026-12-14';

function env() {
	const dir = mkdtempSync(join(tmpdir(), 'osint-'));
	const file = join(dir, 'env');
	writeFileSync(
		file,
		[
			'INGEST_BASE_URL=https://site.example',
			'OSINT_FEEDER_TOKEN=tok-osint-SECRET',
			'ANTHROPIC_API_KEY=sk-ant-SECRET',
			'RUNNER_MODEL=claude-test',
			'RUNNER_DAILY_CAP_USD=5',
			'RUNNER_PRICE_INPUT_PER_MTOK=2',
			'RUNNER_PRICE_CACHE_READ_PER_MTOK=0.1',
			'RUNNER_PRICE_OUTPUT_PER_MTOK=10',
			'RUNNER_PRICE_SEARCH_PER_1K=10',
			'TELEGRAM_BOT_TOKEN=1:SECRET',
			'TELEGRAM_CHAT_ID=-1009',
			`FEEDERS_STATE_DIR=${dir}/state`
		].join('\n')
	);
	return { dir, file };
}

function site({ replies = [{ body: GOOD_BODY, watch: 'whether the carrier stays past Friday.' }], existing = {} } = {}) {
	const calls = { reads: [], claude: [], ingest: [], telegram: [] };
	const queue = [...replies];
	const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
	const fn = async (url, init = {}) => {
		const u = new URL(String(url));
		if (u.hostname === 'site.example') {
			assert.equal(init.headers?.authorization, 'Bearer tok-osint-SECRET');
			if (u.pathname.startsWith('/api/ingest/morning/')) {
				const id = decodeURIComponent(u.pathname.split('/').pop());
				calls.reads.push(id);
				return existing[id] ? json({ kind: 'morning', item: existing[id] }) : json({ error: 'not found' }, 404);
			}
			if (u.pathname === '/api/ingest') {
				const body = JSON.parse(init.body);
				calls.ingest.push(body);
				return json({ results: body.items.map((_, index) => ({ index, status: 201, outcome: 'created' })) });
			}
		}
		if (u.hostname === 'api.anthropic.com') {
			const body = JSON.parse(init.body);
			calls.claude.push(body);
			const r = queue.length > 1 ? queue.shift() : queue[0];
			if (typeof r === 'number') return json({ type: 'error', error: { type: 'api_error' } }, r);
			const text = typeof r === 'string' ? r : '```json\n' + JSON.stringify(r) + '\n```';
			return json({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 5000, output_tokens: 200, server_tool_use: { web_search_requests: 4 } } });
		}
		if (u.hostname === 'api.telegram.org') {
			calls.telegram.push(JSON.parse(init.body));
			return json({ ok: true });
		}
		throw new Error(`unexpected ${u}`);
	};
	fn.calls = calls;
	return fn;
}

async function run(e, fetch, now, argv = []) {
	const out = [];
	const code = await runOsint({ argv, processEnv: { FEEDERS_ENV_FILE: e.file }, fetch, now: () => now, sleep: async () => {}, stdout: (s) => out.push(s), stderr: (s) => out.push(s) });
	return { code, out };
}

test('weekday versus weekend', async () => {
	const f = site();
	const r = await run(env(), f, at(MON, '06:10'));
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 1);
	for (const day of ['2026-12-19', '2026-12-20']) {
		const g = site();
		const s = await run(env(), g, at(day, '06:10'));
		assert.equal(s.code, EXIT.OK);
		assert.equal(g.calls.claude.length, 0);
		assert.equal(g.calls.ingest.length, 0);
		assert.match(s.out.join('\n'), /weekend/);
	}
});

test('the prompt uses only the fixed source list: web search is limited to it, and the prompt names it', async () => {
	const f = site();
	await run(env(), f, at(MON, '06:10'));
	const call = f.calls.claude[0];
	assert.deepEqual(call.tools.map((t) => t.name), ['web_search']);
	assert.deepEqual(call.tools[0].allowed_domains, ALL);
	for (const d of ALL) assert.ok(call.system.includes(d), d);
	assert.match(call.system, /only these sources/i);
});

test('the posted card: osint:<today>, body and a Watch line', async () => {
	const f = site();
	await run(env(), f, at(MON, '06:10'));
	const [item] = f.calls.ingest[0].items;
	assert.deepEqual(item, {
		kind: 'morning',
		id: `osint:${MON}`,
		card: 'osint',
		postedAt: `${MON}T06:10:00-05:00`,
		body: GOOD_BODY,
		data: { watch: 'whether the carrier stays past Friday.' }
	});
});

test('a reply that breaks the rules is asked again once; a second miss posts nothing, one Telegram line', async () => {
	const bad = { body: 'Too short.', watch: 'Capitalized.' };
	const f = site({ replies: [bad, { body: GOOD_BODY, watch: 'whether talks hold.' }] });
	const r = await run(env(), f, at(MON, '06:10'));
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.claude.length, 2);
	assert.match(f.calls.claude[1].messages.at(-1).content, /characters/);
	assert.doesNotMatch(f.calls.claude[1].messages.at(-1).content, /Too short\./); // its earlier text is not sent back
	assert.equal(f.calls.ingest[0].items[0].data.watch, 'whether talks hold.');

	const g = site({ replies: [bad, bad] });
	const s = await run(env(), g, at(MON, '06:10'));
	assert.equal(s.code, EXIT.INVALID);
	assert.equal(g.calls.claude.length, 2);
	assert.equal(g.calls.ingest.length, 0);
	assert.equal(g.calls.telegram.length, 1);
});

test('already posted today: no second post', async () => {
	const e = env();
	await run(e, site(), at(MON, '06:10'));
	const f = site();
	await run(e, f, at(MON, '06:12'));
	assert.equal(f.calls.claude.length, 0);
	assert.equal(f.calls.ingest.length, 0);
	// News Desk's card (before cutover), even removed, also counts.
	const g = site({ existing: { [`grok:morning:osint:${MON}`]: { id: `grok:morning:osint:${MON}`, removedAt: '2026-12-14T11:00:00.000Z' } } });
	await run(env(), g, at(MON, '06:10'));
	assert.equal(g.calls.claude.length, 0);
});

test('outside 6:05 to 6:30 AM ET it does nothing (two cron lines cover EST and EDT)', async () => {
	for (const t of ['05:10', '07:10']) {
		const f = site();
		await run(env(), f, at(MON, t));
		assert.equal(f.calls.reads.length, 0, t);
	}
	const f = site();
	await run(env(), f, at(MON, '12:00'), ['--dry-run', '--any-time']);
	assert.equal(f.calls.claude.length, 1);
});

test('failure sends one Telegram line (Claude down)', async () => {
	const f = site({ replies: [500] });
	const r = await run(env(), f, at(MON, '06:10'));
	assert.equal(r.code, EXIT.CLAUDE);
	assert.equal(f.calls.telegram.length, 1);
	assert.doesNotMatch(f.calls.telegram[0].text, /SECRET/);
});

test('the shared spend cap stops it', async () => {
	const e = env();
	const { mkdirSync } = await import('node:fs');
	mkdirSync(join(e.dir, 'state'), { recursive: true });
	writeFileSync(join(e.dir, 'state', 'spend.log'), `${MON} 5.01\n`);
	const f = site();
	const r = await run(e, f, at(MON, '06:10'));
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.claude.length, 0);
	assert.match(f.calls.telegram[0].text, /spend cap/);
});

test('dry run posts nothing and does not count as posted', async () => {
	const e = env();
	const f = site();
	const r = await run(e, f, at(MON, '06:10'), ['--dry-run']);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 0);
	assert.match(r.out.join('\n'), /"id": "osint:2026-12-14"/);
	const g = site();
	await run(e, g, at(MON, '06:11'));
	assert.equal(g.calls.ingest.length, 1);
});

test('more output checks: U.S. and decimals pass; .mil domains, "watch:" and a plain "no." are caught', () => {
	const ok = 'U.S. Navy moved a second carrier into the Arabian Sea as talks with Iran resumed in Oman; oil rose 1.5% on the news.';
	assert.equal(checkOsint({ body: ok, watch: 'whether the carrier stays.' }), null);
	assert.match(checkOsint({ body: `${ok.slice(0, 100)} per CENTCOM.mil today.`, watch: 'x y' }), /link/);
	assert.match(checkOsint({ body: ok, watch: 'watch: whether it holds.' }), /Watch/);
	assert.match(checkOsint({ body: 'Iran said no to new talks this week. Talks stalled after the strike. Oman will host again when both sides agree.', watch: 'x' }), /sentences/);
});

test('EDT and the window edges: 6:05 and 6:30 act, 6:04 and 6:31 do not; the June 10:10 UTC run acts', async () => {
	for (const [t, acts] of [['06:04', false], ['06:05', true], ['06:30', true], ['06:31', false]]) {
		const f = site();
		await run(env(), f, at(MON, t));
		assert.equal(f.calls.claude.length, acts ? 1 : 0, t);
	}
	const jun = site();
	const r = await run(env(), jun, new Date('2026-06-15T10:10:00Z')); // 6:10 AM EDT, a Monday
	assert.equal(r.code, EXIT.OK);
	assert.equal(jun.calls.ingest[0].items[0].postedAt, '2026-06-15T06:10:00-04:00');
	const late = site();
	await run(env(), late, new Date('2026-06-15T11:10:00Z')); // 7:10 AM EDT
	assert.equal(late.calls.claude.length, 0);
});

test('osint:<today> already on the site: no Claude call', async () => {
	const f = site({ existing: { [`osint:${MON}`]: { id: `osint:${MON}` } } });
	await run(env(), f, at(MON, '06:10'));
	assert.equal(f.calls.claude.length, 0);
});

test('a refused post (422): one line, and the day is not marked posted, so the 6:25 run tries again', async () => {
	const e = env();
	const f = site();
	const refuse = async (url, init) =>
		String(url).endsWith('/api/ingest') && init?.method === 'POST'
			? new Response(JSON.stringify({ results: [{ index: 0, status: 422, outcome: 'invalid', error: 'x' }] }), { status: 200 })
			: f(url, init);
	refuse.calls = f.calls;
	const r = await run(e, refuse, at(MON, '06:10'));
	assert.equal(r.code, EXIT.INVALID);
	assert.equal(f.calls.telegram.length, 1);
	const g = site();
	await run(e, g, at(MON, '06:25'));
	assert.equal(g.calls.ingest.length, 1);
});

test('a 409 on the post: left as is, and the day counts as posted', async () => {
	const e = env();
	const f = site();
	const conflict = async (url, init) =>
		String(url).endsWith('/api/ingest') && init?.method === 'POST'
			? new Response(JSON.stringify({ results: [{ index: 0, status: 409, outcome: 'conflict', error: 'x' }] }), { status: 200 })
			: f(url, init);
	conflict.calls = f.calls;
	const r = await run(e, conflict, at(MON, '06:10'));
	assert.equal(r.code, EXIT.OK);
	assert.match(r.out.join('\n'), /left as is/);
	const g = site();
	await run(e, g, at(MON, '06:25'));
	assert.equal(g.calls.claude.length, 0);
});

test('--any-time also lets a manual dry run through on a weekend', async () => {
	const f = site();
	const r = await run(env(), f, at('2026-12-19', '12:00'), ['--dry-run', '--any-time']);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.claude.length, 1);
	assert.equal(f.calls.ingest.length, 0);
});

test('--any-time without --dry-run never posts a weekend card', async () => {
	const f = site();
	const r = await run(env(), f, at('2026-12-19', '12:00'), ['--any-time']);
	assert.equal(r.code, EXIT.OK);
	assert.equal(f.calls.claude.length, 0);
	assert.equal(f.calls.ingest.length, 0);
});
