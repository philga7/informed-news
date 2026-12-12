/**
 * The "What's moving" feed on Home (NEWS-383): Breaking items plus one row per developing
 * story with news, newest first. It uses `/api/dashboard` as it is; the server has already
 * applied the hidden, private and removed rules.
 */
import type { BreakingItem } from './breakingItem';
import type { DashboardStory } from './DevelopingList.svelte';

/** Rows shown before "Show all", at 1280 and on a phone. */
export const FEED_LIMIT = 8;

export type FeedRow =
	| { kind: 'breaking'; key: string; at: number; item: BreakingItem }
	| { kind: 'story'; key: string; at: number; story: DashboardStory };

function timeOf(iso: string | null): number {
	if (iso === null) return Number.NEGATIVE_INFINITY;
	const ms = Date.parse(iso);
	return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

/**
 * Merge and sort. Anything dated after `nowMs` stays out until its time (DECISIONS
 * 2026-12-08). On a tie the Breaking item comes first; otherwise the served order holds.
 * A story with news but no entry time goes last.
 */
export function movingRows(breaking: readonly BreakingItem[], developing: readonly DashboardStory[], nowMs: number): FeedRow[] {
	const rows: FeedRow[] = [];
	for (const item of breaking) {
		const at = timeOf(item.occurredAt);
		if (at > nowMs) continue;
		rows.push({ kind: 'breaking', key: `b:${item.id}`, at, item });
	}
	for (const story of developing) {
		if (story.newCount <= 0) continue;
		const at = timeOf(story.latestEntryAt);
		if (at > nowMs) continue;
		rows.push({ kind: 'story', key: `s:${story.id}`, at, story });
	}
	const rank = (row: FeedRow): number => (row.kind === 'breaking' ? 0 : 1);
	return rows
		.map((row, index) => ({ row, index }))
		.sort((a, b) => b.row.at - a.row.at || rank(a.row) - rank(b.row) || a.index - b.index)
		.map(({ row }) => row);
}
