/**
 * Cmd-K search (NEWS-387): the read, the Go to list built in the page, and the rows the
 * palette draws (the Round 4 CmdK and PhoneCmdK artboards). Pure helpers; the palette owns
 * the timers and the keyboard.
 */
import { formatTimeAgoShort } from '$lib/brief/assemble';
import { CARD_TITLE, dayLabel, etDateOf, CURRENT_CARDS, morningHref } from '$lib/morning/morningModel';
import { isHttpUrl } from '$lib/dashboard/cfpFormat';
import { SHELL_NAV } from './shellNav';
import { apiUrl } from '$lib/api/apiUrl';

/** Typing waits this long before reading. */
export const SEARCH_DEBOUNCE_MS = 150;
export const SEARCH_MAX_QUERY = 100;

export type SearchStory = {
	id: string;
	title: string;
	status: string;
	role: string;
	hubTitle: string | null;
	newCount: number;
	latestEntryAt: string | null;
	latestEntryPrecision: string | null;
};

/** An entry, Breaking item, CFP item or any later kind (NEWS-533). The server says what to call it and where it opens. */
export type SearchUpdate = {
	kind: string;
	label: string;
	id: string;
	title: string;
	at: string;
	precision: string;
	/** Opens this story, at `entryId` when set; otherwise `url`, another site. */
	storyId: string | null;
	entryId: string | null;
	url: string | null;
};

export type SearchAnswer = {
	stories: SearchStory[];
	updates: SearchUpdate[];
	topics: { topicId: string; name: string; shown: number }[];
	sources: { name: string; citations: number }[];
};

export type SearchGroup = 'stories' | 'updates' | 'topics' | 'sources' | 'pages';

export type SearchRow = {
	key: string;
	group: SearchGroup;
	title: string;
	/** The blue "+N new" beside a story's title. */
	extra: string | null;
	meta: string;
	href: string;
	/** On another site: it opens in a new tab. */
	external?: true;
};

export const GROUP_TITLE: Record<SearchGroup, string> = {
	stories: 'Stories',
	updates: 'Updates',
	topics: 'Topics',
	sources: 'Sources',
	pages: 'Go to',
};

const GROUP_ORDER: readonly SearchGroup[] = ['stories', 'updates', 'topics', 'sources', 'pages'];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const str = (value: unknown): value is string => typeof value === 'string';
const strOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';
const count = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function isStory(value: unknown): value is SearchStory {
	return (
		isRecord(value) &&
		str(value.id) &&
		str(value.title) &&
		str(value.status) &&
		str(value.role) &&
		strOrNull(value.hubTitle) &&
		count(value.newCount) &&
		strOrNull(value.latestEntryAt) &&
		strOrNull(value.latestEntryPrecision)
	);
}

function isUpdate(value: unknown): value is SearchUpdate {
	return (
		isRecord(value) &&
		str(value.kind) &&
		str(value.label) &&
		str(value.id) &&
		str(value.title) &&
		str(value.at) &&
		str(value.precision) &&
		strOrNull(value.storyId) &&
		strOrNull(value.entryId) &&
		strOrNull(value.url) &&
		(value.storyId !== null || isHttpUrl(value.url))
	);
}

/** The answer of `GET /api/search`, or null when it is not that shape. */
export function parseSearchAnswer(body: unknown): SearchAnswer | null {
	if (!isRecord(body) || body.ok !== true) return null;
	const { stories, topics, sources } = body;
	// A server from before NEWS-533 sends none. One that can't be opened is left out, not the whole answer:
	// a link a feed got wrong should not stop search.
	const updates = Array.isArray(body.updates) ? body.updates.filter(isUpdate) : [];
	if (!Array.isArray(stories) || !Array.isArray(topics) || !Array.isArray(sources)) return null;
	if (!stories.every(isStory)) return null;
	if (!topics.every((t) => isRecord(t) && str(t.topicId) && str(t.name) && count(t.shown))) return null;
	if (!sources.every((s) => isRecord(s) && str(s.name) && count(s.citations))) return null;
	return { stories, updates, topics, sources } as SearchAnswer;
}

/** Reads the matches for `q`. Throws on a failed read, including a non-200 answer. */
export async function fetchSearch(q: string, signal?: AbortSignal): Promise<SearchAnswer> {
	const response = await fetch(apiUrl(`/api/search?q=${encodeURIComponent(q)}`), {
		credentials: 'include',
		cache: 'no-store',
		signal,
	});
	if (!response.ok) throw new Error(`search ${response.status}`);
	const answer = parseSearchAnswer(await response.json());
	if (answer === null) throw new Error('search answer');
	return answer;
}

const STATUS_WORD: Record<string, string> = {
	developing: 'Developing',
	active: 'Active',
	stalled: 'Stalled',
	waiting: 'Waiting',
};

/** "Active · 13 h ago", "Branch · 1 d ago"; a day-only entry shows its day. Browser clock: draw after mount. */
export function storyMeta(story: SearchStory, now: Date): string {
	const kind = story.role === 'branch' ? 'Branch' : (STATUS_WORD[story.status] ?? story.status);
	if (story.latestEntryAt === null) return kind;
	return withAge(kind, story.latestEntryAt, story.latestEntryPrecision, now);
}

function withAge(kind: string, at: string, precision: string | null, now: Date): string {
	const when = precision === 'day' ? dayLabel(at.slice(0, 10)) : formatTimeAgoShort(at, now);
	return when === null ? kind : `${kind} · ${when}`;
}

/** "Update · 13 h ago" opens its story at the entry; "CFP · 2 d ago ↗" opens another site. */
function updateRow(update: SearchUpdate, now: Date): SearchRow {
	const row = { key: `update:${update.kind}:${update.id}`, group: 'updates' as const, title: update.title, extra: null };
	const meta = withAge(update.label, update.at, update.precision, now);
	if (update.storyId === null) return { ...row, meta: `${meta} ↗`, href: update.url ?? '', external: true };
	const story = `/shell/story/${encodeURIComponent(update.storyId)}`;
	return { ...row, meta, href: update.entryId === null ? story : `${story}?entry=${encodeURIComponent(update.entryId)}` };
}

/** Go to: the four main pages and today's three Morning pages (today in ET), built with no read. */
export function goToRows(now: Date): SearchRow[] {
	const today = etDateOf(now);
	const pages: SearchRow[] = SHELL_NAV.map((link) => ({
		key: `page:${link.page}`,
		group: 'pages',
		title: link.label,
		extra: null,
		meta: 'Page',
		href: link.href,
	}));
	const mornings: SearchRow[] = CURRENT_CARDS.map((card) => ({
		key: `morning:${card}`,
		group: 'pages',
		title: `${CARD_TITLE[card]} · ${dayLabel(today)}`,
		extra: null,
		meta: 'Morning page',
		href: morningHref(card, today),
	}));
	return [...pages, ...mornings];
}

/**
 * Every row the palette draws, in its order: Stories, Updates, Topics, Sources, Go to. An empty box is
 * Go to alone; with a query, Go to keeps the pages whose name matches, and a failed read
 * keeps those too (they need no read).
 */
export function searchRows(q: string, answer: SearchAnswer | null, now: Date): SearchRow[] {
	const needle = q.trim().toLowerCase();
	// By name; "morning" also finds the three Morning pages.
	const pages = goToRows(now).filter(
		(row) =>
			needle === '' ||
			row.title.toLowerCase().includes(needle) ||
			(row.key.startsWith('morning:') && needle.length >= 3 && 'morning'.startsWith(needle)),
	);
	// No answer (an empty box, or a failed read): Go to alone, still filtered by the query.
	if (needle === '' || answer === null) return pages;
	const rows: SearchRow[] = [
		...answer.stories.map((story) => ({
			key: `story:${story.id}`,
			group: 'stories' as const,
			title: story.title,
			extra: story.newCount > 0 ? `+${story.newCount} new` : null,
			meta: storyMeta(story, now),
			href: `/shell/story/${encodeURIComponent(story.id)}`,
		})),
		...answer.updates.map((update) => updateRow(update, now)),
		...answer.topics.map((topic) => ({
			key: `topic:${topic.topicId}`,
			group: 'topics' as const,
			title: topic.name,
			extra: null,
			meta: `Topic · ${topic.shown} shown`,
			href: `/shell/topics/${encodeURIComponent(topic.topicId)}`,
		})),
		...answer.sources.map((source) => ({
			key: `source:${source.name}`,
			group: 'sources' as const,
			title: source.name,
			extra: null,
			meta: `Outlet · ${source.citations} ${source.citations === 1 ? 'citation' : 'citations'}`,
			href: `/shell/sources?open=${encodeURIComponent(source.name)}`,
		})),
		...pages,
	];
	return rows;
}

/** The rows split by group, in the palette's order, leaving out empty groups. */
export function groupRows(rows: readonly SearchRow[]): { group: SearchGroup; rows: SearchRow[] }[] {
	return GROUP_ORDER.map((group) => ({ group, rows: rows.filter((row) => row.group === group) })).filter(
		(entry) => entry.rows.length > 0,
	);
}
