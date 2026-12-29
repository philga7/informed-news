// BLUF card job on the Claude runner (NEWS-418). Rules: docs/feeders/bluf.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expectedCards, checkBluf, countSentences, trimBluf, runBluf, BLUF_MAX } from './bluf.mjs';
import { EXIT } from '../lib/run.mjs';

// ---------- expected cards ----------

test('expected cards by day type: weekday trading day, weekday holiday, weekend', () => {
	assert.deepEqual(expectedCards('2026-12-14'), ['weather', 'osint', 'market']); // Monday
	assert.deepEqual(expectedCards('2026-12-25'), ['weather', 'osint']); // Christmas, a Friday
	assert.deepEqual(expectedCards('2026-12-19'), ['weather']); // Saturday
	assert.deepEqual(expectedCards('2026-12-20'), ['weather']); // Sunday
});

// ---------- output checks ----------

test('sentence count ignores abbreviations and decimals', () => {
	assert.equal(countSentences('The U.S. Navy moved. Oil rose 1.5% today. Rain is likely.'), 3);
	assert.equal(countSentences('One sentence only'), 1);
	assert.equal(countSentences('Why? Because. Yes!'), 3);
});

test('output checks: 3 sentences or fewer, at most 320 characters, no links', () => {
	assert.equal(checkBluf('Freeze warning tonight in Dahlonega. Stocks closed mixed. Iran talks resume Tuesday.'), null);
	assert.match(checkBluf('One. Two. Three. Four.'), /3 sentences/);
	assert.match(checkBluf(`${'x'.repeat(BLUF_MAX)} more.`), /characters/);
	assert.match(checkBluf('See https://example.com for more.'), /link/);
	assert.match(checkBluf('See www.example.com now.'), /link/);
	assert.match(checkBluf('Read [this](/x) now.'), /link/);
	assert.match(checkBluf('   '), /empty/);
	assert.equal(BLUF_MAX, 320);
});

// ---------- the job ----------

const DAY = '2026-12-14';
const at = (et) => new Date(`${DAY}T${et}:00-05:00`);

function env() {
	const dir = mkdtempSync(join(tmpdir(), 'bluf-'));
	const file = join(dir, 'env');
	writeFileSync(
		file,
		[
			'INGEST_BASE_URL=https://site.example',
			'BLUF_FEEDER_TOKEN=tok-bluf-SECRET',
			'ANTHROPIC_API_KEY=sk-ant-SECRET',
			'RUNNER_MODEL=claude-test',
			'RUNNER_DAILY_CAP_USD=2',
			'RUNNER_PRICE_INPUT_PER_MTOK=3',
			'RUNNER_PRICE_CACHE_READ_PER_MTOK=0.3',
			'RUNNER_PRICE_OUTPUT_PER_MTOK=15',
			'RUNNER_PRICE_SEARCH_PER_1K=10',
			'TELEGRAM_BOT_TOKEN=1:SECRET',
			'TELEGRAM_CHAT_ID=-1009',
			`FEEDERS_STATE_DIR=${dir}/state`
		].join('\n')
	);
	return { dir, file };
}

const CARDS = {
	[`weather:${DAY}`]: { id: `weather:${DAY}`, card: 'weather', body: 'Today: Sunny, high near 57.', postedAt: `${DAY}T06:05:00-05:00`, data: { locations: [{ name: 'Dahlonega', alert: 'Freeze Watch: tonight' }] } },
	[`grok:morning:osint:${DAY}`]: { id: `grok:morning:osint:${DAY}`, card: 'osint', body: 'Iran talks resume.', postedAt: `${DAY}T06:10:00-05:00`, data: { watch: 'whether talks hold' } },
	[`market:2026-12-11`]: { id: 'market:2026-12-11', card: 'market', body: 'Stocks closed mixed.', postedAt: '2026-12-11T06:45:00-05:00', data: { quotes: [{ label: 'S&P', value: 7000, changePct: 0.1 }] } }
};

function site({ cards = CARDS, reply = 'Freeze watch tonight in Dahlonega. Iran talks resume. Stocks closed mixed Friday.', already = false } = {}) {
	const calls = { reads: [], claude: [], ingest: [], telegram: [], list: 0 };
	const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
	const fn = async (url, init = {}) => {
		const u = new URL(String(url));
		if (u.hostname === 'site.example') {
			assert.equal(init.headers?.authorization, 'Bearer tok-bluf-SECRET');
			if (u.pathname.startsWith('/api/ingest/morning/')) {
				const id = decodeURIComponent(u.pathname.split('/').pop());
				calls.reads.push(id);
				if (id === `bluf:${DAY}` && already) return json({ kind: 'morning', item: { id } });
				return cards[id] ? json({ kind: 'morning', item: cards[id] }) : json({ error: 'not found' }, 404);
			}
			if (u.pathname === '/api/ingest/story') {
				calls.list += 1;
				return json({
					items: [
						{ id: 's1', title: 'Iran talks', status: 'developing', removed: false, latestEntry: { headline: 'Talks set for Tuesday', occurredAt: `${DAY}T05:00:00.000Z` } },
						{ id: 's2', title: 'Old story', status: 'stalled', removed: false, latestEntry: { headline: 'Nothing lately', occurredAt: '2026-12-01T05:00:00.000Z' } }
					],
					nextCursor: null
				});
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
			const replies = Array.isArray(reply) ? reply : [reply];
			const text = replies[Math.min(calls.claude.length, replies.length) - 1];
			return json({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 100 } });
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
	const code = await runBluf({ argv, processEnv: { FEEDERS_ENV_FILE: e.file }, fetch, now: () => now, sleep: async () => {}, stdout: (s) => out.push(s), stderr: (s) => out.push(s) });
	return { code, out };
}

test('outside 6:30 to 7:59 AM ET: nothing happens', async () => {
	for (const t of ['06:20', '08:00', '12:00']) {
		const f = site();
		const { code } = await run(env(), f, at(t));
		assert.equal(code, EXIT.OK);
		assert.equal(f.calls.reads.length, 0, t);
	}
});

test('before 7:30, a missing expected card means wait: no Claude call, no post, exit 0', async () => {
	const f = site(); // no market:2026-12-14 on a trading day
	const { code, out } = await run(env(), f, at('06:40'));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.claude.length, 0);
	assert.equal(f.calls.ingest.length, 0);
	assert.match(out.join('\n'), /waiting for market/);
});

test('from 7:30, the latest card on file stands in for a missing one', async () => {
	const f = site();
	const { code } = await run(env(), f, at('07:30'));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.claude.length, 1);
	const prompt = f.calls.claude[0].messages[0].content;
	assert.match(prompt, /market:2026-12-11/);
	assert.match(prompt, /from 2026-12-11, not today/);
	// The bots' grok:morning: ids are read too.
	assert.match(prompt, /Iran talks resume\./);
	// Only stories with an entry in the last 24 hours.
	assert.match(prompt, /Talks set for Tuesday/);
	assert.doesNotMatch(prompt, /Nothing lately/);
	// No web search for the BLUF.
	assert.equal(f.calls.claude[0].tools, undefined);
	assert.equal(f.calls.ingest.length, 1);
	const [item] = f.calls.ingest[0].items;
	assert.deepEqual(Object.keys(item).sort(), ['body', 'card', 'id', 'kind', 'postedAt']);
	assert.equal(item.id, `bluf:${DAY}`);
	assert.equal(item.card, 'bluf');
	assert.equal(item.postedAt, `${DAY}T07:30:00-05:00`);
});

test('all expected cards in before 7:30: it posts right away', async () => {
	const cards = { ...CARDS, [`market:${DAY}`]: { ...CARDS['market:2026-12-11'], id: `market:${DAY}` } };
	const f = site({ cards });
	const { code } = await run(env(), f, at('06:50'));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 1);
});

test('a weekend needs only Weather', async () => {
	const sat = '2026-12-19';
	const cards = { [`weather:${sat}`]: { ...CARDS[`weather:${DAY}`], id: `weather:${sat}` } };
	const f = site({ cards });
	const { code } = await run(env(), f, new Date(`${sat}T06:40:00-05:00`));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.ingest[0].items[0].id, `bluf:${sat}`);
});

test('already posted today: no second post', async () => {
	const e = env();
	const f1 = site();
	await run(e, f1, at('07:30'));
	assert.equal(f1.calls.ingest.length, 1);
	const f2 = site();
	const { code } = await run(e, f2, at('07:31'));
	assert.equal(code, EXIT.OK);
	assert.equal(f2.calls.claude.length, 0);
	assert.equal(f2.calls.ingest.length, 0);
	// Also when the site already has today's BLUF (from another writer, or a lost state file).
	const f3 = site({ already: true });
	await run(env(), f3, at('07:35'));
	assert.equal(f3.calls.claude.length, 0);
	assert.equal(f3.calls.ingest.length, 0);
});

test('a BLUF that breaks the rules is not posted: one Telegram line, exit 4 (on the last run in the window, NEWS-471)', async () => {
	const f = site({ reply: 'One. Two. Three. Four. See https://x.example.' });
	const { code } = await run(env(), f, at('07:50'));
	assert.equal(code, EXIT.INVALID);
	assert.equal(f.calls.claude.length, 4); // the reply and its three retries (NEWS-539)
	assert.equal(f.calls.ingest.length, 0);
	assert.equal(f.calls.telegram.length, 1);
	assert.match(f.calls.telegram[0].text, /bluf/);
});

test('failure sends one Telegram line (Claude down)', async () => {
	const f = site();
	const failing = async (url, init) => (String(url).includes('anthropic') ? new Response('{}', { status: 500 }) : f(url, init));
	failing.calls = f.calls;
	const { code } = await run(env(), failing, at('07:30'));
	assert.equal(code, EXIT.CLAUDE);
	assert.equal(f.calls.telegram.length, 1);
	assert.doesNotMatch(f.calls.telegram[0].text, /SECRET/);
});

test('the spend cap stops the BLUF too (shared with the story checks)', async () => {
	const e = env();
	mkdirSync(join(e.dir, 'state'), { recursive: true });
	writeFileSync(join(e.dir, 'state', 'spend.log'), `${DAY} 2.5\n`);
	const f = site();
	const { code } = await run(e, f, at('07:30'));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.claude.length, 0);
	assert.equal(f.calls.telegram.length, 1);
	assert.match(f.calls.telegram[0].text, /spend cap/);
});

test('dry run prints the BLUF and posts nothing', async () => {
	const e = env();
	const f = site();
	const { code, out } = await run(e, f, at('07:30'), ['--dry-run']);
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 0);
	assert.match(out.join('\n'), /"id": "bluf:2026-12-14"/);
	// A dry run doesn't count as today's post.
	const f2 = site();
	await run(e, f2, at('07:31'));
	assert.equal(f2.calls.ingest.length, 1);
});

test('--any-time runs outside the window (for a manual dry run)', async () => {
	const f = site();
	const { code } = await run(env(), f, at('12:00'), ['--dry-run', '--any-time']);
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.claude.length, 1);
});

// ---------- review follow-ups ----------

test('common abbreviations and decimals do not end a sentence; tricky endings still count', () => {
	assert.equal(countSentences('Gov. Hochul declared an emergency. Snow tops a foot. Markets open normally.'), 3);
	assert.equal(countSentences('Vs. last week, St. Louis saw snow. Stocks rose.'), 2);
	// Everyday words still end a sentence, in any case.
	assert.equal(countSentences('A cold front moves in. Stocks fell. Oil rose. Gold slid.'), 4);
	assert.equal(countSentences('Markets say no. Rates hold. Snow falls. Roads close.'), 4);
	assert.match(checkBluf('A cold front moves in. Stocks fell. Oil rose. Gold slid.'), /3 sentences/);
	// An abbreviation that ends a sentence is read as no break (lenient on purpose).
	assert.equal(countSentences('Talks resume in the U.S. Oil fell. Gold rose. Bonds rallied.'), 3);
	assert.equal(countSentences('He said "prices will rise." Then oil fell. Gold rose. Bonds rallied.'), 4);
	assert.equal(countSentences('Oil fell.Gold rose. Bonds rallied. Yen slid.'), 4);
	assert.match(checkBluf('Read more at reuters.com today.'), /link/);
	assert.equal(checkBluf('Oil rose 1.5% as the U.S. Navy moved ships. Rain is likely.'), null);
});

test('a year missing from the NYSE list is an error, not a guess', () => {
	assert.throws(() => expectedCards('2031-03-04'), /no 2031/);
});

test('an EDT morning: the window and the postedAt offset follow daylight time', async () => {
	const jun = '2027-06-14'; // a Monday, a trading day
	const cards = {};
	for (const c of ['weather', 'osint', 'market']) cards[`${c}:${jun}`] = { id: `${c}:${jun}`, card: c, body: `${c} body.`, postedAt: `${jun}T06:00:00-04:00` };
	const f = site({ cards });
	const { code } = await run(env(), f, new Date(`${jun}T06:30:00-04:00`));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.ingest[0].items[0].postedAt, `${jun}T06:30:00-04:00`);
});

test('a correction (:c1) wins over its original, and a removed card is skipped', async () => {
	const cards = {
		...CARDS,
		[`market:${DAY}`]: { id: `market:${DAY}`, card: 'market', body: 'Old market text.', postedAt: `${DAY}T06:45:00-05:00`, removedAt: `${DAY}T06:50:00.000Z` },
		[`grok:morning:osint:${DAY}:c1`]: { id: `grok:morning:osint:${DAY}:c1`, card: 'osint', body: 'Corrected OSINT text.', postedAt: `${DAY}T06:20:00-05:00` }
	};
	const f = site({ cards });
	await run(env(), f, at('07:30'));
	const prompt = f.calls.claude[0].messages[0].content;
	assert.match(prompt, /Corrected OSINT text\./);
	assert.doesNotMatch(prompt, /Old market text\./); // removed: the latest earlier card stands in
	assert.match(prompt, /market:2026-12-11/);
});

test('a removed BLUF for today still counts as posted: no Claude call', async () => {
	const cards = { ...CARDS, [`bluf:${DAY}`]: { id: `bluf:${DAY}`, card: 'bluf', body: 'x', postedAt: `${DAY}T06:40:00-05:00`, removedAt: `${DAY}T06:45:00.000Z` } };
	const f = site({ cards });
	await run(env(), f, at('07:30'));
	assert.equal(f.calls.claude.length, 0);
});

test('a 409 on the post: left as is, and the day counts as posted', async () => {
	const e = env();
	const f = site();
	const conflict = async (url, init) =>
		String(url).endsWith('/api/ingest') && init?.method === 'POST'
			? new Response(JSON.stringify({ results: [{ index: 0, status: 409, outcome: 'conflict', error: 'different' }] }), { status: 200 })
			: f(url, init);
	conflict.calls = f.calls;
	const { code, out } = await run(e, conflict, at('07:30'));
	assert.equal(code, EXIT.OK);
	assert.match(out.join('\n'), /left as is/);
	const f2 = site();
	await run(e, f2, at('07:31'));
	assert.equal(f2.calls.claude.length, 0);
});

test('nothing on file in the 7-day look-back: it goes ahead with what it has', async () => {
	const f = site({ cards: { [`weather:${DAY}`]: CARDS[`weather:${DAY}`] } });
	const { code } = await run(env(), f, at('07:30'));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.ingest.length, 1);
});

test('a refused BLUF alerts once a day; later ticks try again quietly (NEWS-471: from 7:50)', async () => {
	const e = env();
	const bad = 'One. Two. Three. Four.';
	const f1 = site({ reply: bad });
	await run(e, f1, at('07:50'));
	assert.equal(f1.calls.telegram.length, 1);
	const f2 = site({ reply: bad });
	const r2 = await run(e, f2, at('07:55'));
	assert.equal(r2.code, EXIT.INVALID);
	assert.equal(f2.calls.claude.length, 4);
	assert.equal(f2.calls.telegram.length, 0);
});

test('the window runs to 7:59: a failed 7:30 run gets two more tries (7:40 and 7:50)', async () => {
	const e = env();
	const f1 = site({ reply: 'One. Two. Three. Four.' });
	await run(e, f1, at('07:30'));
	assert.equal(f1.calls.ingest.length, 0);
	const f2 = site();
	const r = await run(e, f2, at('07:50'));
	assert.equal(r.code, EXIT.OK);
	assert.equal(f2.calls.ingest.length, 1);
	const f3 = site();
	await run(env(), f3, at('07:59'));
	assert.equal(f3.calls.ingest.length, 1);
});

// ---------- in-run retry and the end-of-window alert (NEWS-471) ----------

const LONG = `${'Freeze watch tonight in Dahlonega with lows near 25 and black ice likely on the ridge roads. '.repeat(4)}`.slice(0, 361).trim() + '.';
// One sentence, 358 characters: nothing whole fits 320, so the last run can't trim it (NEWS-539).
const LONG_ONE = `${'Freeze watch tonight in Dahlonega with black ice likely on the ridge roads and '.repeat(5)}`.slice(0, 357) + '.';
const GOOD_BLUF = 'Freeze watch tonight in Dahlonega. Iran talks resume. Stocks closed mixed Friday.';

test('a 362-character reply, then a valid retry: posted, two Claude calls, no Telegram line (NEWS-471)', async () => {
	assert.equal(LONG.length, 362);
	const f = site({ reply: [LONG, GOOD_BLUF] });
	const { code } = await run(env(), f, at('07:30'));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.claude.length, 2);
	assert.equal(f.calls.ingest.length, 1);
	assert.equal(f.calls.ingest[0].items[0].body, GOOD_BLUF);
	assert.equal(f.calls.telegram.length, 0);
	// The retry is told the measured result and the reason, and is not sent its earlier text.
	const retry = f.calls.claude[1].messages;
	assert.equal(retry.length, 1);
	assert.match(retry[0].content, /362 characters/);
	assert.match(retry[0].content, /at most 320/);
	assert.doesNotMatch(retry[0].content, /black ice/);
	assert.equal(f.calls.claude[1].system, f.calls.claude[0].system);
});

test('every reply refused at 7:30 or 7:40: nothing posted, no trim, exit 4, no Telegram line (NEWS-471, NEWS-539)', async () => {
	for (const t of ['07:30', '07:40']) {
		const f = site({ reply: LONG });
		const { code, out } = await run(env(), f, at(t));
		assert.equal(code, EXIT.INVALID, t);
		assert.equal(f.calls.claude.length, 4, t);
		assert.equal(f.calls.ingest.length, 0, t);
		assert.equal(f.calls.telegram.length, 0, t);
		assert.match(out.join('\n'), /362 characters/, t); // still in the log
		assert.doesNotMatch(out.join('\n'), /trimmed/, t);
	}
});

test('refused at 7:50: one Telegram line saying nothing is posted for the day yet (NEWS-471)', async () => {
	const f = site({ reply: LONG_ONE });
	const { code } = await run(env(), f, at('07:50'));
	assert.equal(code, EXIT.INVALID);
	assert.equal(f.calls.telegram.length, 1);
	assert.match(f.calls.telegram[0].text, /^informed-news bluf failed: the BLUF is 358 characters \(at most 320\); nothing posted for 2026-12-14 yet$/);
});

test('refused at 7:30, 7:40, 7:50 and 7:55: one Telegram line that day (NEWS-471)', async () => {
	const e = env();
	let lines = 0;
	for (const t of ['07:30', '07:40', '07:50', '07:55']) {
		const f = site({ reply: LONG_ONE });
		await run(e, f, at(t));
		lines += f.calls.telegram.length;
	}
	assert.equal(lines, 1);
});

test('a refused reply with --any-time: one Telegram line (NEWS-471)', async () => {
	const f = site({ reply: LONG_ONE });
	const { code } = await run(env(), f, at('12:00'), ['--any-time']);
	assert.equal(code, EXIT.INVALID);
	assert.equal(f.calls.telegram.length, 1);
});

test('the retry is skipped when the spend cap is reached: one Claude call, refused (NEWS-471)', async () => {
	const e = env();
	mkdirSync(join(e.dir, 'state'), { recursive: true });
	// The first call (1000 in, 100 out at $3 and $15 per MTok: $0.0045) takes the day past the $2 cap.
	writeFileSync(join(e.dir, 'state', 'spend.log'), `${DAY} 1.999\n`);
	const f = site({ reply: [LONG, GOOD_BLUF] });
	const { code, out } = await run(e, f, at('07:30'));
	assert.equal(code, EXIT.INVALID);
	assert.equal(f.calls.claude.length, 1);
	assert.equal(f.calls.ingest.length, 0);
	assert.equal(f.calls.telegram.length, 0);
	assert.match(out.join('\n'), /spend cap/);
});

test('a link or too many sentences gets the retries too (NEWS-471)', async () => {
	const f = site({ reply: ['Read more at reuters.com today.', GOOD_BLUF] });
	const { code } = await run(env(), f, at('07:30'));
	assert.equal(code, EXIT.OK);
	assert.match(f.calls.claude[1].messages[0].content, /has a link/);
	assert.doesNotMatch(f.calls.claude[1].messages[0].content, /reuters\.com today/);
});

test('Claude down at 7:30 still sends its Telegram line at once, with no retry of the reply (NEWS-471)', async () => {
	const f = site();
	const failing = async (url, init) => (String(url).includes('anthropic') ? new Response('{}', { status: 500 }) : f(url, init));
	failing.calls = f.calls;
	const { code } = await run(env(), failing, at('07:30'));
	assert.equal(code, EXIT.CLAUDE);
	assert.equal(f.calls.telegram.length, 1);
});

// ---------- three retries and the last-run trim (NEWS-539) ----------

test('over-length replies, valid on the 3rd retry: posted, four Claude calls, no Telegram line (NEWS-539)', async () => {
	const f = site({ reply: [LONG, LONG_ONE, `${LONG_ONE.slice(0, 334)}.`, GOOD_BLUF] });
	const { code, out } = await run(env(), f, at('07:50'));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.claude.length, 4);
	assert.equal(f.calls.ingest[0].items[0].body, GOOD_BLUF);
	assert.equal(f.calls.telegram.length, 0);
	assert.doesNotMatch(out.join('\n'), /trimmed/);
	// Each retry names the latest length and the limits, and never the refused text.
	for (const [i, length] of [362, 358, 335].entries()) {
		const { messages, system } = f.calls.claude[i + 1];
		assert.equal(messages.length, 1);
		assert.match(messages[0].content, new RegExp(`the BLUF is ${length} characters \\(at most 320\\); aim for 300 or fewer`));
		assert.equal(messages[0].content.match(/the BLUF is \d+ characters/g).length, 1); // only the latest
		assert.doesNotMatch(messages[0].content, /black ice/);
		assert.equal(system, f.calls.claude[0].system);
	}
});

test('every reply over 320 at 7:50 or with --any-time: the leading whole sentences are posted (NEWS-539)', async () => {
	const sentence = 'Freeze watch tonight in Dahlonega with lows near 25 and black ice likely on the ridge roads.';
	for (const [t, argv] of [['07:50', []], ['12:00', ['--any-time']]]) {
		const f = site({ reply: LONG });
		const { code, out } = await run(env(), f, at(t), argv);
		assert.equal(code, EXIT.OK, t);
		assert.equal(f.calls.claude.length, 4, t);
		const { body } = f.calls.ingest[0].items[0];
		assert.equal(body, [sentence, sentence, sentence].join(' '), t);
		assert.equal(checkBluf(body), null, t);
		assert.equal(f.calls.telegram.length, 0, t);
		assert.match(out.join('\n'), /trimmed from 362 to \d+ characters/, t);
	}
});

test('every reply over 320 at 7:50 and no whole sentence fits: nothing posted, one Telegram line, exit 4 (NEWS-539)', async () => {
	assert.equal(LONG_ONE.length, 358);
	const f = site({ reply: `${LONG_ONE} Stocks closed mixed.` });
	const { code } = await run(env(), f, at('07:50'));
	assert.equal(code, EXIT.INVALID);
	assert.equal(f.calls.ingest.length, 0);
	assert.equal(f.calls.telegram.length, 1);
});

test('an over-length reply with a link is not trimmed or posted, wherever the link is (NEWS-539)', async () => {
	for (const reply of [`See reuters.com for more. ${LONG}`, `${LONG} See reuters.com for more.`]) {
		const f = site({ reply });
		const { code } = await run(env(), f, at('07:50'));
		assert.equal(code, EXIT.INVALID);
		assert.equal(f.calls.ingest.length, 0);
		assert.match(f.calls.telegram[0].text, /has a link/);
	}
});

test('the trim needs every reply to be over 320: one refused for something else means no trim (NEWS-539)', async () => {
	const f = site({ reply: ['One. Two. Three. Four.', LONG] });
	const { code } = await run(env(), f, at('07:50'));
	assert.equal(code, EXIT.INVALID);
	assert.equal(f.calls.ingest.length, 0);
});

test('the spend cap reached at 7:50: no retries and no trim, refused with its Telegram line (NEWS-539)', async () => {
	const e = env();
	mkdirSync(join(e.dir, 'state'), { recursive: true });
	writeFileSync(join(e.dir, 'state', 'spend.log'), `${DAY} 1.999\n`);
	const f = site({ reply: LONG });
	const { code } = await run(e, f, at('07:50'));
	assert.equal(code, EXIT.INVALID);
	assert.equal(f.calls.claude.length, 1);
	assert.equal(f.calls.ingest.length, 0);
	assert.equal(f.calls.telegram.length, 1);
});

test('trimming: whole leading sentences, at most 3, at most 320 characters (NEWS-539)', () => {
	const tail = `Then ${'x'.repeat(330)}.`;
	// U.S., Gov. and 1.5 don't end a sentence, so the cut never lands on them.
	assert.equal(trimBluf(`Oil rose 1.5% today. The U.S. Navy and Gov. Hochul ${'x'.repeat(330)}.`), 'Oil rose 1.5% today.');
	assert.equal(trimBluf(`Gov. Hochul met the U.S. Navy ${'x'.repeat(330)}.`), null);
	assert.equal(trimBluf(`He said "prices will rise." ${tail}`), 'He said "prices will rise."'); // the closing quote stays
	assert.equal(trimBluf(`One. Two. Three. Four. ${tail}`), 'One. Two. Three.');
	assert.equal(trimBluf(`${'x'.repeat(319)}. ${tail}`)?.length, 320); // exactly 320 fits
	assert.equal(trimBluf(`${'x'.repeat(320)}. ${tail}`), null);
	assert.equal(trimBluf(`See reuters.com for more. ${tail}`), null); // its own checks still apply
});

test('the spend cap reached after a retry at 7:50: no trim either (NEWS-539)', async () => {
	const e = env();
	mkdirSync(join(e.dir, 'state'), { recursive: true });
	// Each call costs $0.0045, so the first leaves the day under the $2 cap and the second takes it past.
	writeFileSync(join(e.dir, 'state', 'spend.log'), `${DAY} 1.994\n`);
	const f = site({ reply: LONG });
	const { code } = await run(e, f, at('07:50'));
	assert.equal(code, EXIT.INVALID);
	assert.equal(f.calls.claude.length, 2);
	assert.equal(f.calls.ingest.length, 0);
	assert.equal(f.calls.telegram.length, 1);
});

test('the deadline stops the retries at 7:50: the over-length reply is still trimmed (NEWS-539)', async (t) => {
	const f = site({ reply: LONG });
	const start = Date.now();
	// Each Claude call takes 4.5 of the run's 5 minutes.
	t.mock.method(Date, 'now', () => start + f.calls.claude.length * 4.5 * 60_000);
	const { code, out } = await run(env(), f, at('07:50'));
	assert.equal(code, EXIT.OK);
	assert.equal(f.calls.claude.length, 1);
	assert.match(out.join('\n'), /too little time left/);
	assert.equal(checkBluf(f.calls.ingest[0].items[0].body), null);
});
