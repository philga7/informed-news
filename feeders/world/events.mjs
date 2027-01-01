// World events feeder (NEWS-553): an event two outlets report, or an agency's own report, becomes one Breaking item.
// Rules: docs/feeders/world.md.
import { isId, isText, isZonedTime } from '../lib/checks.mjs';
import { ConfigError } from '../lib/env.mjs';
import { DataError } from '../lib/http.mjs';
import { EXIT } from '../lib/run.mjs';
import { etIso } from '../lib/time.mjs';
import { ClaudeError, costUsd, pricesFrom } from '../runner/claude.mjs';
import { RUNNER_KEYS } from '../runner/job.mjs';
import { spendLedger } from '../runner/spend.mjs';
import { readAgencies } from './agencies.mjs';
import { EmbedError, MODEL, addVectors, pack, postText } from './embed.mjs';
import { closestEvent, groupByMeaning, groupPosts, middleOf, outletCount } from './group.mjs';
import { judge } from './judge.mjs';
import { OUTLETS, OUTLETS_MIN, readOutlets, stillUp } from './outlets.mjs';

const HOUR = 3600_000;
/** How long a post waits for a second outlet. */
const WINDOW_MS = 12 * HOUR;
/** A group is checked while its newest unread post is this recent, so a first run or a day at the limit leaves no backlog. */
const FRESH_MS = 2 * HOUR;
/** Claude is told the headlines of this long, so a follow-up is not posted as a new event. */
const POSTED_MS = 48 * HOUR;
/** An item the site could not take is tried again this long. */
const PENDING_MS = 2 * HOUR;
/**
 * How alike (cosine) the posts of one group are on average, and how close a group's middle is to a posted headline that
 * covers it. Tuned on the first dry run's posts: docs/decisions/2026-12-30-world-events-local-grouping.md.
 */
export const ALIKE = 0.9;
export const KNOWN = 0.94;
/**
 * How close the middles of two groups are when the second only repeats an event Claude called minor or known. Closer
 * than KNOWN, because reports are nearer each other than a headline is: docs/decisions/2026-12-31-world-events-fewer-calls.md.
 */
export const SAME = 0.96;
/** An event this many outlets report is asked about at once; others wait for one call to cover several. */
const WIDE = 4;
const WAIT_MINUTES = 15;
const WAIT_MAX = 60;
const MINUTE = 60_000;
/** The local model may take this long in a run; Claude gets the rest. */
const EMBED_MS = 90_000;
/** Posts in one call to Claude, whole groups together. */
const CALL_POSTS = 40;
/** No Claude call starts after this long, and none runs past it: the next run starts at five minutes. */
const RUN_MS = 180_000;
const CALL_MIN_MS = 30_000;
const SEEN_MAX = 500;
const HEADLINE_MAX = 200;

const ago = (at, now) => now.getTime() - Date.parse(at);
const list = (value) => (Array.isArray(value) ? value : []);
const httpUrl = (value) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol);

/** An event as a Breaking item: the first outlet to report it, and the next one with a link of its own. */
export function toBreaking({ headline, posts }) {
	const inOrder = [...posts].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
	const [first, second, ...rest] = inOrder.filter((p, i) => inOrder.findIndex((q) => q.outlet === p.outlet) === i);
	return {
		kind: 'breaking',
		id: `world:${first.outlet}:${first.uri.split('/').at(-1)}`,
		occurredAt: etIso(new Date(first.at)),
		headline,
		// Two outlets may be repeating one source, so never Reported.
		label: 'working',
		sourceName: OUTLETS[first.outlet],
		url: first.url,
		via: `Also reported by ${OUTLETS[second.outlet]}${rest.length ? ` and ${rest.length} more` : ''}`,
		viaUrl: second.url
	};
}

/** A Breaking item against INGEST and this feed's rules. Returns an error text or null. */
export function validateWorld(item) {
	if (item?.kind !== 'breaking') return 'kind must be breaking';
	if (!isId(item.id)) return 'id breaks the id rules';
	if (!isZonedTime(item.occurredAt)) return 'occurredAt must be a time with its zone';
	if (!isText(item.headline, HEADLINE_MAX)) return 'headline is required, up to 200 characters';
	if (!['official', 'working'].includes(item.label)) return 'label must be official or working';
	if (!isText(item.sourceName) || !httpUrl(item.url)) return 'the source needs a name and a web link';
	if (item.label === 'working' && !(isText(item.via) && httpUrl(item.viaUrl))) return 'a news event needs a second report';
	return null;
}

function settings(env) {
	const missing = [...RUNNER_KEYS, 'WORLD_DAILY_LIMIT_USD'].find((key) => !env[key]);
	if (missing) throw new ConfigError(`${missing} is not set in the env file`);
	const limit = Number(env.WORLD_DAILY_LIMIT_USD);
	const cap = Number(env.RUNNER_DAILY_CAP_USD);
	const prices = pricesFrom(env);
	if (![limit, cap, ...Object.values(prices)].every((n) => n >= 0)) throw new ConfigError('the daily limits and prices must be numbers');
	const audience = env.WORLD_AUDIENCE || 'admin';
	if (!['admin', 'all'].includes(audience)) throw new ConfigError('WORLD_AUDIENCE must be admin or all');
	const wait = Number(env.WORLD_WAIT_MINUTES || WAIT_MINUTES);
	if (!(wait >= 0 && wait <= WAIT_MAX)) throw new ConfigError(`WORLD_WAIT_MINUTES must be a number from 0 to ${WAIT_MAX}`);
	return { limit, cap, prices, wait, adminOnly: audience === 'admin' };
}

/** The groups to ask Claude about: each has a post not asked about before that is recent, or was when it began to wait. */
export function openGroups(posts, now, freshMs = FRESH_MS, groupBy = groupPosts) {
	const recent = (p) => ago(p.at, p.waitsFrom ? new Date(p.waitsFrom) : now) <= freshMs && ago(p.at, now) <= freshMs + WAIT_MAX * MINUTE;
	return groupBy(posts.filter((p) => p.state !== 'done')).filter((group) => group.some((p) => p.state !== 'asked' && recent(p)));
}

/** Whether a group of `groups` has waited long enough, or has just reached WIDE outlets. Notes when each began to wait. */
function anyDue(groups, now, minutes) {
	const due = groups.map((group) => {
		const fresh = group.filter((p) => p.state !== 'asked');
		for (const post of fresh) post.waitsFrom ??= now.toISOString();
		const longest = Math.max(...fresh.map((p) => ago(p.waitsFrom, now)));
		// A minute short, because runs are not exactly five minutes apart.
		return longest >= (minutes - 1) * MINUTE || (outletCount(group) >= WIDE && outletCount(group.filter((p) => p.state === 'asked')) < WIDE);
	});
	return due.includes(true);
}

/** Whole groups, in calls of up to CALL_POSTS posts. Of a larger group, only the newest are sent. */
function inCalls(groups) {
	const calls = [];
	let size = Infinity;
	for (const whole of groups) {
		const group = [...whole].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, CALL_POSTS);
		if (size + group.length > CALL_POSTS) {
			calls.push([]);
			size = 0;
		}
		calls.at(-1).push(group);
		size += group.length;
	}
	return calls;
}

/** Put an item on the list to post, and its headline on the one Claude is told. A bad item is logged and left out. */
function queue({ state: { data }, now, log }, item) {
	const problem = validateWorld(item);
	if (problem) return log(`dropped ${item.id}: ${problem}`);
	const at = now().toISOString();
	data.pending.push({ item, at });
	// When the outlets first had it, so USGS's report of the same quake can be told from another's (agencies.mjs).
	data.posted.unshift({ headline: item.headline, at, ...(item.label === 'working' ? { first: item.occurredAt } : {}) });
}

const outletsOf = (posts) => [...new Set(posts.map((p) => OUTLETS[p.outlet]))].join(', ');

/** Give the open posts and the posted headlines their vectors. False when the local model can't be used now. */
async function readMeaning({ env, state: { data }, fetch, log }, posts, deadline) {
	// Vectors of two models can't be compared.
	if (data.model !== MODEL) {
		for (const item of [...data.posts, ...data.posted]) delete item.vec;
		data.judged = [];
	}
	data.model = MODEL;
	const how = { url: env.EMBED_URL, fetch, deadline: Math.min(deadline, Date.now() + EMBED_MS) };
	try {
		await addVectors(posts, postText, how);
		await addVectors(data.posted, (e) => e.headline, how);
		return true;
	} catch (err) {
		if (!(err instanceof EmbedError)) throw err;
		log(`the local model can't be used (${err.message}); posts are matched by shared words`);
		return false;
	}
}

/** Queue the new events in the outlets' posts, and mark each post in `state.data.posts` as it is dealt with. */
async function readNews(ctx, { deadline, wait, ...money }) {
	const { state, now, log } = ctx;
	const { posts, read, failed } = await readOutlets(ctx);
	for (const line of failed) log(line);
	ctx.good({ rows: read, atLeast: OUTLETS_MIN, coversTo: posts.map((p) => p.at.slice(0, 10)).sort().at(-1) });

	const known = new Map(list(state.data.posts).map((p) => [p.uri, p]));
	const kept = [...known.values(), ...posts.filter((p) => !known.has(p.uri))].filter(
		// An outlet taken off the list goes with the posts kept from it.
		(p) => OUTLETS[p.outlet] && ago(p.at, now()) >= 0 && ago(p.at, now()) <= WINDOW_MS
	);
	state.data.posts = kept;
	const byMeaning = await readMeaning(ctx, ctx.dryRun ? kept : kept.filter((p) => p.state !== 'done'), deadline);
	const groupBy = byMeaning ? (some) => groupByMeaning(some, ALIKE) : groupPosts;
	// A dry run shows what half a day would give, whatever was asked about before.
	const formed = ctx.dryRun ? openGroups(kept.map((p) => ({ ...p, state: undefined })), now(), WINDOW_MS, groupBy) : openGroups(kept, now(), FRESH_MS, groupBy);

	const groups = [];
	const skipped = { known: 0, minor: 0 };
	for (const group of formed) {
		// What Claude called minor or known stays so until new reports alone come from twice as many outlets: its own posts are done, so not in the group.
		const judged = state.data.judged.filter((e) => outletCount(group) < 2 * e.outlets);
		const event = byMeaning && (closestEvent(group, state.data.posted, KNOWN) ?? closestEvent(group, judged, SAME));
		if (!event) {
			groups.push(group);
			continue;
		}
		// Looked at, not done with: when more reports move the group away from that event, Claude is asked.
		for (const post of group) post.state = 'asked';
		const verdict = event.verdict ?? 'known';
		skipped[verdict] += 1;
		log(`${verdict} (local): ${(group[0].title || group[0].text).slice(0, 80)} (${outletsOf(group)}), as "${event.headline}"`);
	}
	const sent = { groups: 0, posts: 0, usd: 0, waiting: groups.length };
	const ask = groups.length > 0 && (ctx.dryRun || anyDue(groups, now(), wait));
	try {
		if (ask) await askAbout(ctx, groups, { ...money, deadline, sent });
	} finally {
		log(
			`${formed.length} group(s) formed by ${byMeaning ? 'meaning' : 'shared words'}, ${skipped.known} known and ${skipped.minor} minor (local), ` +
				`${sent.waiting} waiting, ${sent.groups} sent to Claude (${sent.posts} posts), Claude cost $${sent.usd.toFixed(4)}`
		);
	}
}

/** Ask Claude about `groups` and queue the new events. `sent` counts what was sent, what still waits and the cost, for the run's log line. */
async function askAbout(ctx, groups, { limit, cap, prices, deadline, sent }) {
	const { env, state, now, log } = ctx;
	const up = await stillUp(groups.flat().map((p) => p.uri), ctx);
	const gone = new Set(groups.flat().filter((p) => !up.has(p.uri)).map((p) => p.uri));
	if (gone.size) {
		log(`${gone.size} post(s) were deleted and are not used`);
		state.data.posts = state.data.posts.filter((p) => !gone.has(p.uri));
		groups = groups.map((g) => g.filter((p) => !gone.has(p.uri))).filter((g) => outletCount(g) > 1);
	}

	sent.waiting = groups.length;

	const spend = spendLedger(env.FEEDERS_STATE_DIR, 'world');
	/** Why no Claude call may be made now, or null. */
	const outOfMoney = async () => {
		if (await spend.capReached(cap, now())) return 'the daily spend cap is reached';
		return (await spend.spent(now(), 'world')) >= limit ? `the feed's daily limit of $${limit.toFixed(2)} is reached` : null;
	};
	// A ledger that can't be written stops the run here, before a call whose cost would go uncounted.
	await spend.add(0, now());
	for (const call of inCalls(groups)) {
		if (deadline - Date.now() < CALL_MIN_MS) {
			log('out of time; the rest waits for the next run');
			break;
		}
		const stop = await outOfMoney();
		if (stop) {
			log(`${stop}; no more news events today`);
			break;
		}
		let cost = 0;
		sent.groups += call.length;
		sent.waiting -= call.length;
		sent.posts += call.flat().length;
		const { events, problem, error } = await judge(call, {
			posted: state.data.posted.map((e) => e.headline),
			model: env.RUNNER_MODEL,
			mayAsk: async () => !(await outOfMoney()),
			onUsage: async (usage) => {
				const usd = costUsd(usage, prices);
				cost += usd;
				sent.usd += usd;
				await spend.add(usd, now());
			},
			deadline,
			env,
			now,
			fetch: ctx.fetch,
			sleep: ctx.sleep
		});
		log(`${call.length} group(s), ${call.flat().length} posts; Claude cost $${cost.toFixed(4)}`);
		if (problem) log(`refused: ${problem}`);
		// The whole group, with any posts too many to send, or it would be asked about again every run.
		for (const group of groups.filter((g) => call.flat().some((p) => g.includes(p)))) for (const post of group) post.state = 'asked';
		for (const event of events) {
			for (const post of event.posts) post.state = 'done';
			log(`${event.verdict}: ${event.headline || event.posts[0].text.slice(0, 80)} (${outletsOf(event.posts)})`);
			if (event.verdict === 'new') queue(ctx, toBreaking(event));
			else if (event.posts.every((p) => p.vec)) {
				const headline = (event.posts[0].title || event.posts[0].text).slice(0, 80);
				state.data.judged.push({ headline, verdict: event.verdict, outlets: outletCount(event.posts), at: now().toISOString(), vec: pack(middleOf(event.posts)) });
			}
		}
		// Kept at once: a paid answer must outlast a failure in a later call or at the site.
		await ctx.keep();
		if (error) throw error;
	}
}

async function build(ctx) {
	const { env, now } = ctx;
	const deadline = Date.now() + RUN_MS;
	const { adminOnly, ...money } = settings(env);
	const { data } = ctx.state;
	data.pending = list(data.pending).filter((p) => ago(p.at, now()) <= PENDING_MS);
	data.posted = list(data.posted).filter((p) => ago(p.at, now()) <= POSTED_MS);
	data.judged = list(data.judged).filter((e) => ago(e.at, now()) <= POSTED_MS);
	data.seen = list(data.seen);

	const agencies = await readAgencies(ctx, new Set([...data.seen, ...data.pending.map((p) => p.item.id)]), data.posted);
	for (const item of agencies.items) queue(ctx, item);
	// One source failing holds back nothing the others gave: their items post, and then the run fails with the reason.
	const problems = agencies.problems.map((reason) => ({ code: EXIT.DATA, reason }));
	try {
		await readNews(ctx, { ...money, deadline });
	} catch (err) {
		const code = err instanceof ClaudeError ? EXIT.CLAUDE : err instanceof DataError ? EXIT.DATA : EXIT.ERROR;
		problems.push({ code, reason: code === EXIT.ERROR ? `unexpected error while reading the news (${err?.message ?? 'unknown'})` : err.message });
	}

	const items = data.pending.map(({ item }) => (adminOnly ? { ...item, adminOnly } : item));
	return { items, problem: problems.length ? { code: problems[0].code, reason: problems.map((p) => p.reason).join('; ') } : undefined };
}

export const worldSpec = Object.freeze({
	name: 'world',
	tokenKey: 'WORLD_FEEDER_TOKEN',
	reports: true,
	oneFailureLine: true,
	build,
	validate: validateWorld,
	// 201 and 200 are posted; a 409 is left as is.
	onPosted(results, { state: { data } }) {
		const ids = new Set(results.map((r) => r.id));
		data.pending = data.pending.filter((p) => !ids.has(p.item.id));
		data.seen = [...new Set([...ids, ...data.seen])].slice(0, SEEN_MAX);
	}
});
