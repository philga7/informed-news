import { apiUrl } from '$lib/api/apiUrl';
import { ADMIN_CATEGORIES_HREF } from '$lib/shell/shellNav';
import { signInHref } from '$lib/shell/signInReturn';
/**
 * My topics (NEWS-312): the per-topic counts from `GET /api/brief/overview`
 * (`topics`), the reader's follow and hide from `GET /api/topic-states`, and the
 * small text rules the box, All topics and topic pages share.
 */

export type TopicLevel = 'core' | 'watch';

export type TopicSummary = {
	topicId: string;
	name: string;
	level: TopicLevel;
	shown: number;
	filteredOut: number;
	lastNewAt: string | null;
	keywords: string[];
};

export type TopicState = 'follow' | 'hide';

export type MyTopicsData = {
	summaries: TopicSummary[];
	/** Empty when signed out (as `summaries` is) or the states could not be read. */
	states: Map<string, TopicState>;
	signedIn: boolean;
	/** False when the reader has no account (password-only session): no follow or hide. */
	canFollow: boolean;
	/**
	 * True when a signed-in reader's states read failed (not the no-account 403): their hidden
	 * topics are unknown, so a view that must never show one (the Home heatmap) holds back.
	 */
	statesUnknown?: boolean;
};

/** Signed out: no topics, counts or states (NEWS-365). */
export const SIGNED_OUT_TOPICS: MyTopicsData = { summaries: [], states: new Map(), signedIn: false, canFollow: false };

/** The Brief's window: shown and filtered-out counts cover the last two days. */
export const TOPIC_WINDOW_MS = 48 * 60 * 60 * 1000;

export const TOPICS_HREF = '/shell/topics';
/** Edit topics lives in the admin Categories & topics tab (NEWS-465). */
export const TOPICS_EDIT_HREF = ADMIN_CATEGORIES_HREF;
export const FILTERED_HREF = '/shell/filtered';

export function topicHref(topicId: string, storyId?: string | null): string {
	const base = `${TOPICS_HREF}/${encodeURIComponent(topicId)}`;
	return storyId ? `${base}?story=${encodeURIComponent(storyId)}` : base;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

/** `topics` from the overview body; anything malformed is skipped. */
export function parseTopicSummaries(body: unknown): TopicSummary[] {
	if (!isRecord(body) || !Array.isArray(body.topics)) return [];
	const out: TopicSummary[] = [];
	for (const raw of body.topics) {
		if (!isRecord(raw) || typeof raw.topicId !== 'string' || typeof raw.name !== 'string') continue;
		out.push({
			topicId: raw.topicId,
			name: raw.name,
			level: raw.level === 'watch' ? 'watch' : 'core',
			shown: count(raw.shown),
			filteredOut: count(raw.filteredOut),
			lastNewAt: typeof raw.lastNewAt === 'string' ? raw.lastNewAt : null,
			keywords: Array.isArray(raw.keywords)
				? raw.keywords.filter((k): k is string => typeof k === 'string' && k.trim() !== '')
				: [],
		});
	}
	return out;
}

export function parseTopicStates(body: unknown): Map<string, TopicState> {
	const states = new Map<string, TopicState>();
	if (!isRecord(body) || !Array.isArray(body.states)) return states;
	for (const raw of body.states) {
		if (!isRecord(raw) || typeof raw.topicId !== 'string') continue;
		if (raw.state === 'follow' || raw.state === 'hide') states.set(raw.topicId, raw.state);
	}
	return states;
}

/** Followed topics first, then the Brief's order. Hidden topics go to their own list. */
export function orderMyTopics(
	summaries: readonly TopicSummary[],
	states: ReadonlyMap<string, TopicState>,
): { visible: TopicSummary[]; hidden: TopicSummary[] } {
	const followed = summaries.filter((s) => states.get(s.topicId) === 'follow');
	const rest = summaries.filter((s) => !states.has(s.topicId));
	const hidden = summaries.filter((s) => states.get(s.topicId) === 'hide');
	return { visible: [...followed, ...rest], hidden };
}

export function countsLabel(summary: Pick<TopicSummary, 'shown' | 'filteredOut'>): string {
	return `${summary.shown} shown · ${summary.filteredOut} filtered out`;
}

export function hiddenLabel(n: number): string {
	return n === 1 ? '1 hidden topic' : `${n} hidden topics`;
}

export const LEVEL_NAME: Record<TopicLevel, string> = { core: 'Core', watch: 'Watch' };

const MAX_KEYWORDS = 4;

/**
 * "Why shown": only rules the topic really has. The level, the keywords (only
 * sent to a signed-in reader, at most four), and "nothing new since <day>" when
 * nothing is shown and the last kept story is older than the window.
 */
export function whyShown(summary: TopicSummary, now: Date, timeZone?: string): string {
	const parts = [LEVEL_NAME[summary.level]];
	if (summary.keywords.length > 0) {
		parts.push(`keywords ${summary.keywords.slice(0, MAX_KEYWORDS).join(', ')}`);
	}
	if (summary.shown === 0 && summary.lastNewAt) {
		const at = Date.parse(summary.lastNewAt);
		if (!Number.isNaN(at) && at < now.getTime() - TOPIC_WINDOW_MS) {
			const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(new Date(at));
			parts.push(`nothing new since ${day}`);
		}
	}
	return parts.join(' · ');
}

async function readJson(url: string): Promise<{ status: number; body: unknown } | null> {
	try {
		const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
		const body: unknown = response.ok ? await response.json() : null;
		return { status: response.status, body };
	} catch {
		return null;
	}
}

/** Null when the overview cannot be read. Signed out there are no topics (NEWS-365); states need an account. */
export async function loadMyTopics(): Promise<MyTopicsData | null> {
	const overview = await readJson(apiUrl('/api/brief/overview'));
	if (!overview || overview.status !== 200) return null;
	return myTopicsFromOverview(overview.body);
}

/** The same, from an overview body already read (the dashboard reads it for its header). */
export async function myTopicsFromOverview(body: unknown): Promise<MyTopicsData> {
	const signedIn = isRecord(body) && body.signedIn === true;
	if (!signedIn) return SIGNED_OUT_TOPICS;
	const summaries = parseTopicSummaries(body);
	const states = await readJson(apiUrl('/api/topic-states'));
	if (!states || states.status !== 200) {
		// Without the reader's states, hidden topics would reappear and writes would fail: no controls.
		// A 403 is a session with no account, which has no states; anything else is a failed read.
		const statesUnknown = !states || states.status !== 403;
		return { summaries, states: new Map(), signedIn, canFollow: false, statesUnknown };
	}
	return { summaries, states: parseTopicStates(states.body), signedIn, canFollow: true };
}

/** Set (follow or hide) or clear (null) one topic's state. True when the server took it. */
export async function writeTopicState(topicId: string, state: TopicState | null): Promise<boolean> {
	try {
		const response = await fetch(apiUrl(`/api/topics/${encodeURIComponent(topicId)}/follow-state`), {
			method: state === null ? 'DELETE' : 'PUT',
			credentials: 'include',
			headers: state === null ? undefined : { 'content-type': 'application/json' },
			body: state === null ? undefined : JSON.stringify({ state }),
		});
		return response.ok;
	} catch {
		return false;
	}
}

export const TOPIC_STATE_ERROR = 'Could not save that. Try again.';

/** The new states after one change, for an immediate redraw. */
export function withTopicState(
	states: ReadonlyMap<string, TopicState>,
	topicId: string,
	state: TopicState | null,
): Map<string, TopicState> {
	const next = new Map(states);
	if (state === null) next.delete(topicId);
	else next.set(topicId, state);
	return next;
}

/**
 * Where an old shared Brief link `/latest/<category>/<index>` goes now: the topic
 * page of the first section that holds that story, with it open; otherwise All
 * topics.
 */
export function latestRedirectTarget(
	pathname: string,
	stories: readonly { id?: string | null }[],
	sections: readonly { topicId: string; storyIds: readonly string[]; moreIds: readonly string[] }[],
): string {
	const match = /^\/latest\/[^/]+\/(\d+)\/?$/.exec(pathname);
	if (!match?.[1]) return TOPICS_HREF;
	const id = stories[Number(match[1])]?.id;
	if (!id) return TOPICS_HREF;
	const section = sections.find((s) => s.storyIds.includes(id) || s.moreIds.includes(id));
	return section ? topicHref(section.topicId, id) : TOPICS_HREF;
}

/**
 * Where an old Brief address goes (NEWS-312): `/brief`, `/latest` and
 * `/latest/<category>` to All topics; `/latest/<category>/<index>` through
 * `latestRedirectTarget`, reading the Brief to find the story. A read that finds
 * no session goes to sign-in, which comes back to the story link (NEWS-506); any
 * other failed read goes to All topics.
 */
export async function legacyBriefTarget(
	pathname: string,
	load: () => Promise<{
		signedOut?: boolean;
		stories: readonly { id?: string | null }[];
		overview: { sections: readonly { topicId: string; storyIds: readonly string[]; moreIds: readonly string[] }[] } | null;
	}>,
): Promise<string> {
	if (!/^\/latest\/[^/]+\/\d+\/?$/.test(pathname)) return TOPICS_HREF;
	try {
		const brief = await load();
		if (brief.signedOut) return signInHref(pathname);
		return latestRedirectTarget(pathname, brief.stories, brief.overview?.sections ?? []);
	} catch {
		return TOPICS_HREF;
	}
}
