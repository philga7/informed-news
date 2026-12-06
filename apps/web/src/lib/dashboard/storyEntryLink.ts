/**
 * Story-entry deep links (NEWS-229). The site already opens
 * `/shell/story/<storyId>?entry=<entryId>` on that entry. This is the
 * contract for that form: the same caller ids ingest stores, no short code.
 * The morning line that carries one lives in the same module.
 */

/** 1 to 200 letters, digits, `.`, `_`, `:` or `-`. The ingest caller-id rule. */
const CALLER_ID = /^[A-Za-z0-9._:-]{1,200}$/;

export const MORNING_LINE_MAX = 200;

export type StoryEntryRef = {
	storyId: string;
	entryId: string;
};

export type MorningMessage = {
	line: string;
	href: string;
	storyId: string;
	entryId: string;
};

function isCallerId(value: string): boolean {
	return CALLER_ID.test(value);
}

/** A path segment of only dots is not a story id. URL parsing removes `.` and `..`, and encoding the dots does not keep them. */
function dropsInUrl(id: string): boolean {
	return /^\.+$/.test(id);
}

function decodeSegment(segment: string): string | null {
	try {
		return decodeURIComponent(segment);
	} catch {
		return null;
	}
}

/**
 * Path the site honors, with ids percent-encoded. Null when either id is
 * not a caller id.
 */
export function storyEntryPath(storyId: string, entryId: string): string | null {
	if (!isCallerId(storyId) || !isCallerId(entryId) || dropsInUrl(storyId)) return null;
	return `/shell/story/${encodeURIComponent(storyId)}?entry=${encodeURIComponent(entryId)}`;
}

/**
 * A story-entry link: the story page plus exactly one `entry` id.
 * Accepts a path or an absolute http(s) URL. Anything else is not one.
 */
export function parseStoryEntryLink(input: string): StoryEntryRef | null {
	const absolute = /^[a-z][a-z0-9+.-]*:/i.test(input);
	if (!absolute && !input.startsWith('/shell/story/')) return null;
	let url: URL;
	try {
		url = new URL(input, 'http://story-entry.invalid');
	} catch {
		return null;
	}
	if (absolute && url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	if (url.username !== '' || url.password !== '') return null;
	if (url.hash !== '') return null;
	const storyId = storyIdFromPath(url.pathname);
	if (storyId === null) return null;
	const names = [...url.searchParams.keys()];
	const others = names.filter((name) => name !== 'entry');
	if (names.length - others.length !== 1) return null;
	// The one other key allowed is the Telegram mark (NEWS-301).
	if (others.length > 1 || (others.length === 1 && !telegramMark(url.searchParams))) return null;
	const entryId = soleEntryId(url.searchParams);
	if (entryId === null) return null;
	return { storyId, entryId };
}

function storyIdFromPath(pathname: string): string | null {
	const parts = pathname.split('/');
	if (parts.length !== 4 || parts[1] !== 'shell' || parts[2] !== 'story' || parts[3] === '') return null;
	const storyId = decodeSegment(parts[3]);
	if (storyId === null || !isCallerId(storyId)) return null;
	return storyId;
}

function soleEntryId(params: URLSearchParams): string | null {
	const entries = params.getAll('entry');
	if (entries.length !== 1) return null;
	const entryId = entries[0];
	if (!isCallerId(entryId)) return null;
	return entryId;
}

/** The query names exactly one `from`, and it is `telegram`. */
function telegramMark(params: URLSearchParams): boolean {
	const values = params.getAll('from');
	return values.length === 1 && values[0] === TELEGRAM;
}

/** `from=telegram`: a Telegram link is the entry link plus this (NEWS-301). */
export const TELEGRAM = 'telegram';

function sameStory(routeId: string, storyId: string): boolean {
	if (routeId === storyId) return true;
	const decoded = decodeSegment(routeId);
	return decoded === storyId;
}

/**
 * The entry to highlight on this story page, or null when `storyId` has no
 * single caller-id `entry` (missing, blank, or not an id). Other query keys
 * and a fragment are ignored. The morning-message check stays strict.
 */
export function entryHighlightId(href: string, storyId: string): string | null {
	let url: URL;
	try {
		url = new URL(href);
	} catch {
		return null;
	}
	const pathStory = storyIdFromPath(url.pathname);
	if (pathStory === null || !sameStory(storyId, pathStory)) return null;
	return soleEntryId(url.searchParams);
}

/**
 * True when this story page was opened from a Telegram link: an entry link for
 * `storyId` with exactly one `from=telegram`. Other keys and a fragment do not
 * matter, as for the highlight. The page still checks that the entry is on the story.
 */
export function fromTelegramLink(href: string, storyId: string): boolean {
	let url: URL;
	try {
		url = new URL(href);
	} catch {
		return false;
	}
	return entryHighlightId(href, storyId) !== null && telegramMark(url.searchParams);
}

/** `http(s)://host[:port]` with no path, query, hash, or userinfo. */
function siteOrigin(origin: string): string | null {
	let url: URL;
	try {
		url = new URL(origin);
	} catch {
		return null;
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	if (url.username !== '' || url.password !== '') return null;
	if (url.pathname !== '/' || url.search !== '' || url.hash !== '') return null;
	return url.origin;
}

/** 1 to `MORNING_LINE_MAX` UTF-16 code units, the same count as a headline. */
function morningLine(line: string): boolean {
	if (line.length < 1 || line.length > MORNING_LINE_MAX) return false;
	if (line !== line.trim()) return false;
	for (let i = 0; i < line.length; i += 1) {
		const code = line.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return false;
	}
	return true;
}

/**
 * One line of text, then a newline, then one absolute story-entry link
 * on `origin` with `&from=telegram` (NEWS-301). Null when that message would
 * not pass the check.
 */
export function buildMorningMessage(input: {
	line: string;
	origin: string;
	storyId: string;
	entryId: string;
}): string | null {
	const origin = siteOrigin(input.origin);
	const path = storyEntryPath(input.storyId, input.entryId);
	if (origin === null || path === null || !morningLine(input.line)) return null;
	return `${input.line}\n${origin}${path}&from=${TELEGRAM}`;
}

/**
 * Accepts one morning message for `origin`, or null when it is not one
 * line plus that origin's story-entry link with `&from=telegram`.
 */
export function acceptMorningMessage(text: string, origin: string): MorningMessage | null {
	const base = siteOrigin(origin);
	if (base === null || text.includes('\r')) return null;
	const splitAt = text.indexOf('\n');
	if (splitAt === -1 || text.indexOf('\n', splitAt + 1) !== -1) return null;
	const line = text.slice(0, splitAt);
	const href = text.slice(splitAt + 1);
	if (!morningLine(line)) return null;
	const parsed = parseStoryEntryLink(href);
	const path = parsed ? storyEntryPath(parsed.storyId, parsed.entryId) : null;
	if (!parsed || path === null || href !== `${base}${path}&from=${TELEGRAM}`) return null;
	return { line, href, storyId: parsed.storyId, entryId: parsed.entryId };
}
