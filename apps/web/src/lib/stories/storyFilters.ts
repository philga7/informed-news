import type { DashboardCategory, DashboardStory, StoryStatus } from '$lib/dashboard/DevelopingList.svelte';
import { STORIES_HREF } from '$lib/shell/shellNav';

/**
 * The Stories page filters (NEWS-341): category pills, status pills and "Only with news",
 * and "Mine" for the reader's own private stories (NEWS-343).
 * They narrow the server's list (followed first, then most recently updated) in the browser and never
 * reorder it. There is no ended status and no text search.
 */
export type StoryFilters = {
	categoryId: string | null;
	status: StoryStatus | null;
	onlyWithNews: boolean;
	/** Only the reader's own private stories (NEWS-343). Missing means off. */
	mine?: boolean;
};

export const STATUS_FILTERS: readonly { status: StoryStatus; label: string }[] = [
	{ status: 'developing', label: 'Developing' },
	{ status: 'active', label: 'Active' },
	{ status: 'stalled', label: 'Stalled' },
	{ status: 'waiting', label: 'Waiting' },
];

export function filterStories(rows: readonly DashboardStory[], filters: StoryFilters): DashboardStory[] {
	return rows.filter(
		(row) =>
			(filters.categoryId === null || row.categories.some((category) => category.id === filters.categoryId)) &&
			(filters.status === null || row.status === filters.status) &&
			(!filters.onlyWithNews || row.newCount > 0) &&
			(filters.mine !== true || row.mine === true),
	);
}

export function withNewsCount(rows: readonly DashboardStory[]): number {
	return rows.filter((row) => row.newCount > 0).length;
}

/** `?category=<id>` from a link (the story page breadcrumb), when that category exists. */
export function categoryFromSearch(search: string, categories: readonly DashboardCategory[]): string | null {
	const id = new URLSearchParams(search).get('category');
	if (id === null) return null;
	return categories.some((category) => category.id === id) ? id : null;
}

/**
 * The Stories page, with a category chosen when one is given, and with closed stories
 * included when `closed` (a closed story's breadcrumb, NEWS-404).
 */
export function storiesHref(categoryId: string | null, closed = false): string {
	const parts: string[] = [];
	if (categoryId !== null) parts.push(`category=${encodeURIComponent(categoryId)}`);
	if (closed) parts.push('closed=1');
	return parts.length === 0 ? STORIES_HREF : `${STORIES_HREF}?${parts.join('&')}`;
}
