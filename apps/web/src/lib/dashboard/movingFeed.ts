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
 * 2026-12-08). On a tie the Breaking item comes first; a story tie falls back to title, then id (NEWS-405).
 * A story with news but no entry time goes last.
 */
export function movingRows(breaking: readonly BreakingItem[], developing: readonly DashboardStory[], nowMs: number): FeedRow[] {
	const rows: FeedRow[] = [];
	for (const item of breaking) {
		const at = timeOf(item.occurredAt);
		if (at > nowMs) continue;
		rows.push({ kind: 'breaking', key: `b:${item.id}`, at, item });
	}
	// Developing arrives followed first (NEWS-405); the feed is by time, so a tie falls back to title, then id.
	const byTitle = [...developing].sort((a, b) =>
		a.title === b.title ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.title < b.title ? -1 : 1,
	);
	for (const story of byTitle) {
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

/**
 * Live push (NEWS-384): what the feed holds back. A pushed read never inserts a row above what
 * the reader is looking at:
 * - `known` is each shown row's time when it was shown; a shown row keeps that place.
 * - `held` is the rows that are new, or that moved up, since then: "↑ N new · show".
 * - `kept` is a row a push took away while it was under the pointer or focus; it stays until
 *   the reader taps the pill or the page reads without a push.
 * Counts and text on a shown row still update in place.
 */
export type FeedHold = {
	known: ReadonlyMap<string, number>;
	held: ReadonlySet<string>;
	kept: ReadonlyMap<string, FeedRow>;
};

export const NO_HOLD: FeedHold = { known: new Map(), held: new Set(), kept: new Map() };

/** Everything shown, nothing held: a first list, a read that was not a push, or a tap. */
export function releaseHold(rows: readonly FeedRow[]): FeedHold {
	return { known: new Map(rows.map((row) => [row.key, row.at])), held: new Set(), kept: new Map() };
}

export function nextHold(
	previous: FeedHold,
	rows: readonly FeedRow[],
	pushed: boolean,
	shownBefore: readonly FeedRow[],
	underReader: (key: string) => boolean,
): FeedHold {
	if (!pushed || previous.known.size === 0) return releaseHold(rows);
	const present = new Set(rows.map((row) => row.key));
	// A row the reader already sees (one that came due on a minute tick, say) is not new.
	// Only rows still on the list are remembered.
	const known = new Map([...previous.known].filter(([key]) => present.has(key)));
	for (const row of shownBefore) if (!known.has(row.key) && !previous.kept.has(row.key)) known.set(row.key, row.at);
	const held = new Set([...previous.held].filter((key) => present.has(key)));
	for (const row of rows) {
		const at = known.get(row.key);
		if (at === undefined || row.at > at) held.add(row.key);
	}
	const kept = new Map<string, FeedRow>();
	for (const row of [...previous.kept.values(), ...shownBefore]) {
		if (!present.has(row.key) && underReader(row.key)) kept.set(row.key, row);
	}
	return { known, held, kept };
}

/** The rows drawn: shown rows in their kept places, plus any kept row, newest first. */
export function displayRows(rows: readonly FeedRow[], hold: FeedHold): FeedRow[] {
	const placed = rows
		.filter((row) => !hold.held.has(row.key) || hold.known.has(row.key))
		.map((row) => ({ row, at: hold.held.has(row.key) ? (hold.known.get(row.key) ?? row.at) : row.at }));
	for (const row of hold.kept.values()) placed.push({ row, at: row.at });
	const rank = (row: FeedRow): number => (row.kind === 'breaking' ? 0 : 1);
	return placed
		.map((entry, index) => ({ ...entry, index }))
		.sort((a, b) => b.at - a.at || rank(a.row) - rank(b.row) || a.index - b.index)
		.map(({ row }) => row);
}
