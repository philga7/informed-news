// CFP plain-list feeder (NEWS-416): each new Citizen Free Press RSS item becomes one `cfp_item`.
// No topic, no status, no footer (docs/feeders/cfp.md).
import { createHash } from 'node:crypto';
import { DataError, fetchSource } from '../lib/http.mjs';
import { ConfigError } from '../lib/env.mjs';
import { isId, isText, isZonedTime } from '../lib/checks.mjs';
import { etIso } from '../lib/time.mjs';

export const FEED_URL = 'https://citizenfreepress.com/feed/';
export const SOURCE_NAME = 'Citizen Free Press';
/** With no seen list yet (the first run), only items this recent post; older ones are marked seen. */
export const FIRST_RUN_HOURS = 24;
/** The seen list keeps the newest ids, enough to cover the whole feed (about 1,900 items) with room. */
export const SEEN_MAX = 5000;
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
	const extra = Object.keys(item).filter((k) => !['kind', 'id', 'roundupAt', 'title', 'url', 'sourceName'].includes(k));
	if (extra.length) return `unexpected field ${extra[0]}`;
	return null;
}

/** Split the feed into items to post and items only to mark seen, given the saved state. */
export function newItems(items, stateData, now) {
	if (!Array.isArray(stateData?.seen)) {
		const cutoff = now.getTime() - FIRST_RUN_HOURS * 3600_000;
		const post = items.filter((i) => Date.parse(i.roundupAt) >= cutoff);
		const seenOnly = items.filter((i) => Date.parse(i.roundupAt) < cutoff).map((i) => i.id);
		return { post, seenOnly };
	}
	const seen = new Set(stateData.seen);
	return { post: items.filter((i) => !seen.has(i.id)), seenOnly: [] };
}

function remember(data, ids, keepOnly = null) {
	let old = Array.isArray(data.seen) ? data.seen : [];
	// Ids that have left the feed can't come back from it, so the list stays no larger than the feed.
	if (keepOnly) old = old.filter((id) => keepOnly.has(id));
	data.seen = [...new Set([...ids, ...old])].slice(0, SEEN_MAX);
}

async function build(ctx) {
	if (!ctx.dryRun && !ctx.env.FEEDERS_STATE_DIR) throw new ConfigError('FEEDERS_STATE_DIR is required for the CFP seen list');
	const xml = await fetchSource('the CFP feed', FEED_URL, { fetch: ctx.fetch, sleep: ctx.sleep, as: 'text', headers: { 'user-agent': USER_AGENT } });
	const items = toCfpItems(parseFeed(xml));
	const { post, seenOnly } = newItems(items, ctx.state.data, ctx.now());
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
	if (!ctx.dryRun) remember(ctx.state.data, [...seenOnly, ...skipped], new Set(items.map((i) => i.id)));
	return { items: good };
}

export const cfpSpec = Object.freeze({
	name: 'cfp',
	tokenKey: 'CFP_FEEDER_TOKEN',
	build,
	validate: validateCfp,
	// 201 and 200 (unchanged) are seen; so is 409, which is left as is.
	onPosted(results, ctx) {
		remember(ctx.state.data, results.map((r) => r.id));
	}
});
