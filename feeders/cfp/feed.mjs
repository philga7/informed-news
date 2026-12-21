// CFP plain-list feeder (NEWS-416): each new Citizen Free Press RSS item becomes one `cfp_item`.
// No topic, no status, no footer. Each item links to the story's own source, read from CFP's
// homepage headlines (NEWS-436). See docs/feeders/cfp.md.
import { createHash } from 'node:crypto';
import { DataError, fetchSource } from '../lib/http.mjs';
import { ConfigError } from '../lib/env.mjs';
import { isId, isText, isZonedTime } from '../lib/checks.mjs';
import { etIso } from '../lib/time.mjs';

export const FEED_URL = 'https://citizenfreepress.com/feed/';
/** The homepage: every headline is an `a.headline-link` whose href is the story's own source. */
export const HOME_URL = 'https://citizenfreepress.com/';
export const SOURCE_NAME = 'Citizen Free Press';
/** With no seen list yet (the first run), only items this recent post; older ones are marked seen. */
export const FIRST_RUN_HOURS = 24;
/** The seen list keeps the newest ids. Items older than the floor are never posted, so it need not hold the archive. */
export const SEEN_MAX = 5000;
const POST_PAGE_TIMEOUT_MS = 10_000;
/** At most this many post pages per run, so a slow CFP can't push a run past the next 15-minute one. */
export const MAX_POST_PAGES = 25;
const USER_AGENT = 'informed-news-feeders (+https://github.com/philga7/informed-news)';

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(text) {
	return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, ref) => {
		if (ref[0] === '#') {
			const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
			return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
		}
		return NAMED[ref] ?? whole;
	});
}

function tag(block, name) {
	const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(block);
	if (!m) return '';
	const raw = m[1].trim();
	const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(raw);
	return (cdata ? cdata[1] : decode(raw)).replace(/\s+/g, ' ').trim();
}

/** RSS items as `{ title, link, pubDate, guid }`. Items without a title, link or date are skipped. */
export function parseFeed(xml) {
	if (!/<rss[\s>]/.test(xml) || !/<channel[\s>]/.test(xml)) throw new DataError('the CFP feed answered with something that is not an RSS feed');
	// A body cut off partway would parse into a short list; only a whole feed counts.
	if (!/<\/channel>\s*<\/rss>\s*$/.test(xml)) throw new DataError('the CFP feed was cut off (no closing </channel></rss>)');
	const out = [];
	for (const [block] of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)) {
		const title = tag(block, 'title');
		const link = tag(block, 'link');
		const pubDate = new Date(tag(block, 'pubDate'));
		if (!title || !/^https?:\/\//.test(link) || Number.isNaN(pubDate.getTime())) continue;
		out.push({ title, link, pubDate, guid: tag(block, 'guid') });
	}
	// An empty or unreadable feed is a failure, never "nothing new": saving an empty seen list on a
	// first run would make the next run post the whole archive.
	if (!out.length) throw new DataError('the CFP feed has no items that could be read');
	return out;
}

/** `cfp:<post number>` from a WordPress guid (`…/?p=825603`); otherwise a stable hash of the guid or link. */
export function itemId({ guid, link }) {
	const m = /[?&]p=(\d+)\b/.exec(guid ?? '');
	if (m) return `cfp:${m[1]}`;
	return `cfp:g-${createHash('sha256').update(guid || link).digest('hex').slice(0, 16)}`;
}

/** Lowercased headline text with tags dropped, entities decoded and spaces collapsed, for matching. */
export function titleKey(text) {
	return decode(String(text).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim().toLowerCase();
}

function attr(tagText, name) {
	const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i').exec(tagText);
	return m ? decode(m[1] ?? m[2] ?? m[3]) : null;
}

/** An http(s) link that is not on CFP itself, or null. */
function sourceHref(href) {
	if (!href) return null;
	try {
		const u = new URL(href);
		if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
		if (/(^|\.)citizenfreepress\.com$/i.test(u.hostname)) return null;
		// The parsed form: trimmed, scheme lowercased, so it always passes validateCfp's link check.
		return u.href;
	} catch {
		return null;
	}
}

/**
 * The homepage's headlines as a Map of titleKey → source href, from every `<a class="headline-link">`.
 * The page lists newest first, so the first of a repeated headline wins. Links back to CFP are left out.
 */
export function parseHomeLinks(html) {
	const links = new Map();
	for (const [, open, text] of String(html).matchAll(/<a(\s[^>]*)>([\s\S]*?)<\/a>/gi)) {
		const cls = attr(open, 'class');
		if (!cls || !cls.split(/\s+/).includes('headline-link')) continue;
		const href = sourceHref(attr(open, 'href'));
		const key = titleKey(text);
		if (!href || !key || links.has(key)) continue;
		links.set(key, href);
	}
	return links;
}

/** A CFP post page's "Go To Article" link, or null when it has none (some posts are only a video). */
export function parsePostLink(html) {
	for (const [, open, text] of String(html).matchAll(/<a(\s[^>]*)>([\s\S]*?)<\/a>/gi)) {
		if (!/^\s*go to article\b/i.test(decode(text.replace(/<[^>]*>/g, '')))) continue;
		const href = sourceHref(attr(open, 'href'));
		if (href) return href;
	}
	return null;
}

/** `nbcnews.com (CFP)`: the link's host without `www.`, marked as found through CFP. */
export function sourceLabel(href) {
	return `${new URL(href).hostname.replace(/^www\./i, '')} (CFP)`;
}

export function toCfpItems(parsed) {
	const seen = new Set();
	const out = [];
	for (const p of parsed) {
		const id = itemId(p);
		if (seen.has(id)) continue;
		seen.add(id);
		out.push({ kind: 'cfp_item', id, roundupAt: etIso(p.pubDate), title: p.title, url: p.link, sourceName: SOURCE_NAME });
	}
	return out;
}

/** A `cfp_item` against INGEST. Returns an error text or null. */
export function validateCfp(item) {
	if (item?.kind !== 'cfp_item') return 'kind must be cfp_item';
	if (!isId(item.id)) return 'id breaks the id rules';
	if (!isZonedTime(item.roundupAt)) return 'roundupAt must be a time with its zone';
	if (!isText(item.title)) return 'title is required';
	if (typeof item.url !== 'string' || !/^https?:\/\//.test(item.url)) return 'url must be a link';
	if (item.storyId !== undefined && !isId(item.storyId)) return 'storyId breaks the id rules';
	const extra = Object.keys(item).filter((k) => !['kind', 'id', 'roundupAt', 'title', 'url', 'sourceName', 'storyId'].includes(k));
	if (extra.length) return `unexpected field ${extra[0]}`;
	return null;
}

/**
 * Split the feed into items to post and items only to mark seen, given the saved state. The first run
 * sets a floor (`since`, now minus FIRST_RUN_HOURS): no item published before it is ever posted, so a
 * short feed followed by the full one can't bring the archive back. Returns { post, seenOnly, since }.
 */
export function newItems(items, stateData, now) {
	const since = stateData?.since ?? new Date(now.getTime() - FIRST_RUN_HOURS * 3600_000).toISOString();
	const floor = Date.parse(since);
	const seen = new Set(Array.isArray(stateData?.seen) ? stateData.seen : []);
	const post = items.filter((i) => Date.parse(i.roundupAt) >= floor && !seen.has(i.id));
	const seenOnly = Array.isArray(stateData?.seen) ? [] : items.filter((i) => Date.parse(i.roundupAt) < floor).map((i) => i.id);
	return { post, seenOnly, since };
}

function remember(data, ids) {
	const old = Array.isArray(data.seen) ? data.seen : [];
	data.seen = [...new Set([...ids, ...old])].slice(0, SEEN_MAX);
}

/** GET a CFP post page once (it's only a fallback): its text, null when it's missing (404, 410, …), or a DataError when CFP is down or refusing us (5xx, 403, 429, network, timeout). */
async function getPostPage(url, ctx) {
	// Only CFP's own post pages are opened; a feed link to anywhere else is treated as missing.
	try {
		if (!/(^|\.)citizenfreepress\.com$/i.test(new URL(url).hostname)) return null;
	} catch {
		return null;
	}
	let res;
	try {
		res = await ctx.fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(POST_PAGE_TIMEOUT_MS) });
	} catch {
		throw new DataError('a CFP post page could not be fetched');
	}
	if (res.ok) {
		try {
			return await res.text();
		} catch {
			throw new DataError('a CFP post page could not be read');
		}
	}
	// Free the connection now; the body of a refused page is never used.
	await res.body?.cancel().catch(() => {});
	// 403 and 429 mean CFP is refusing or rate-limiting the feeder, so stop like a 5xx.
	if (res.status >= 500 || res.status === 403 || res.status === 429) {
		throw new DataError(`a CFP post page answered HTTP ${res.status}`);
	}
	return null;
}

/**
 * Point each item at the story's own source (NEWS-436). The homepage's headline links come first; an item
 * not found there uses its post page's "Go To Article" link; failing that it keeps CFP's own link and
 * "Citizen Free Press". The homepage failing or giving no links is a log line only, never a failure. A post
 * page that is missing (404, 410, …) only skips that item; one that fails or refuses (5xx, 403, 429, network,
 * timeout) stops the run opening post pages, since CFP is down or blocking the feeder.
 */
async function linkSources(items, ctx) {
	let links = new Map();
	try {
		const home = await fetchSource('the CFP homepage', HOME_URL, {
			fetch: ctx.fetch,
			sleep: ctx.sleep,
			as: 'text',
			headers: { 'user-agent': USER_AGENT }
		});
		links = parseHomeLinks(home);
		if (!links.size) ctx.log('the CFP homepage had no headline links; items use their post pages or CFP links');
	} catch (err) {
		if (!(err instanceof DataError)) throw err;
		ctx.log(`${err.message}; items use their post pages or CFP links`);
	}
	let postPages = true;
	let opened = 0;
	for (const item of items) {
		let href = links.get(titleKey(item.title)) ?? null;
		if (!href && postPages && opened >= MAX_POST_PAGES) {
			ctx.log(`opened ${MAX_POST_PAGES} CFP post pages; the rest keep CFP links this run`);
			postPages = false;
		}
		if (!href && postPages) {
			opened += 1;
			try {
				const page = await getPostPage(item.url, ctx);
				href = page === null ? null : parsePostLink(page);
			} catch (err) {
				if (!(err instanceof DataError)) throw err;
				postPages = false;
			}
		}
		if (href) {
			item.url = href;
			item.sourceName = sourceLabel(href);
		}
	}
}

// ---- story link (NEWS-490) ----

const STORY_PAGE_LIMIT = 200;
/** At most this many list pages (200 stories each) per run, so a runaway cursor can't loop forever. */
export const MAX_STORY_PAGES = 25;
const STORY_TIMEOUT_MS = 15_000;
/** A story qualifies with this many distinct tag hits. */
export const MIN_TAG_HITS = 2;

/** NFKC-normalize and lowercase, then every run of characters that are not letters, combining marks or digits becomes one space; trimmed. */
function words(text) {
	return String(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

/** A tag's words: its name without a leading `#`, as `words()`. Empty when the name has none. */
export function tagWords(name) {
	return words(String(name ?? '').replace(/^\s*#+/, ''));
}

/** The text a tag is matched against: the headline plus the words of the URL's path (no host, no query). */
export function matchText({ title, url }) {
	let path = '';
	try {
		const raw = new URL(url).pathname;
		try {
			path = decodeURIComponent(raw);
		} catch {
			path = raw;
		}
	} catch {
		path = '';
	}
	return words(`${title} ${path}`);
}

/**
 * The id of the one story with the most distinct tag hits (at least MIN_TAG_HITS), or null. A tie for the
 * most hits, or no story with enough, links nothing: a wrong link is worse than a missing one.
 * `stories` is `[{ id, tags: [name, …] }]` (or `[{ slug, name }]` tags, as the read-back gives them).
 */
export function matchStory(item, stories) {
	const text = ` ${matchText(item)} `;
	let best = 0;
	let winners = [];
	for (const st of stories) {
		const hits = new Set();
		for (const t of st.tags ?? []) {
			const w = tagWords(typeof t === 'string' ? t : t?.name);
			if (w && text.includes(` ${w} `)) hits.add(w);
		}
		// A tag inside a longer tag that also hit is the same phrase: only the longest counts
		// (`#hormuz` inside `#strait-of-hormuz` is one hit, not two).
		for (const w of [...hits]) {
			for (const h of hits) {
				if (h !== w && ` ${h} `.includes(` ${w} `)) {
					hits.delete(w);
					break;
				}
			}
		}
		if (hits.size < MIN_TAG_HITS || hits.size < best) continue;
		if (hits.size > best) {
			best = hits.size;
			winners = [];
		}
		winners.push(st.id);
	}
	return winners.length === 1 ? winners[0] : null;
}

class StoryReadError extends Error {
	constructor(message, status = null) {
		super(message);
		this.status = status;
	}
}

async function getStoryJson(path, ctx) {
	const base = ctx.env.INGEST_BASE_URL.replace(/\/+$/, '');
	let res;
	try {
		res = await ctx.fetch(`${base}${path}`, {
			headers: { authorization: `Bearer ${ctx.env[cfpSpec.tokenKey]}` },
			signal: AbortSignal.timeout(STORY_TIMEOUT_MS)
		});
	} catch {
		throw new StoryReadError('a network error');
	}
	if (!res.ok) {
		await res.body?.cancel().catch(() => {});
		throw new StoryReadError(`HTTP ${res.status}`, res.status);
	}
	try {
		return await res.json();
	} catch {
		throw new StoryReadError('an unreadable answer');
	}
}

/**
 * The open, shared, unremoved stories with their tag names, from `GET /api/ingest/story` (paged) and each
 * one's read-back. Throws StoryReadError on any failure. The feeder's token sees only shared stories (it
 * creates none); a story that reads back private, closed or removed is skipped all the same.
 */
async function readCandidates(ctx) {
	const listed = [];
	let cursor = null;
	for (let page = 0; ; page += 1) {
		if (page >= MAX_STORY_PAGES) throw new StoryReadError('too many pages');
		const q = `?limit=${STORY_PAGE_LIMIT}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
		const body = await getStoryJson(`/api/ingest/story${q}`, ctx);
		if (!Array.isArray(body?.items)) throw new StoryReadError('an unreadable answer');
		for (const it of body.items) {
			if (typeof it?.id === 'string' && it.removed !== true && it.status !== 'closed') listed.push(it.id);
		}
		cursor = typeof body.nextCursor === 'string' && body.nextCursor ? body.nextCursor : null;
		if (!cursor) break;
	}
	const out = [];
	for (const id of listed) {
		let body;
		try {
			body = await getStoryJson(`/api/ingest/story/${encodeURIComponent(id)}`, ctx);
		} catch (err) {
			// Made private or removed from view since the list was read: skip that one story.
			if (err instanceof StoryReadError && err.status === 404) continue;
			throw err;
		}
		const st = body?.item;
		if (!st || !Array.isArray(st.tags)) throw new StoryReadError('an unreadable answer');
		if (st.removedAt || st.status === 'closed' || st.ownerUserId) continue;
		out.push({ id, tags: st.tags.map((t) => t?.name) });
	}
	return out;
}

/**
 * Set `storyId` on each item that matches one tracked story (NEWS-490). Never blocks posting: any read
 * failure is one log line and the items post without `storyId` (no Telegram line).
 */
async function linkStories(items, ctx) {
	if (ctx.dryRun || !ctx.env.INGEST_BASE_URL || !ctx.env[cfpSpec.tokenKey]) return;
	let stories;
	try {
		stories = await readCandidates(ctx);
	} catch (err) {
		if (!(err instanceof StoryReadError)) throw err;
		ctx.log(`the stories could not be read (${err.message}); items post without a story link`);
		return;
	}
	for (const item of items) {
		const id = matchStory(item, stories);
		// An id the ingest rules would refuse must not make validateCfp skip the item: leave it unlinked.
		if (id && isId(id)) item.storyId = id;
	}
}

async function build(ctx) {
	if (!ctx.dryRun && !ctx.env.FEEDERS_STATE_DIR) throw new ConfigError('FEEDERS_STATE_DIR is required for the CFP seen list');
	const xml = await fetchSource('the CFP feed', FEED_URL, { fetch: ctx.fetch, sleep: ctx.sleep, as: 'text', headers: { 'user-agent': USER_AGENT } });
	const items = toCfpItems(parseFeed(xml));
	const { post, seenOnly, since } = newItems(items, ctx.state.data, ctx.now());
	if (post.length) await linkSources(post, ctx);
	if (post.length) await linkStories(post, ctx);
	// An item that breaks the ingest rules is logged and marked seen, so it can't block the ones after it.
	const good = [];
	const skipped = [];
	for (const item of post) {
		const problem = validateCfp(item);
		if (problem) {
			ctx.log(`skipped ${item.id}: ${problem}`);
			skipped.push(item.id);
		} else good.push(item);
	}
	if (!ctx.dryRun) {
		ctx.state.data.since = since;
		remember(ctx.state.data, [...seenOnly, ...skipped]);
	}
	return { items: good };
}

export const cfpSpec = Object.freeze({
	name: 'cfp',
	tokenKey: 'CFP_FEEDER_TOKEN',
	build,
	validate: validateCfp,
	// A story removed or made private between the read and the post: post the item unlinked
	// (NEWS-490: matching never blocks posting). Any other 422 still fails the run.
	fix(item, error) {
		if (item.storyId === undefined || !/\bstoryId\b/.test(String(error))) return null;
		const { storyId, ...rest } = item;
		return rest;
	},
	// 201 and 200 (unchanged) are seen; so is 409, which is left as is.
	onPosted(results, ctx) {
		remember(ctx.state.data, results.map((r) => r.id));
	}
});
