// Story watcher: which stories' next checks the outlets' news would move up. For now it only keeps a list
// (docs/decisions/2027-01-01-news-triggers-checks-cfp-goes.md). Rules: docs/feeders/watch.md.
import { ConfigError } from '../lib/env.mjs';
import { DataError } from '../lib/http.mjs';
import { etDate } from '../lib/time.mjs';
import { siteClient } from '../runner/site.mjs';
import { EmbedError, MODEL, addVectors, postText, unpack } from './embed.mjs';
import { dot, groupByMeaning, middleOf, outletCount } from './group.mjs';
import { addToList } from './list.mjs';
import { OUTLETS, OUTLETS_MIN, readOutlets, stillUp } from './outlets.mjs';
import { WATCH_WORDS, wordTest } from './words.mjs';

const HOUR = 3600_000;
/** How long a post waits for a second outlet. */
const WINDOW_MS = 12 * HOUR;
/** An event counts while its newest post is this recent, so a first run or a long stop leaves no backlog. */
const FRESH_MS = 2 * HOUR;
/** How alike (cosine) the posts of one event are on average, and how close its middle is to a story it is about. */
export const ALIKE = 0.9;
export const NEAR = 0.84;
/** The least share of an event's posts that hold one of the story's watch words. */
export const WORDS_SHARE = 0.5;
/** Phil's limits, Jan 1, 2027. A day is an ET day. */
export const LIMITS = Object.freeze({ gapMs: 4 * HOUR, storyDay: 2, day: 6, soonMs: HOUR });
/** What stands for a story: its title with the start of its NOW line, and its latest entries' headlines. */
const NOW_MAX = 250;
const ENTRIES = 10;
const EMBED_MS = 180_000;
/** Moved checks are kept this long, for the limits. */
const MOVED_MS = 48 * HOUR;

const ago = (at, now) => now.getTime() - Date.parse(at);
const list = (value) => (Array.isArray(value) ? value : []);

/** Events in `posts`: two outlets or more among the posts not in an event before, the newest of them recent. Marks their posts used. */
export function newEvents(posts, now, freshMs = FRESH_MS) {
	const events = groupByMeaning(posts, ALIKE).filter((group) => {
		const fresh = group.filter((p) => !p.used);
		return outletCount(fresh) > 1 && fresh.some((p) => ago(p.at, now) <= freshMs);
	});
	for (const post of events.flat()) post.used = true;
	return events;
}

/** The story `event` is about, as { story, near, share }, or null. `stories` are { id, holds, vecs }. */
export function storyOf(event, stories) {
	const middle = middleOf(event);
	let best = null;
	for (const story of stories) {
		const share = event.filter((p) => story.holds(`${p.title} ${p.text}`)).length / event.length;
		if (share < WORDS_SHARE) continue;
		const near = Math.max(...story.vecs.map((vec) => dot(middle, vec)));
		if (near >= NEAR && !(best?.near >= near)) best = { story, near, share };
	}
	return best;
}

/** Why `story`'s next check stays where it is, or null when it would move to `now`. `moved` are { story, at }, the checks moved before. */
export function whyNot(story, moved, now) {
	const left = Date.parse(story.nextCheckAt) - now.getTime();
	if (left <= 0) return 'its check is already due';
	if (left <= LIMITS.soonMs) return 'its next check is within an hour';
	const own = moved.filter((m) => m.story === story.id);
	if (own.some((m) => ago(m.at, now) < LIMITS.gapMs)) return 'it was moved up less than 4 hours ago';
	const today = (m) => etDate(new Date(m.at)) === etDate(now);
	if (own.filter(today).length >= LIMITS.storyDay) return `it was moved up ${LIMITS.storyDay} times today`;
	if (moved.filter(today).length >= LIMITS.day) return `${LIMITS.day} checks were moved up today`;
	return null;
}

/** The stories to watch, each with what stands for it. What was read before is used again until the story changes. */
async function readStories({ env, state: { data }, fetch, sleep, log }) {
	const site = siteClient({ baseUrl: env.INGEST_BASE_URL, token: env.WATCH_FEEDER_TOKEN, fetch, sleep });
	// A list read without the private stories and drafts: this agent made none (INGEST, GET /api/ingest/story).
	const open = (await site.stories()).filter((s) => !s.removed && s.status !== 'closed');
	const watched = open.filter((s) => wordTest(WATCH_WORDS[s.id]));
	const without = open.filter((s) => !watched.includes(s)).map((s) => s.id);
	if (without.length) log(`no watch words, so not watched: ${without.join(', ')}`);
	const before = data.stories ?? {};
	data.stories = {};
	for (const story of watched) {
		const stamp = [story.title, story.lastCheckedAt, story.latestEntry?.id].join('|');
		if (before[story.id]?.stamp === stamp) {
			data.stories[story.id] = before[story.id];
			continue;
		}
		const [full, entries] = [await site.story(story.id), await site.recentEntries(story.id, ENTRIES)];
		const texts = [`${story.title}. ${full?.now ?? ''}`.slice(0, story.title.length + NOW_MAX), ...list(entries).map((e) => e.headline)];
		data.stories[story.id] = { stamp, parts: texts.map((text) => ({ text })) };
	}
	return watched;
}

/** Give the posts and the stories their vectors. False when the model ran out of time but got further: the next run goes on. */
async function readMeaning(ctx) {
	const { env, state: { data }, fetch } = ctx;
	const items = [...Object.values(data.stories).flatMap((s) => s.parts), ...data.posts];
	// Vectors of two models can't be compared.
	if (data.model !== MODEL) for (const item of items) delete item.vec;
	data.model = MODEL;
	const waiting = () => items.filter((item) => !item.vec).length;
	const before = waiting();
	try {
		await addVectors(items, (item) => ('uri' in item ? postText(item) : item.text), { url: env.EMBED_URL, fetch, deadline: Date.now() + EMBED_MS });
		return true;
	} catch (err) {
		if (!(err instanceof EmbedError)) throw err;
		await ctx.keep();
		if (waiting() < before) return false;
		throw new DataError(`the local model can't be used (${err.message})`);
	}
}

/** An event as a line of the list. */
function toPick({ story, near, share }, event, why, now) {
	const inOrder = [...event].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
	const firsts = inOrder.filter((p, i) => inOrder.findIndex((q) => q.outlet === p.outlet) === i);
	return {
		at: now.toISOString(),
		story: story.id,
		title: story.title,
		moved: why === null,
		...(why === null ? {} : { why }),
		nextCheckAt: story.nextCheckAt ?? null,
		near: Number(near.toFixed(3)),
		share: Number(share.toFixed(2)),
		reports: firsts.map((p) => ({ outlet: OUTLETS[p.outlet], at: p.at, headline: (p.title || p.text).slice(0, 200), url: p.url }))
	};
}

async function build(ctx) {
	const { env, state: { data }, now, log, dryRun } = ctx;
	for (const key of ['INGEST_BASE_URL', 'WATCH_FEEDER_TOKEN', 'FEEDERS_STATE_DIR']) {
		if (!env[key]) throw new ConfigError(`${key} is not set in the env file`);
	}
	const { posts, read, failed } = await readOutlets(ctx);
	for (const line of failed) log(line);
	ctx.good({ rows: read, atLeast: OUTLETS_MIN, coversTo: posts.map((p) => p.at.slice(0, 10)).sort().at(-1) });

	const known = new Map(list(data.posts).map((p) => [p.uri, p]));
	data.posts = [...known.values(), ...posts.filter((p) => !known.has(p.uri))].filter(
		(p) => OUTLETS[p.outlet] && ago(p.at, now()) >= 0 && ago(p.at, now()) <= WINDOW_MS
	);
	const watched = await readStories(ctx);
	if (!(await readMeaning(ctx))) return { skip: 'the local model is still reading; the next run goes on' };

	const stories = watched.map((s) => ({ ...s, holds: wordTest(WATCH_WORDS[s.id]), vecs: data.stories[s.id].parts.map((p) => unpack(p.vec)) }));
	// A dry run shows what half a day would give, whatever was seen before. Its posts are copies, and nothing is kept.
	const events = dryRun ? newEvents(data.posts.map(({ used, ...p }) => p), now(), WINDOW_MS) : newEvents(data.posts, now());
	data.moved = list(data.moved).filter((m) => ago(m.at, now()) <= MOVED_MS);
	// The widest first, so of several events of one story in a run, the biggest gets the check.
	events.sort((a, b) => outletCount(b) - outletCount(a));
	const picks = [];
	for (const event of events) {
		const found = storyOf(event, stories);
		if (!found) continue;
		// A deleted post is not used.
		const up = await stillUp(event.map((p) => p.uri), ctx);
		const left = event.filter((p) => up.has(p.uri));
		if (outletCount(left) < 2) continue;
		const why = whyNot(found.story, data.moved, now());
		if (why === null) data.moved.push({ story: found.story.id, at: now().toISOString() });
		const pick = toPick(found, left, why, now());
		picks.push(pick);
		log(`${why === null ? 'would move up' : `would stay (${why})`}: ${pick.title} | ${pick.reports.map((r) => r.outlet).join(', ')} | ${pick.reports[0].headline}`);
	}
	if (!dryRun) {
		await ctx.keep();
		await addToList(env.FEEDERS_STATE_DIR, picks);
	}
	return { skip: `it only keeps a list; ${events.length} event(s), ${picks.length} about a story, ${picks.filter((p) => p.moved).length} would move a check up` };
}

export const watchSpec = Object.freeze({ name: 'watch', tokenKey: 'WATCH_FEEDER_TOKEN', reports: true, oneFailureLine: true, build });
