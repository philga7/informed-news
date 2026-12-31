// Story briefs job on the Claude runner (NEWS-482). Rules: docs/feeders/brief.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkReply, runBriefs, standing, unread } from './brief.mjs';
import { numbersIn } from './entries.mjs';
import { EXIT } from '../lib/run.mjs';

// ---------- checks ----------

test('numbers are compared by value, in digits or words', () => {
	const n = (s) => [...numbersIn(s)];
	assert.deepEqual(n('$47B, 1,200 ships, 1.5 percent'), [47e9, 1200, 1.5]);
	assert.deepEqual(n('1.2 million'), n('1,200,000'));
	assert.deepEqual(n('1.2M'), [1.2e6]);
	assert.deepEqual(n('twenty-one ships and three million barrels'), [21, 3e6]);
	assert.deepEqual(n('Fourteen'), [14]);
	assert.deepEqual(n('no one knows; someone said often'), []);
	assert.deepEqual(n('one million'), [1e6]);
	assert.deepEqual(n('5 to 7 million'), [5, 7e6]);
});

const ENTRIES = [
	{ ref: 'e1', id: 'x1', date: '2026-12-28', label: 'official', headline: 'Port authority: 14 ships turned back', changes: ['Up from 9'], sources: ['A', 'B'], links: [] },
	{ ref: 'e2', id: 'x2', date: '2026-12-24', label: 'claim_no_evidence_shown', headline: 'Ministry says the site was empty', sources: ['C'], links: [] },
	{ ref: 'e3', id: 'x3', date: '2026-12-20', label: 'reported', headline: 'War premium stays', body: 'It costs $1.2 million a trip.', sources: ['D'], links: [] }
];
const GOOD = [
	{ text: 'The port authority says fourteen ships were turned back.', entries: ['e1'] },
	{ text: 'The ministry says the site was empty. It has shown no evidence.', entries: ['e2'] },
	{ text: 'A trip still costs $1.2M in war premium.', entries: ['e3', 'e1'] }
];
const reply = (points) => JSON.stringify({ points });
const swap = (over) => checkReply(reply([{ ...GOOD[0], ...over }, GOOD[1], GOOD[2]]), ENTRIES);

test('a good reply comes back with the real entry ids', () => {
	assert.deepEqual(checkReply(reply(GOOD), ENTRIES).points?.map((p) => p.entryIds), [['x1'], ['x2'], ['x3', 'x1']]);
});

test('a reply that breaks a rule is refused with the reason', () => {
	assert.match(checkReply('Here it is', ENTRIES).problem, /not JSON/);
	assert.match(checkReply(reply(GOOD.slice(0, 2)), ENTRIES).problem, /3 to 5 points/);
	assert.match(checkReply(reply([...GOOD, ...GOOD]), ENTRIES).problem, /3 to 5 points/);
	assert.match(swap({ text: ' ' }).problem, /point 1 is empty/);
	assert.match(swap({ text: 'x'.repeat(301) }).problem, /301 characters/);
	assert.match(swap({ text: 'See https://a.example' }).problem, /link/);
	assert.match(swap({ text: 'Ships turned back (e1).' }).problem, /ref/);
	assert.match(swap({ entries: [] }).problem, /cite 1 to 5/);
	assert.match(swap({ entries: ['e9'] }).problem, /"e9"/);
});

test('every number must be in an entry the point cites', () => {
	assert.match(swap({ text: 'Officials say 15 ships were turned back.' }).problem, /number 15/);
	// 1.2 million is in e3, which this point does not cite.
	assert.match(swap({ text: 'It costs $1.2 million.' }).problem, /number 1200000/);
	assert.match(swap({ text: 'It costs $14 billion.' }).problem, /number 14000000000/);
	// The entry's own date, and how many sources it has.
	assert.ok(swap({ text: 'On Dec. 28, 2026, two outlets reported it.' }).points);
	assert.match(swap({ text: 'Twelve ships were turned back.' }).problem, /number 12/);
});

test('standing and unread follow the page: corrected, dated-ahead and older entries do not count', () => {
	const e = (id, day, corrects = null) => ({ id, occurredAt: `2026-12-${day}T10:00:00Z`, corrects });
	const list = [e('ahead', 30), e('fix', 28, 'bad'), e('bad', 27), e('b', 26), e('a', 20), e('old', 10)];
	const shown = standing(list, new Date('2026-12-29T10:00:00Z'));
	assert.deepEqual(shown.map((x) => x.id), ['fix', 'b', 'a', 'old']);
	assert.deepEqual(unread(shown, { readEntryIds: ['a', 'bad'] }).map((x) => x.id), ['fix', 'b']);
	assert.equal(unread(shown, null).length, 4);
	assert.equal(unread(shown, { readEntryIds: ['gone'] }).length, 4);
	// Day-only entries share one time; those past the cut are still older than everything read.
	const day = ['d4', 'd3', 'd2', 'd1'].map((id) => ({ id, occurredAt: '2026-12-20T00:00:00.000Z' }));
	assert.deepEqual(unread(day, { readEntryIds: ['d3'] }).map((x) => x.id), ['d4']);
});

// ---------- the job ----------

const DAY = '2026-12-29';
const at = (et) => new Date(`${DAY}T${et}:00-05:00`);

function setup(over = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'brief-'));
	const file = join(dir, 'env');
	const env = {
		INGEST_BASE_URL: 'https://site.example',
		BRIEF_FEEDER_TOKEN: 'tok-brief-SECRET',
		ANTHROPIC_API_KEY: 'sk-ant-SECRET',
		RUNNER_MODEL: 'claude-other-jobs',
		RUNNER_DAILY_CAP_USD: 5,
		RUNNER_PRICE_INPUT_PER_MTOK: 2,
		RUNNER_PRICE_CACHE_READ_PER_MTOK: 0.1,
		RUNNER_PRICE_OUTPUT_PER_MTOK: 10,
		RUNNER_PRICE_SEARCH_PER_1K: 10,
		BRIEFS: 'on',
		BRIEF_MODEL: 'claude-briefs',
		BRIEF_DAILY_LIMIT_USD: 1,
		BRIEF_PRICE_INPUT_PER_MTOK: 4,
		BRIEF_PRICE_CACHE_READ_PER_MTOK: 0.2,
		BRIEF_PRICE_OUTPUT_PER_MTOK: 20,
		TELEGRAM_BOT_TOKEN: '1:SECRET',
		TELEGRAM_CHAT_ID: '-1009',
		FEEDERS_STATE_DIR: `${dir}/state`,
		...over
	};
	writeFileSync(file, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n'));
	mkdirSync(join(dir, 'state'));
	const log = join(dir, 'state', 'spend.log');
	return { file, spend: () => readFileSync(log, 'utf8'), spent: (text) => writeFileSync(log, text) };
}

const entry = (id, day, over = {}) => ({ id, occurredAt: `2026-12-${day}T15:00:00.000Z`, precision: 'time', label: 'reported', headline: `Headline ${id}`, changes: [], corrects: null, sources: [{ label: 'Wire', url: `https://wire.example/${id}` }], ...over });
const story = (id, entries, over = {}) => ({ id, role: 'hub', hubId: null, title: `Story ${id}`, status: 'active', nowSummary: 'Now.', nextCheckAt: '2026-12-30T14:00:00.000Z', ownerUserId: null, removedAt: null, panels: [], entries, ...over });
const three = (p) => [entry(`${p}3`, 28), entry(`${p}2`, 27), entry(`${p}1`, 26)];
const POINTS = [1, 2, 3].map((i) => ({ text: `Outlets report point ${['A', 'B', 'C'][i - 1]}.`, entries: [`e${i}`] }));

function world(stories, { replies = [reply(POINTS)], stop = 'end_turn', onClaude = () => {} } = {}) {
	const byId = new Map(stories.map((s) => [s.id, s]));
	const calls = { claude: [], posts: [], telegram: [] };
	const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
	const fn = async (url, init = {}) => {
		const u = new URL(String(url));
		if (u.hostname === 'api.telegram.org') {
			calls.telegram.push(JSON.parse(init.body).text);
			return json({ ok: true });
		}
		if (u.hostname === 'api.anthropic.com') {
			calls.claude.push(JSON.parse(init.body));
			onClaude(byId, calls.claude.length);
			const text = replies[Math.min(calls.claude.length, replies.length) - 1];
			if (text instanceof Response) return text.clone();
			return json({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], stop_reason: stop, usage: { input_tokens: 20_000, output_tokens: 3_000 } });
		}
		assert.equal(init.headers.authorization, 'Bearer tok-brief-SECRET');
		const parts = u.pathname.split('/').slice(3).map(decodeURIComponent);
		if (init.method === 'POST') {
			const [item] = JSON.parse(init.body).items;
			calls.posts.push(item);
			byId.get(item.id).panels = [...byId.get(item.id).panels.filter((p) => p.id !== item.panels[0].id), ...item.panels];
			return json({ results: [{ index: 0, status: 200, outcome: 'updated' }] });
		}
		if (parts[0] === 'story' && parts.length === 1) {
			return json({ items: stories.map((s) => ({ id: s.id, title: s.title, status: s.status, removed: s.removedAt !== null })), nextCursor: null });
		}
		if (parts[0] === 'story' && parts[2] === 'entries') return json({ items: byId.get(parts[1]).entries.filter((e) => !e.removedAt) });
		if (parts[0] === 'story') {
			const found = byId.get(parts[1]);
			return found ? json({ item: { ...found, entries: undefined } }) : json({}, 404);
		}
		if (parts[0] === 'entry') {
			const all = stories.flatMap((s) => s.entries);
			const found = all.find((e) => e.id === parts[1]);
			return found ? json({ item: { body: null, artifactIds: [], removedAt: null, correctedBy: all.find((e) => e.corrects === found.id)?.id ?? null, ...found } }) : json({}, 404);
		}
		if (parts[0] === 'artifact') return json({ item: { id: parts[1], issuer: 'Court', title: 'Order', reference: 'No. 7', removedAt: null } });
		throw new Error(`unexpected ${u}`);
	};
	return Object.assign(fn, { calls, byId });
}

async function run(e, fetch, { now = at('08:10'), argv = [] } = {}) {
	const out = [];
	const print = (s) => out.push(s);
	const code = await runBriefs({ argv, processEnv: { FEEDERS_ENV_FILE: e.file }, fetch, now: () => now, sleep: async () => {}, stdout: print, stderr: print });
	return { code, out: out.join('\n') };
}

test('a due story gets a brief: its own model and prices, the story fields sent back, the spend named', async () => {
	const e = setup();
	const f = world([story('s', three('s'))]);
	const { code, out } = await run(e, f);
	assert.equal(code, EXIT.OK, out);
	const [call] = f.calls.claude;
	assert.equal(call.model, 'claude-briefs');
	assert.equal(call.output_config.effort, 'medium');
	assert.equal(call.output_config.format.type, 'json_schema');
	assert.equal(call.tools, undefined);
	const [post] = f.calls.posts;
	assert.equal(post.nextCheckAt, '2026-12-30T14:00:00.000Z');
	assert.deepEqual(post.panels, [
		{
			id: 's:p-brief',
			kind: 'brief',
			title: 'Brief',
			payload: { writtenAt: '2026-12-29T08:10:00-05:00', readEntryIds: ['s3', 's2', 's1'], points: POINTS.map((p, i) => ({ text: p.text, entryIds: [`s${3 - i}`] })) },
			sort: 9
		}
	]);
	// 20,000 in at $4 and 3,000 out at $20 a million.
	assert.equal(e.spend(), `${DAY} 0.140000 brief\n`);
	assert.equal(f.calls.telegram.length, 0);
});

test('switched off: nothing is read; a dry run needs no switch', async () => {
	for (const BRIEFS of ['', 'off']) {
		const { code } = await run(setup({ BRIEFS }), () => assert.fail('no fetch'));
		assert.equal(code, EXIT.OK);
	}
	const f = world([story('s', three('s'))]);
	const { out } = await run(setup({ BRIEFS: '' }), f, { now: at('16:00'), argv: ['--dry-run', '--any-time'] });
	assert.equal(f.calls.claude.length, 1);
	assert.equal(f.calls.posts.length, 0);
	assert.match(out, /1\. Outlets report point A\.\n {3}label: reported\n {3}- 2026-12-28 \[reported\] Headline s3\n {7}https:\/\/wire\.example\/s3/);
});

const OUTSIDE = /outside 8:00 to 8:30 AM ET \(the other cron hour covers this season\); nothing to do/;

test('the job writes from 8:00 to 8:30 AM ET; outside that it reads nothing and says why', async () => {
	for (const time of ['08:00', '08:10', '08:30']) {
		const f = world([story('s', three('s'))]);
		await run(setup(), f, { now: at(time) });
		assert.equal(f.calls.posts.length, 1, time);
	}
	for (const time of ['05:05', '07:10', '07:59', '08:31', '09:10']) {
		const { code, out } = await run(setup(), () => assert.fail('no fetch'), { now: at(time) });
		assert.equal(code, EXIT.OK, time);
		assert.match(out, OUTSIDE, time);
	}
});

test('of the cron line\'s two UTC times, exactly one is in the window, winter and summer', async () => {
	for (const [date, hour] of [['2026-12-29', '13'], ['2026-07-15', '12']]) {
		const inside = [];
		for (const utc of ['12', '13']) {
			const { out } = await run(setup(), world([]), { now: new Date(`${date}T${utc}:10:00Z`) });
			if (!OUTSIDE.test(out)) inside.push(utc);
		}
		assert.deepEqual(inside, [hour], date);
	}
});

test("today's cron line, which passes --any-time, still writes at 8:10", async () => {
	const f = world([story('s', three('s'))]);
	await run(setup(), f, { argv: ['--any-time'] });
	assert.equal(f.calls.posts.length, 1);
});

test('a dry run of a named story works at any hour, with no --any-time', async () => {
	const f = world([story('s', three('s'))]);
	await run(setup(), f, { now: at('16:00'), argv: ['--dry-run', '--story', 's'] });
	assert.equal(f.calls.claude.length, 1);
	assert.equal(f.calls.posts.length, 0);
});

test('a private, closed or removed story is never sent to Claude, named or not', async () => {
	const stories = () => [story('p', three('p'), { ownerUserId: 'u1' }), story('c', three('c'), { status: 'closed' }), story('r', three('r'), { removedAt: '2026-12-01T00:00:00Z' })];
	const f = world(stories());
	await run(setup(), f);
	const g = world(stories());
	const { out } = await run(setup(), g, { argv: ['--dry-run', '--story', 'p', '--story', 'c', '--story', 'r'] });
	assert.equal(f.calls.claude.length + g.calls.claude.length, 0);
	assert.match(out, /p: skipped: it is private/);
});

test('a story made private while Claude writes is not posted', async () => {
	const f = world([story('s', three('s'))], { onClaude: (byId) => (byId.get('s').ownerUserId = 'u1') });
	const { out } = await run(setup(), f);
	assert.equal(f.calls.posts.length, 0);
	assert.match(out, /made private/);

	// Nor sent again, when the first reply is refused.
	const g = world([story('s', three('s'))], { replies: ['no'], onClaude: (byId) => (byId.get('s').ownerUserId = 'u1') });
	const again = await run(setup(), g);
	assert.equal(g.calls.claude.length, 1);
	assert.equal(g.calls.posts.length, 0);
	assert.match(again.out, /no second try: it was made private/);
});

const briefed = (id, entries, read, over) => story(id, entries, { panels: [{ id: `${id}:p-brief`, kind: 'brief', payload: { writtenAt: '2026-12-28T08:10:00-05:00', readEntryIds: read, points: [{ text: 't', entryIds: [read[0]] }] } }], ...over });

test('due: 3 new entries, or a cited entry removed or corrected; the most new entries first', async () => {
	const more = (p) => [entry(`${p}5`, 29, { occurredAt: '2026-12-29T09:00:00.000Z' }), entry(`${p}4`, 28), ...three(p)];
	const f = world([
		briefed('quiet', more('q'), ['q3', 'q2', 'q1']), // 2 new
		briefed('gone', [entry('g3', 28, { removedAt: 'x' }), entry('g2', 27), entry('g1', 26), entry('g0', 25)], ['g3', 'g2', 'g1', 'g0']),
		briefed('fixed', [entry('fx', 28, { corrects: 'f3' }), ...three('f')], ['f3', 'f2', 'f1']),
		briefed('busy', more('b'), ['b2', 'b1']), // 3 new
		story('few', three('w').slice(1))
	]);
	const { out } = await run(setup(), f);
	assert.match(out, /3 due: busy \(3 new\), fixed \(1 new\), gone \(0 new\)/);
	assert.deepEqual(f.calls.posts.map((p) => p.id), ['busy', 'fixed', 'gone']);
	// The corrected and the removed entry are not among those read.
	assert.deepEqual(f.calls.posts[1].panels[0].payload.readEntryIds, ['fx', 'f2', 'f1']);
	assert.deepEqual(f.calls.posts[2].panels[0].payload.readEntryIds, ['g2', 'g1', 'g0']);
});

test('a correction dated ahead changes nothing until its time; too few entries left is not due', async () => {
	const ahead = entry('s4', 30, { corrects: 's3' });
	const f = world([briefed('s', [ahead, ...three('s')], ['s3', 's2', 's1']), briefed('few', three('w').slice(1), ['w3', 'w2', 'w1'])]);
	assert.match((await run(setup(), f)).out, /no story needs a new brief/);
	const g = world([story('s', [ahead, ...three('s')])]);
	await run(setup(), g);
	assert.deepEqual(g.calls.posts[0].panels[0].payload.readEntryIds, ['s3', 's2', 's1']);
	const later = await run(setup(), f, { now: new Date('2026-12-31T08:10:00-05:00') });
	assert.match(later.out, /1 due: s /);
});

test('Claude is sent labels, sources and records, under short names and without entry ids', async () => {
	const f = world([story('s', [entry('s3', 28, { body: 'Body text.', artifactIds: ['a1'] }), ...three('s').slice(1)])]);
	await run(setup(), f);
	const sent = f.calls.claude[0].messages[0].content;
	assert.match(sent, /"ref": "e1"/);
	assert.match(sent, /Body text\./);
	assert.match(sent, /Court: Order \(No\. 7\)/);
	assert.match(sent, /"Wire"/);
	assert.doesNotMatch(sent, /"s3"/);
});

test('a refused reply gets one more try, told why', async () => {
	const bad = reply([{ text: 'Officials say 99 ships.', entries: ['e1'] }, POINTS[1], POINTS[2]]);
	const f = world([story('s', three('s'))], { replies: [bad, reply(POINTS)] });
	const { code } = await run(setup(), f);
	assert.equal(code, EXIT.OK);
	assert.match(f.calls.claude[1].messages[0].content, /refused: point 1 has the number 99/);
	assert.doesNotMatch(f.calls.claude[1].messages[0].content, /99 ships/);
	assert.equal(f.calls.posts.length, 1);
});

test('refused twice: nothing is posted, the other stories go on, and one Telegram line says so', async () => {
	const f = world([story('a', [entry('a4', 28), ...three('a')]), story('b', three('b'))], { replies: ['no', 'no', reply(POINTS)] });
	const { code } = await run(setup(), f);
	assert.equal(code, EXIT.INVALID);
	assert.deepEqual(f.calls.posts.map((p) => p.id), ['b']);
	assert.deepEqual(f.calls.telegram, ['informed-news brief failed: a (the reply is not JSON). An earlier brief stays up']);
});

test('a declined reply is not asked for again; one that stopped early is', async () => {
	const declined = world([story('s', three('s'))], { stop: 'refusal' });
	assert.equal((await run(setup(), declined)).code, EXIT.INVALID);
	assert.equal(declined.calls.claude.length, 1);
	for (const stop of ['max_tokens', 'schema_enforcement_failed']) {
		const f = world([story('s', three('s'))], { stop });
		assert.match((await run(setup(), f)).out, new RegExp(stop));
		assert.equal(f.calls.claude.length, 2);
		assert.equal(f.calls.posts.length, 0);
	}
});

test('a Claude or site failure stops the run instead of failing on every story', async () => {
	const down = new Response(JSON.stringify({ error: { type: 'authentication_error', message: 'bad key' } }), { status: 401 });
	const f = world([story('a', three('a')), story('b', three('b'))], { replies: [down] });
	const { code } = await run(setup(), f);
	assert.equal(code, EXIT.CLAUDE);
	assert.equal(f.calls.claude.length, 1);
	assert.equal(f.calls.telegram.length, 1);
});

test("the briefs' own limit counts only briefs, and the shared cap counts every job", async () => {
	const two = () => world([story('a', three('a')), story('b', three('b'))]);
	const others = setup();
	others.spent(`${DAY} 3.5\n${DAY} 0.9 osint\n2026-12-28 9 brief\n`);
	const f = two();
	await run(others, f);
	assert.equal(f.calls.claude.length, 2);

	const near = setup();
	near.spent(`${DAY} 0.9 brief\n`);
	const g = two();
	const { code, out } = await run(near, g);
	assert.equal(code, EXIT.OK);
	assert.equal(g.calls.claude.length, 1);
	assert.match(out, /daily limit of \$1\.00 is reached; 1 left/);
	assert.equal(g.calls.telegram.length, 0);

	const full = setup();
	full.spent(`${DAY} 5\n`);
	const h = two();
	await run(full, h);
	assert.equal(h.calls.claude.length, 0);
	assert.match(h.calls.telegram[0], /spend cap/);
});

test('a missing brief setting exits 2 before any Claude call, and --story needs a dry run', async () => {
	const f = world([story('s', three('s'))]);
	const { code, out } = await run(setup({ BRIEF_MODEL: '' }), f);
	assert.equal(code, EXIT.CONFIG);
	assert.match(out, /BRIEF_MODEL is not set/);
	assert.equal((await run(setup(), f, { argv: ['--story', 's'] })).code, EXIT.CONFIG);
	assert.equal(f.calls.claude.length, 0);
});
