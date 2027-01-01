/**
 * The admin creates and edits stories (NEWS-522): the calls behind the New story page, the Edit page
 * and the draft bar, and what their form holds. Every call answers a plain result and never throws.
 */
import { apiUrl } from '$lib/api/apiUrl';
import type { TimelineStatus } from '$lib/dashboard/StoryTimeline.svelte';
import { errorText } from '$lib/write/writeForm';

/** What the admin set that the checks then leave alone. */
export type KeptField = 'title' | 'categories' | 'cadence';

export interface EditableStory {
	id: string;
	title: string;
	status: TimelineStatus;
	nowSummary: string | null;
	categoryIds: string[];
	cadence: string | null;
	watchInstructions: string | null;
	kept: KeptField[];
	draft: boolean;
	hub: { id: string; title: string } | null;
	agentName: string | null;
	nextCheckAt: string | null;
	/** Who wrote each entry, by entry id. */
	writers: Record<string, string>;
}

/** The schedules the form offers, as the checker reads them (feeders/runner/cadence.mjs). */
export const SCHEDULES = ['Weekly, Mondays 9 AM', 'Daily, 9 AM', 'Twice daily, 9 AM and 9 PM'] as const;
export const CUSTOM = 'custom';
/** The value for "No checks". */
export const NO_CHECKS = '';

export interface AdminStoryForm {
	title: string;
	status: TimelineStatus;
	nowSummary: string;
	categoryIds: string[];
	/** One of SCHEDULES, CUSTOM or NO_CHECKS. */
	schedule: string;
	/** The schedule in words, when it is CUSTOM. */
	custom: string;
	watchInstructions: string;
	/** The larger story a new one is part of; empty when it stands alone. */
	hubId: string;
}

export const emptyForm = (): AdminStoryForm => ({
	title: '',
	status: 'developing',
	nowSummary: '',
	categoryIds: [],
	schedule: SCHEDULES[0],
	custom: '',
	watchInstructions: '',
	hubId: '',
});

export function formFrom(story: EditableStory): AdminStoryForm {
	const listed = story.cadence === null ? NO_CHECKS : SCHEDULES.find((schedule) => schedule === story.cadence);
	return {
		title: story.title,
		status: story.status,
		nowSummary: story.nowSummary ?? '',
		categoryIds: [...story.categoryIds],
		schedule: listed ?? CUSTOM,
		custom: listed === undefined ? (story.cadence ?? '') : '',
		watchInstructions: story.watchInstructions ?? '',
		hubId: '',
	};
}

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** The schedule as sent: null is no checks. */
export function cadenceOf(form: AdminStoryForm): string | null {
	return orNull(form.schedule === CUSTOM ? form.custom : form.schedule);
}

const sorted = (ids: readonly string[]): string => [...ids].sort().join('\n');

/**
 * Only what differs from the form as it was filled. A check may have run since: a field left alone is
 * not sent, so it is neither put back nor marked as kept.
 */
export function changesOf(form: AdminStoryForm, start: AdminStoryForm): Record<string, unknown> {
	const changes: Record<string, unknown> = {};
	if (form.title.trim() !== start.title.trim()) changes.title = form.title.trim();
	if (form.status !== start.status) changes.status = form.status;
	if (orNull(form.nowSummary) !== orNull(start.nowSummary)) changes.nowSummary = orNull(form.nowSummary);
	if (sorted(form.categoryIds) !== sorted(start.categoryIds)) changes.categoryIds = form.categoryIds;
	if (cadenceOf(form) !== cadenceOf(start)) changes.cadence = cadenceOf(form);
	if (orNull(form.watchInstructions) !== orNull(start.watchInstructions)) {
		changes.watchInstructions = orNull(form.watchInstructions);
	}
	return changes;
}

/** Anything typed or chosen. Custom with no words yet counts, though it sends nothing. */
export function isDirty(form: AdminStoryForm, start: AdminStoryForm): boolean {
	return Object.keys(changesOf(form, start)).length > 0 || form.hubId !== start.hubId;
}

/** What stops the form from sending, or null. */
export function formProblem(form: AdminStoryForm): string | null {
	if (form.title.trim() === '') return 'Enter a title.';
	if (form.schedule === CUSTOM && form.custom.trim() === '') return 'Say when to check, or choose No checks.';
	return null;
}

const KEPT: readonly string[] = ['title', 'categories', 'cadence'];
const STATUSES: readonly string[] = ['developing', 'active', 'stalled', 'waiting', 'closed'];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const textOr = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export function parseEditable(value: unknown): EditableStory | null {
	if (!isRecord(value)) return null;
	const { id, title, status, categoryIds, hub } = value;
	if (typeof id !== 'string' || typeof title !== 'string' || !Array.isArray(categoryIds)) return null;
	if (typeof status !== 'string' || !STATUSES.includes(status)) return null;
	const writers = isRecord(value.writers) ? value.writers : {};
	return {
		id,
		title,
		status: status as TimelineStatus,
		nowSummary: textOr(value.nowSummary),
		categoryIds: categoryIds.filter((item): item is string => typeof item === 'string'),
		cadence: textOr(value.cadence),
		watchInstructions: textOr(value.watchInstructions),
		kept: (Array.isArray(value.kept) ? value.kept : []).filter((item): item is KeptField => KEPT.includes(item)),
		draft: value.draft === true,
		hub: isRecord(hub) && typeof hub.id === 'string' && typeof hub.title === 'string' ? { id: hub.id, title: hub.title } : null,
		agentName: textOr(value.agentName),
		nextCheckAt: textOr(value.nextCheckAt),
		writers: Object.fromEntries(Object.entries(writers).filter((row): row is [string, string] => typeof row[1] === 'string')),
	};
}

export type Answer<T> = { kind: 'done'; value: T } | { kind: 'refused'; message: string } | { kind: 'signed-out' };

/** The address of a story's admin routes; EntryDesk posts entries under it. */
export const adminStoryApi = (id: string): string => apiUrl(`/api/admin/stories/${encodeURIComponent(id)}`);

async function call<T>(method: string, address: string, read: (body: unknown) => T | null, payload?: unknown): Promise<Answer<T>> {
	try {
		const response = await fetch(address, {
			method,
			credentials: 'include',
			cache: 'no-store',
			...(payload === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }),
		});
		if (response.status === 401) return { kind: 'signed-out' };
		if (!response.ok) return { kind: 'refused', message: await errorText(response) };
		const value = read(await response.json().catch(() => null));
		return value === null ? { kind: 'refused', message: 'data unavailable' } : { kind: 'done', value };
	} catch {
		return { kind: 'refused', message: method === 'GET' ? 'data unavailable' : 'Saving failed. Try again.' };
	}
}

const storyIn = (body: unknown): EditableStory | null => (isRecord(body) ? parseEditable(body.story) : null);

export const readEditable = (id: string): Promise<Answer<EditableStory>> => call('GET', adminStoryApi(id), storyIn);

export const saveStory = (id: string, changes: Record<string, unknown>): Promise<Answer<EditableStory>> =>
	call('PATCH', adminStoryApi(id), storyIn, changes);

/** Everyone sees the story, and its checks start. */
export const publishDraft = (id: string): Promise<Answer<EditableStory>> => call('POST', `${adminStoryApi(id)}/publish`, storyIn, {});

/** A soft remove: a draft discarded, or a shared story taken down with the reason readers see. */
export const removeStory = (id: string, reason: string): Promise<Answer<true>> =>
	call('POST', `${adminStoryApi(id)}/remove`, (): true => true, { reason });

export const discardDraft = (id: string): Promise<Answer<true>> => removeStory(id, 'Draft discarded');

/** A new draft, made from a reader's suggestion when one is named; answers its id. */
export function createDraft(form: AdminStoryForm, suggestionId: string | null = null): Promise<Answer<string>> {
	return call('POST', apiUrl('/api/admin/stories'), (body) => (isRecord(body) ? textOr(body.id) : null), {
		title: form.title.trim(),
		status: form.status,
		nowSummary: orNull(form.nowSummary),
		categoryIds: form.categoryIds,
		cadence: cadenceOf(form),
		watchInstructions: orNull(form.watchInstructions),
		hubId: orNull(form.hubId),
		...(suggestionId === null ? {} : { suggestionId }),
	});
}
