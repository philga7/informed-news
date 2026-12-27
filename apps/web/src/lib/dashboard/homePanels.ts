/**
 * One Home for every account (NEWS-459). Home is a list of panel kinds; each account's settings
 * (`GET /api/me/settings`, NEWS-447) say which it sees. Morning is a panel like the others: the
 * server lists it only for the operator, so it shows only where the settings list it as on.
 */
import type { BreakingItem } from './breakingItem';
import type { DashboardStory } from './DevelopingList.svelte';

export type PanelKind = 'trackers' | 'morning' | 'moving' | 'stories' | 'topics' | 'cfp' | 'quiet';

/** A panel kind to true (shown) or false (hidden), as the settings answer lists it. */
export type PanelSettings = Partial<Record<PanelKind, boolean>>;

const KINDS: readonly PanelKind[] = ['trackers', 'morning', 'moving', 'stories', 'topics', 'cfp', 'quiet'];
/** Shown whatever the settings say (the server refuses to hide it). */
const ALWAYS_ON: readonly PanelKind[] = ['trackers'];
/** On unless the settings turn them off. */
const DEFAULT_ON: readonly PanelKind[] = ['moving', 'topics', 'cfp'];

/**
 * Whether a panel is on: the settings' value, else its default. Stories and Quiet are off until the
 * account turns them on (NEWS-518), as is Morning, which the server lists only for the operator.
 */
export function panelOn(settings: PanelSettings | null, kind: PanelKind): boolean {
	return ALWAYS_ON.includes(kind) || (settings?.[kind] ?? DEFAULT_ON.includes(kind));
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The panels of a `/api/me/settings` answer, or null when the body is not one. */
export function parsePanelSettings(body: unknown): PanelSettings | null {
	if (!isRecord(body) || body.ok !== true || !isRecord(body.panels)) return null;
	const out: PanelSettings = {};
	for (const kind of KINDS) {
		const value = body.panels[kind];
		if (typeof value === 'boolean') out[kind] = value;
	}
	return out;
}

/**
 * The panels Home draws. `settings` is null when there are none to read (the password-only
 * sign-in has no account, or the read failed): then Morning shows to the admin only, as the
 * server's default for the operator is on. With settings, Morning shows only when they list it as
 * on, so an account the server does not list it for never sees it, whatever the dashboard sent.
 */
export function shownPanels(
	settings: PanelSettings | null,
	context: { admin: boolean; morningSent: boolean },
): Set<PanelKind> {
	const shown = new Set<PanelKind>(KINDS.filter((kind) => kind !== 'morning' && panelOn(settings, kind)));
	const morningOn = settings === null ? context.admin : panelOn(settings, 'morning');
	if (morningOn && context.morningSent) shown.add('morning');
	return shown;
}

/** What's moving shows the reader's followed stories (Yours) or every story (All). */
export type FeedScope = 'yours' | 'all';

/** This browser remembers the reader's choice. */
export const SCOPE_KEY = 'informed-news:moving-scope';

export function readScope(storage: Pick<Storage, 'getItem'>): FeedScope | null {
	try {
		const value = storage.getItem(SCOPE_KEY);
		return value === 'yours' || value === 'all' ? value : null;
	} catch {
		return null;
	}
}

/** A stored choice wins; otherwise Yours for an account that follows something, else All. */
export function defaultScope(stored: FeedScope | null, followsAny: boolean): FeedScope {
	return stored ?? (followsAny ? 'yours' : 'all');
}

/**
 * The followed stories Home knows of: Developing and Quiet hold every story the reader has not
 * hidden, so a story the reader follows but also hid (or one the server leaves out of both) is not
 * counted, and its Breaking items stay out of Yours.
 */
export function followedIds(developing: readonly DashboardStory[], quiet: readonly DashboardStory[]): Set<string> {
	const ids = new Set<string>();
	for (const story of [...developing, ...quiet]) if (story.followState === 'follow') ids.add(story.id);
	return ids;
}

/** Yours: the followed stories, and the Breaking items about a followed story. */
export function yoursOnly(
	breaking: readonly BreakingItem[],
	developing: readonly DashboardStory[],
	followed: ReadonlySet<string>,
): { breaking: BreakingItem[]; developing: DashboardStory[] } {
	return {
		breaking: breaking.filter((item) => item.storyId !== null && followed.has(item.storyId)),
		developing: developing.filter((story) => followed.has(story.id)),
	};
}
