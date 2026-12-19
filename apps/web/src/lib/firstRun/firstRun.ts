import { apiUrl } from '$lib/api/apiUrl';
import type { DashboardStory, HiddenStory, StoryStatus } from '$lib/dashboard/DevelopingList.svelte';
import type { TopicState } from '$lib/topics/myTopics';

/**
 * The first sign-in picker and Home with nothing followed (NEWS-458). Everything here is worked
 * out from reads the shell already makes: `/api/me`, `/api/dashboard` and `/api/topic-states`.
 */

export const PICKER_HREF = '/shell/welcome';
export const STORIES_LIST_HREF = '/shell/stories';

/** "Skip for now" lasts for this browser session: the picker shows again on a later sign-in. */
export const SKIP_KEY = 'informed-news:first-run-skipped';

export function readSkipped(storage: Pick<Storage, 'getItem'> | null): boolean {
	try {
		return storage?.getItem(SKIP_KEY) === 'true';
	} catch {
		return false;
	}
}

export function writeSkipped(storage: Pick<Storage, 'setItem'> | null): void {
	try {
		storage?.setItem(SKIP_KEY, 'true');
	} catch {
		// Storage can be off; Skip still goes to Home.
	}
}

/** The shared stories the picker and the Home box offer: hubs only, newest update first. */
export function pickableStories(
	developing: readonly DashboardStory[],
	quiet: readonly DashboardStory[],
): DashboardStory[] {
	const seen = new Set<string>();
	const rows: DashboardStory[] = [];
	for (const story of [...developing, ...quiet]) {
		if (story.private || story.role !== 'hub' || story.status === 'closed' || seen.has(story.id)) continue;
		seen.add(story.id);
		rows.push(story);
	}
	return rows.sort((a, b) => updatedAt(b) - updatedAt(a));
}

function updatedAt(story: DashboardStory): number {
	const at = story.latestEntryAt === null ? NaN : Date.parse(story.latestEntryAt);
	return Number.isNaN(at) ? 0 : at;
}

/** How many branches a hub has among the stories the reader can see. */
export function branchCount(hubId: string, stories: readonly DashboardStory[]): number {
	return stories.filter((story) => story.role === 'branch' && story.hubId === hubId && !story.private).length;
}

export type CategoryFilter = { id: string; name: string; count: number };

/** The category pills: each category of the offered stories, in the order first met, with its count. */
export function categoryFilters(stories: readonly DashboardStory[]): CategoryFilter[] {
	const out = new Map<string, CategoryFilter>();
	for (const story of stories) {
		for (const category of story.categories) {
			const found = out.get(category.id);
			if (found) found.count += 1;
			else out.set(category.id, { id: category.id, name: category.name, count: 1 });
		}
	}
	return [...out.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function inCategory(stories: readonly DashboardStory[], categoryId: string | null): DashboardStory[] {
	return categoryId === null
		? [...stories]
		: stories.filter((story) => story.categories.some((category) => category.id === categoryId));
}

export type PickerInput = {
	hasAccount: boolean;
	/** `/api/me` said admin (the operator): never sees the picker. */
	admin: boolean;
	developing: readonly DashboardStory[];
	quiet: readonly DashboardStory[];
	hidden: readonly HiddenStory[];
	cfpReadUpTo: string | null;
	/** The reader's topic follow and hide states; null when they could not be read. */
	topicStates: ReadonlyMap<string, TopicState> | null;
	skipped: boolean;
};

/**
 * True for a first sign-in: an account (not the operator) that follows no story and no topic and
 * has no read place. A hidden story or topic counts as having acted. Unknown topic states, or
 * nothing to offer, never show the picker.
 */
export function showsPicker(input: PickerInput): boolean {
	if (!input.hasAccount || input.admin || input.skipped) return false;
	if (input.topicStates === null || input.topicStates.size > 0) return false;
	if (input.hidden.length > 0 || input.cfpReadUpTo !== null) return false;
	const rows = [...input.developing, ...input.quiet];
	if (rows.some((story) => story.followState === 'follow' || story.readUpTo !== null)) return false;
	return pickableStories(input.developing, input.quiet).length > 0;
}

/** Follow one story with the existing route. True when the server took it. */
export async function followStory(storyId: string): Promise<boolean> {
	try {
		const response = await fetch(apiUrl(`/api/stories/${encodeURIComponent(storyId)}/follow-state`), {
			method: 'PUT',
			credentials: 'include',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ state: 'follow' }),
		});
		return response.ok;
	} catch {
		return false;
	}
}

export const STATUS_WORD: Record<StoryStatus, string> = {
	developing: 'DEVELOPING',
	active: 'ACTIVE',
	stalled: 'STALLED',
	waiting: 'WAITING',
	closed: 'CLOSED',
};

/** "Follow 2 and go to Home": the drawing counts stories; a topics-only pick counts topics. */
export function followButtonCount(stories: number, topics: number): number {
	return stories > 0 ? stories : topics;
}

export function pluralCount(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}
