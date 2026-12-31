/**
 * A Breaking item on `/api/dashboard` (NEWS-322). The server decides who sees what
 * (hidden and private stories, removals); nothing is filtered here.
 */
import { isEntryLabel, type EntryLabel } from './entryLabels';

export type BreakingItem = {
	id: string;
	occurredAt: string;
	headline: string;
	label: EntryLabel;
	sourceName: string | null;
	via: string | null;
	url: string | null;
	storyId: string | null;
	entryId: string | null;
	private: boolean;
	/** The page `via` links to, for a service that asks for a credit; `via` is then its own words (NEWS-552). */
	viaUrl?: string;
	/** Set when no one but the admin gets this item (NEWS-552). */
	adminOnly?: true;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOrNull(value: unknown): boolean {
	return value === null || typeof value === 'string';
}

function isBreakingItem(value: unknown): value is BreakingItem {
	if (!isRecord(value)) return false;
	if (typeof value.id !== 'string' || typeof value.headline !== 'string') return false;
	if (typeof value.occurredAt !== 'string' || !Number.isFinite(Date.parse(value.occurredAt))) return false;
	if (!isEntryLabel(value.label) || typeof value.private !== 'boolean') return false;
	return (
		textOrNull(value.sourceName) &&
		textOrNull(value.via) &&
		(value.viaUrl === undefined || typeof value.viaUrl === 'string') &&
		textOrNull(value.url) &&
		textOrNull(value.storyId) &&
		textOrNull(value.entryId)
	);
}

export function isBreakingList(value: unknown): value is BreakingItem[] {
	return Array.isArray(value) && value.every(isBreakingItem);
}

/** The story page link for an item, at its entry when it names one. */
export function breakingHref(entry: BreakingItem): string | null {
	if (!entry.storyId) return null;
	const base = `/shell/story/${encodeURIComponent(entry.storyId)}`;
	return entry.entryId ? `${base}?entry=${encodeURIComponent(entry.entryId)}` : base;
}
