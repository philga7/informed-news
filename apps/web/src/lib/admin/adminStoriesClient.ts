/**
 * The admin Stories page's calls (NEWS-464): `GET /api/admin/stories` and the story routes
 * NEWS-452 built (close, reassign, check now, skip, remove, visibility), plus NEWS-486's
 * feature and unfeature (the NEWS-488 row action). Every call answers a plain result and never
 * throws. There is no hard delete and no restore: both stay in SQL.
 */
import { apiUrl } from '$lib/api/apiUrl';

export const UNAVAILABLE = 'data unavailable';

export type StoryStatus = 'developing' | 'active' | 'stalled' | 'waiting' | 'closed';

export interface AdminStory {
	id: string;
	title: string;
	role: 'hub' | 'branch';
	hubId: string | null;
	status: StoryStatus;
	visibility: 'shared' | 'private';
	/** Made here and not published yet (NEWS-522). */
	draft: boolean;
	owner: { id: string; displayName: string } | null;
	/** The story the landing page features (NEWS-486); at most one is. */
	featured: boolean;
	agent: { id: string; name: string } | null;
	/** A reader wrote it in the site: it stays theirs, so the page only shows it. */
	readerWritten: boolean;
	branches: number;
	entries: number;
	followers: number;
	nextCheckAt: string | null;
	removed: { at: string; reason: string } | null;
}

export interface StoryCounts {
	public: number;
	draft: number;
	private: number;
	closed: number;
	removed: number;
}

export type StoryFilter = keyof StoryCounts;

export type StoriesRead =
	| { kind: 'ready'; stories: AdminStory[]; counts: StoryCounts }
	| { kind: 'unavailable' }
	| { kind: 'signed-out' };

/** What a reassign moved, or would move on a dry run. */
export interface ReassignInfo {
	dryRun: boolean;
	from: string;
	to: string;
	/** Stories moved: the story itself, then each branch that goes with it. */
	moved: number;
	/** Branches left where they are. */
	skipped: number;
}

export type StoryChange =
	| { kind: 'done'; story: AdminStory | null; reassign?: ReassignInfo }
	| { kind: 'refused'; message: string }
	| { kind: 'signed-out' };

export type SimpleAction = 'feature' | 'unfeature' | 'check-now' | 'skip' | 'close';

const STATUSES: readonly string[] = ['developing', 'active', 'stalled', 'waiting', 'closed'];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

function named(value: unknown, key: 'name' | 'displayName'): { id: string; name: string } | null {
	if (!isRecord(value) || typeof value.id !== 'string') return null;
	const name = value[key];
	return { id: value.id, name: typeof name === 'string' ? name : value.id };
}

export function parseStory(value: unknown): AdminStory | null {
	if (!isRecord(value)) return null;
	const { id, title, role, status, visibility } = value;
	if (typeof id !== 'string' || typeof title !== 'string') return null;
	if (visibility !== 'shared' && visibility !== 'private') return null;
	if (typeof status !== 'string' || !STATUSES.includes(status)) return null;
	const owner = named(value.owner, 'displayName');
	const removed = isRecord(value.removed) && typeof value.removed.at === 'string' ? value.removed : null;
	return {
		id,
		title,
		role: role === 'branch' ? 'branch' : 'hub',
		hubId: typeof value.hubId === 'string' ? value.hubId : null,
		status: status as StoryStatus,
		visibility,
		draft: value.draft === true,
		owner: owner === null ? null : { id: owner.id, displayName: owner.name },
		featured: value.featured === true,
		agent: named(value.agent, 'name'),
		readerWritten: value.readerWritten === true,
		branches: count(value.branches),
		entries: count(value.entries),
		followers: count(value.followers),
		nextCheckAt: typeof value.nextCheckAt === 'string' ? value.nextCheckAt : null,
		removed:
			removed === null
				? null
				: { at: removed.at as string, reason: typeof removed.reason === 'string' ? removed.reason : '' },
	};
}

function parseCounts(value: unknown): StoryCounts {
	const record = isRecord(value) ? value : {};
	return {
		public: count(record.public),
		draft: count(record.draft),
		private: count(record.private),
		closed: count(record.closed),
		removed: count(record.removed),
	};
}

export async function readStories(): Promise<StoriesRead> {
	try {
		const response = await fetch(apiUrl('/api/admin/stories'), { credentials: 'include', cache: 'no-store' });
		if (response.status === 401) return { kind: 'signed-out' };
		const body: unknown = response.ok ? await response.json().catch(() => null) : null;
		if (!isRecord(body) || body.ok !== true || !Array.isArray(body.stories)) return { kind: 'unavailable' };
		return {
			kind: 'ready',
			stories: body.stories.map(parseStory).filter((story): story is AdminStory => story !== null),
			counts: parseCounts(body.counts),
		};
	} catch {
		return { kind: 'unavailable' };
	}
}

type Sent = { kind: 'signed-out' } | { kind: 'refused'; message: string } | { kind: 'ok'; body: Record<string, unknown> };

async function post(id: string, action: string, payload: Record<string, unknown> = {}): Promise<Sent> {
	try {
		const response = await fetch(apiUrl(`/api/admin/stories/${encodeURIComponent(id)}/${action}`), {
			method: 'POST',
			credentials: 'include',
			cache: 'no-store',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(payload),
		});
		if (response.status === 401) return { kind: 'signed-out' };
		const body: unknown = await response.json().catch(() => null);
		if (response.ok && isRecord(body) && body.ok === true) return { kind: 'ok', body };
		// The server's own words (a private story cannot be featured, the password-only sign-in).
		const error = isRecord(body) && typeof body.error === 'string' && body.error.trim() !== '' ? body.error : UNAVAILABLE;
		return { kind: 'refused', message: error };
	} catch {
		return { kind: 'refused', message: UNAVAILABLE };
	}
}

function changed(sent: Sent): StoryChange {
	if (sent.kind !== 'ok') return sent;
	return { kind: 'done', story: parseStory(sent.body.story) };
}

/** Feature, unfeature, check now, skip, or close (with an optional summary for the NOW line). */
export async function storyAction(id: string, action: SimpleAction, payload: { summary?: string } = {}): Promise<StoryChange> {
	return changed(await post(id, action, payload));
}

/** A soft remove by the admin's account; the reason is shown to readers in the story's place. */
export async function removeStory(id: string, reason: string): Promise<StoryChange> {
	return changed(await post(id, 'remove', { reason }));
}

/** Shared (`null`) or private to one account. */
export async function setVisibility(id: string, ownerUserId: string | null): Promise<StoryChange> {
	const payload = ownerUserId === null ? { visibility: 'shared' } : { visibility: 'private', ownerUserId };
	return changed(await post(id, 'visibility', payload));
}

/** Hand the story (and the branches that go with it) to another agent; a dry run changes nothing. */
export async function reassignStory(id: string, to: string, dryRun: boolean): Promise<StoryChange> {
	const sent = await post(id, 'reassign', { to, dryRun });
	if (sent.kind !== 'ok') return sent;
	const { body } = sent;
	if (body.result === 'already-owned') {
		const owner = named(body.owner, 'name');
		return { kind: 'refused', message: `It already belongs to ${owner?.name ?? to}.` };
	}
	const from = named(body.from, 'name');
	const target = named(body.to, 'name');
	return {
		kind: 'done',
		story: parseStory(body.story),
		reassign: {
			dryRun: body.dryRun === true,
			from: from?.name ?? '',
			to: target?.name ?? to,
			moved: Array.isArray(body.moved) ? body.moved.length : 0,
			skipped: Array.isArray(body.skipped) ? body.skipped.length : 0,
		},
	};
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "From story-desk to claude-runner: moves 2 stories (this one and 1 branch), skips 1 branch." */
export function reassignPreviewText(info: ReassignInfo): string {
	const branches = Math.max(0, info.moved - 1);
	const moves =
		branches === 0
			? `moves ${plural(info.moved, 'story', 'stories')}`
			: `moves ${plural(info.moved, 'story', 'stories')} (this one and ${plural(branches, 'branch', 'branches')})`;
	const skips = info.skipped === 0 ? '' : `, skips ${plural(info.skipped, 'branch', 'branches')}`;
	return `From ${info.from} to ${info.to}: ${moves}${skips}.`;
}

/** The filter tabs, as the server counts them: a closed story is also Public or Private. */
export function filterStories(stories: readonly AdminStory[], filter: StoryFilter): AdminStory[] {
	return stories.filter((story) => {
		if (filter === 'removed') return story.removed !== null;
		if (story.removed !== null) return false;
		if (filter === 'draft' || story.draft) return filter === 'draft' && story.draft;
		if (filter === 'closed') return story.status === 'closed';
		return filter === 'public' ? story.visibility === 'shared' : story.visibility === 'private';
	});
}

export function whoSees(story: AdminStory): string {
	return story.visibility === 'shared' ? 'Everyone' : `Only ${story.owner?.displayName ?? 'its owner'}`;
}

/** A reader's own story stays theirs, and a removed story has no restore: both are view-only. */
export function isViewOnly(story: AdminStory): boolean {
	return story.readerWritten || story.removed !== null;
}

/**
 * NEWS-488: the row's landing action. Feature on landing only on a shared story: the public
 * route never serves a private or removed one. A story featured and then made private keeps its
 * mark (NEWS-493 will clear it on the server), so it still offers Unfeature to clear it.
 */
export function featureAction(story: AdminStory): { label: string; action: 'feature' | 'unfeature' } | null {
	if (story.removed !== null) return null;
	if (story.featured) return { label: 'Featured \u00B7 Unfeature', action: 'unfeature' };
	return story.visibility === 'shared' ? { label: 'Feature on landing', action: 'feature' } : null;
}
