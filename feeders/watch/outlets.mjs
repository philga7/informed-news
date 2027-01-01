// The news outlets' own posts, from their verified Bluesky accounts (NEWS-553, and the story watcher since). No key, and no outlet's site is opened.
import { fetchSource } from '../lib/http.mjs';

const API = 'https://public.api.bsky.app/xrpc/';
const PAGE = 'https://bsky.app/profile/';
const TIMING = { timeoutMs: 15_000, retryDelayMs: 3_000 };
/** Posts asked for per outlet: the busiest posts about four an hour, so this also covers a few hours off. */
const PER_OUTLET = 30;
/** getPosts takes this many at once. */
const LOOKUP_MAX = 25;
const TEXT_MAX = 400;

/** Bluesky handle → the name readers see. Taking an outlet off the feed is removing its line. */
export const OUTLETS = Object.freeze({
	'reuters.com': 'Reuters',
	'apnews.com': 'AP',
	'afp.com': 'AFP',
	'aljazeera.com': 'Al Jazeera',
	'theguardian.com': 'The Guardian',
	'cnn.com': 'CNN',
	'nbcnews.com': 'NBC News',
	'cbsnews.com': 'CBS News',
	'npr.org': 'NPR',
	'nytimes.com': 'The New York Times',
	'washingtonpost.com': 'The Washington Post',
	'wsj.com': 'The Wall Street Journal',
	'bloomberg.com': 'Bloomberg',
	'politico.com': 'Politico',
	'axios.com': 'Axios',
	'france24.com': 'France 24',
	'timesofisrael.com': 'The Times of Israel',
	'kyivindependent.com': 'The Kyiv Independent'
});
/** Fewer outlets than this answering means Bluesky itself is in trouble, not one account. */
export const OUTLETS_MIN = 12;

const webLink = (value) => (URL.canParse(value) && /^https?:$/.test(new URL(value).protocol) ? new URL(value).href : null);
/** Text on one line, without control characters. */
const oneLine = (text) => String(text ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, TEXT_MAX);

/** One of an outlet's own posts, or null for a repost, another account's post or one that can't be read. */
export function toPost(entry, handle) {
	const post = entry?.post;
	const at = Date.parse(post?.record?.createdAt);
	if (!post || entry.reason || post.author?.handle !== handle || post.author.verification?.verifiedStatus !== 'valid') return null;
	if (typeof post.uri !== 'string' || Number.isNaN(at)) return null;
	const card = post.embed?.external ?? post.embed?.media?.external;
	const inText = (post.record.facets ?? []).flatMap((f) => f?.features ?? []).map((f) => f?.uri);
	return {
		uri: post.uri,
		outlet: handle,
		at: new Date(at).toISOString(),
		text: oneLine(post.record.text),
		title: oneLine(card?.title),
		about: oneLine(card?.description),
		// The outlet's own report; the post itself when it links to none.
		url: [card?.uri, ...inText].map(webLink).find(Boolean) ?? `${PAGE}${handle}/post/${post.uri.split('/').at(-1)}`
	};
}

/** Every outlet's latest posts. Resolves to { posts, read: how many outlets answered, failed: a line for each that did not }. */
export async function readOutlets(ctx) {
	const answers = await Promise.all(
		Object.keys(OUTLETS).map(async (handle) => {
			try {
				const { feed } = await fetchSource(handle, `${API}app.bsky.feed.getAuthorFeed?actor=${handle}&limit=${PER_OUTLET}&filter=posts_no_replies`, { ...ctx, ...TIMING });
				const posts = (Array.isArray(feed) ? feed : []).map((entry) => toPost(entry, handle)).filter(Boolean);
				return posts.length ? { posts } : { failed: `${handle} gave no posts of its own` };
			} catch (err) {
				return { failed: err.message };
			}
		})
	);
	const ok = answers.filter((a) => a.posts);
	return { posts: ok.flatMap((a) => a.posts), read: ok.length, failed: answers.map((a) => a.failed).filter(Boolean) };
}

/** Of these post addresses, the ones still up. A deleted post is not used. */
export async function stillUp(uris, ctx) {
	const up = new Set();
	for (let i = 0; i < uris.length; i += LOOKUP_MAX) {
		const query = uris.slice(i, i + LOOKUP_MAX).map((uri) => `uris=${encodeURIComponent(uri)}`).join('&');
		const { posts } = await fetchSource('Bluesky', `${API}app.bsky.feed.getPosts?${query}`, { ...ctx, ...TIMING });
		for (const post of posts ?? []) up.add(post?.uri);
	}
	return up;
}
