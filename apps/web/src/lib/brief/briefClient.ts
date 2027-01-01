/**
 * Browser fetches for the shell Brief. Same URLs and seed body as Kite
 * (`briefSeed.ts`); no Kite imports.
 */

import type { BriefOverviewSection, Story, TopicBriefLevel } from './assemble';
import { apiUrl } from '$lib/api/apiUrl';

export type BriefStory = Story & {
	informed_publisher_domain?: string | null;
	/** Present (true) only when the server has this story as read and unchanged since. */
	informed_seen?: boolean;
	informed_seen_at?: string;
};

export type TopicOverview = {
	notices: string[];
	sections: BriefOverviewSection[];
	quiet: Array<{ id: string; name: string; level: TopicBriefLevel }>;
};

/** Read from the overview JSON, signed in or not. */
export type BriefStatus = {
	/** App version string. `unknown` when the field is missing or not a string. */
	version: string;
	/** True only when the overview field is exactly `true`. */
	signedIn: boolean;
};

export type LoadedBrief = {
	categoryName: string;
	stories: BriefStory[];
	/** Null when the overview is missing or not ok. */
	overview: TopicOverview | null;
	/** Null when the overview response cannot be read. */
	status: BriefStatus | null;
	/** True when the overview says signed out, or a Brief read after it is refused with a 401 (NEWS-506). */
	signedOut: boolean;
};

export type SeedTopic = { id: string; name: string; level: TopicBriefLevel };

export type SeedTopicsResult =
	| { ok: true; topics: SeedTopic[] }
	| { ok: false; unauthenticated: boolean; error: string };

export type SeedPayload = {
	title: string;
	topicId: string;
	urls: string[];
	note?: string;
};

export type SeedFormResult = { ok: true; payload: SeedPayload } | { ok: false; error: string };

export type SeedPostResult =
	| { ok: true }
	| { ok: false; unauthenticated: boolean; error: string };

export const SEED_TITLE_REQUIRED = 'Title is required.';
export const SEED_TOPIC_REQUIRED = 'Choose a topic.';
export const SEED_URL_REQUIRED = 'Add at least one URL.';
export const SEED_ERROR = 'Could not create the story. Check the title and URLs, then try again.';
export const SEED_LOGIN = 'Log in to add stories.';

const STORY_COUNT_DEFAULT = 12;

export function readStoryCount(): number {
	if (typeof localStorage === 'undefined') return STORY_COUNT_DEFAULT;
	const raw = localStorage.getItem('storyCount');
	if (!raw) return STORY_COUNT_DEFAULT;
	const parsed = Number(raw);
	if (!Number.isFinite(parsed) || parsed < 1) return STORY_COUNT_DEFAULT;
	return Math.floor(parsed);
}

export function readSinglePage(): boolean {
	if (typeof localStorage === 'undefined') return false;
	return localStorage.getItem('singlePageMode') === 'sequential';
}

export function storyIndexFromPath(pathname: string): number | null {
	const match = /^\/latest\/[^/]+\/(\d+)$/.exec(pathname);
	if (!match?.[1]) return null;
	const index = Number(match[1]);
	return Number.isInteger(index) ? index : null;
}

/**
 * What to do with one shared href. `replaceState` drops `?shared=1` from the
 * address bar without updating `page.url`, so a missing story must clear the
 * latch in that same turn. Otherwise the next in-app visit of the same href
 * looks already handled.
 */
export type SharedHrefVisit =
	| { action: 'skip' }
	| { action: 'found'; latch: string }
	| { action: 'missing'; latch: '' };

export function sharedHrefVisit(href: string, latch: string, storyFound: boolean): SharedHrefVisit {
	if (latch === href) return { action: 'skip' };
	if (!storyFound) return { action: 'missing', latch: '' };
	return { action: 'found', latch: href };
}

/** Same body as Kite `buildSeedPayload`: trimmed title, topic id, URLs, note only when set. */
export function buildSeedPayload(input: {
	title: string;
	topicId: string;
	note: string;
	urlsText: string;
}): SeedFormResult {
	const title = input.title.trim();
	if (!title) return { ok: false, error: SEED_TITLE_REQUIRED };
	const topicId = input.topicId.trim();
	if (!topicId) return { ok: false, error: SEED_TOPIC_REQUIRED };
	const urls = input.urlsText
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	if (urls.length === 0) return { ok: false, error: SEED_URL_REQUIRED };
	const note = input.note.trim();
	return { ok: true, payload: { title, topicId, ...(note ? { note } : {}), urls } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLevel(value: unknown): value is TopicBriefLevel {
	return value === 'core' || value === 'watch';
}

function stringList(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === 'string');
}

async function getJson(url: string, onUnauthorized?: () => void): Promise<unknown> {
	try {
		const response = await fetch(url, { credentials: 'include' });
		if (response.status === 401) onUnauthorized?.();
		if (!response.ok) return null;
		return await response.json();
	} catch {
		return null;
	}
}

function parseStories(body: unknown): BriefStory[] {
	if (!isRecord(body) || !Array.isArray(body.stories)) return [];
	const stories: BriefStory[] = [];
	for (const item of body.stories) {
		if (!isRecord(item) || typeof item.title !== 'string') continue;
		stories.push(item as BriefStory);
	}
	return stories;
}

/** A missing flag is signed out; a missing version is `unknown`. */
export function parseBriefStatus(body: unknown): BriefStatus | null {
	if (!isRecord(body)) return null;
	return {
		version: typeof body.version === 'string' ? body.version : 'unknown',
		signedIn: body.signedIn === true,
	};
}

function parseOverview(body: unknown): TopicOverview | null {
	if (!isRecord(body) || body.ok !== true) return null;
	if (!Array.isArray(body.sections) || !Array.isArray(body.quiet)) return null;
	const sections: BriefOverviewSection[] = [];
	for (const section of body.sections) {
		if (!isRecord(section) || typeof section.topicId !== 'string' || typeof section.name !== 'string') {
			continue;
		}
		sections.push({
			topicId: section.topicId,
			name: section.name,
			level: isLevel(section.level) ? section.level : 'watch',
			storyIds: stringList(section.storyIds),
			moreIds: stringList(section.moreIds),
		});
	}
	const quiet: TopicOverview['quiet'] = [];
	for (const topic of body.quiet) {
		if (!isRecord(topic) || typeof topic.id !== 'string' || typeof topic.name !== 'string') continue;
		quiet.push({
			id: topic.id,
			name: topic.name,
			level: isLevel(topic.level) ? topic.level : 'watch',
		});
	}
	return { notices: stringList(body.notices), sections, quiet };
}

function categoryNameFrom(body: unknown): { id: string; name: string } | null {
	if (!isRecord(body) || !Array.isArray(body.categories)) return null;
	const first = body.categories[0];
	if (!isRecord(first) || typeof first.id !== 'string') return null;
	const name = typeof first.categoryName === 'string' && first.categoryName.trim() ? first.categoryName : 'Brief';
	return { id: first.id, name };
}

/**
 * The overview, then the latest batch, its Brief category and stories (`limit=12`). Signed out the
 * overview says so and the rest is refused, so it is not asked for (NEWS-365). An overview that
 * cannot be read does not stop the stories.
 */
export async function loadBrief(): Promise<LoadedBrief> {
	let overview: TopicOverview | null = null;
	let status: BriefStatus | null = null;
	try {
		const response = await fetch(apiUrl('/api/brief/overview'), {
			credentials: 'include',
			// Who is signed in must reflect the server now, never a cached copy.
			cache: 'no-store',
		});
		if (response.ok) {
			const body: unknown = await response.json();
			overview = parseOverview(body);
			status = parseBriefStatus(body);
		}
	} catch {
		overview = null;
		status = null;
	}
	if (status !== null && !status.signedIn) {
		return { categoryName: 'Brief', stories: [], overview: null, status, signedOut: true };
	}
	let signedOut = false;
	const refused = () => {
		signedOut = true;
	};
	const latest = await getJson(apiUrl('/api/batches/latest'), refused);
	const batchId = isRecord(latest) && typeof latest.id === 'string' ? latest.id : '';
	const categories = batchId
		? await getJson(apiUrl(`/api/batches/${encodeURIComponent(batchId)}/categories`), refused)
		: null;
	const category = categoryNameFrom(categories);
	const storiesBody = category
		? await getJson(
				apiUrl(`/api/batches/${encodeURIComponent(batchId)}/categories/${encodeURIComponent(category.id)}/stories?limit=12`),
				refused,
			)
		: null;
	return {
		categoryName: category?.name ?? 'Brief',
		stories: parseStories(storiesBody),
		overview,
		status,
		signedOut,
	};
}

export async function postBriefSeen(articleIds: string[]): Promise<void> {
	if (articleIds.length === 0) return;
	const response = await fetch(apiUrl('/api/brief/seen'), {
		method: 'POST',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ articleIds }),
		// Following a story's link leaves the page, and the mark must outlive it.
		keepalive: true,
	});
	// Throws on a network error or a non-2xx answer so the caller can say the write failed.
	if (!response.ok) throw new Error(`seen write failed: ${response.status}`);
}

/** Clears one seen mark. Throws on a network error or a non-2xx answer (401 when signed out). */
export async function deleteBriefSeen(articleId: string): Promise<void> {
	const response = await fetch(apiUrl(`/api/brief/seen/${encodeURIComponent(articleId)}`), {
		method: 'DELETE',
		credentials: 'include',
	});
	if (!response.ok) throw new Error(`unseen write failed: ${response.status}`);
}

function seedTopics(body: unknown): SeedTopic[] {
	if (!isRecord(body) || !Array.isArray(body.topics)) return [];
	const topics: SeedTopic[] = [];
	for (const topic of body.topics) {
		if (!isRecord(topic) || topic.kind !== 'desired') continue;
		if (typeof topic.id !== 'string' || typeof topic.name !== 'string') continue;
		topics.push({
			id: topic.id,
			name: topic.name,
			level: topic.level === 'watch' ? 'watch' : 'core',
		});
	}
	return [
		...topics.filter((topic) => topic.level === 'core'),
		...topics.filter((topic) => topic.level === 'watch'),
	];
}

export async function fetchSeedTopics(): Promise<SeedTopicsResult> {
	try {
		const response = await fetch(apiUrl('/api/topics'), { credentials: 'include' });
		if (response.status === 401) return { ok: false, unauthenticated: true, error: SEED_LOGIN };
		const body: unknown = await response.json().catch(() => null);
		if (!response.ok || !isRecord(body) || body.ok !== true) {
			return { ok: false, unauthenticated: false, error: 'Topics could not be loaded.' };
		}
		return { ok: true, topics: seedTopics(body) };
	} catch {
		return { ok: false, unauthenticated: false, error: 'Topics could not be loaded.' };
	}
}

export async function postSeed(payload: SeedPayload): Promise<SeedPostResult> {
	try {
		const response = await fetch(apiUrl('/api/brief/seed'), {
			method: 'POST',
			credentials: 'include',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload),
		});
		if (response.status === 401) return { ok: false, unauthenticated: true, error: SEED_LOGIN };
		const body = (await response.json().catch(() => null)) as { ok?: unknown; error?: unknown } | null;
		if (!response.ok || !body || body.ok === false) {
			const error =
				(response.status === 400 || response.status === 409) &&
				typeof body?.error === 'string' &&
				body.error.trim()
					? body.error.trim()
					: SEED_ERROR;
			return { ok: false, unauthenticated: false, error };
		}
		return { ok: true };
	} catch {
		return { ok: false, unauthenticated: false, error: SEED_ERROR };
	}
}
