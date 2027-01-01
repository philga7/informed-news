/**
 * Suggest a story (NEWS-522): a reader's own suggestions, and the admin's queue. Every call answers
 * a plain result and never throws.
 */
import { apiUrl } from '$lib/api/apiUrl';
import { errorText } from '$lib/write/writeForm';

export type SuggestionState = 'waiting' | 'added' | 'declined';

export interface Suggestion {
	id: string;
	subject: string;
	reason: string | null;
	link: string | null;
	state: SuggestionState;
	sentAt: string;
	answeredAt: string | null;
	/** The admin's words on a declined one. */
	note: string | null;
	/** The story it became, while it can be opened. */
	storyId: string | null;
}

export interface QueuedSuggestion extends Suggestion {
	from: string;
	/** The unpublished story the admin made from it. */
	draftId: string | null;
}

export type Counts = Record<SuggestionState, number>;

export type Read<T> = { kind: 'ready'; value: T } | { kind: 'signed-out' } | { kind: 'no-writing' } | { kind: 'unavailable' };
export type Sent = { kind: 'done' } | { kind: 'signed-out' } | { kind: 'refused'; message: string };

const STATES: readonly unknown[] = ['waiting', 'added', 'declined'];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const textOr = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function parse(value: unknown): QueuedSuggestion[] {
	if (!isRecord(value) || !STATES.includes(value.state)) return [];
	const { id, subject, sentAt } = value;
	if (typeof id !== 'string' || typeof subject !== 'string' || typeof sentAt !== 'string') return [];
	return [
		{
			id,
			subject,
			sentAt,
			state: value.state as SuggestionState,
			reason: textOr(value.reason),
			link: textOr(value.link),
			answeredAt: textOr(value.answeredAt),
			note: textOr(value.note),
			storyId: textOr(value.storyId),
			from: textOr(value.from) ?? '',
			draftId: textOr(value.draftId),
		},
	];
}

async function read<T>(path: '/suggestions' | '/admin/suggestions', take: (body: Record<string, unknown>, rows: QueuedSuggestion[]) => T): Promise<Read<T>> {
	try {
		const response = await fetch(apiUrl(`/api${path}`), { credentials: 'include', cache: 'no-store' });
		if (response.status === 401) return { kind: 'signed-out' };
		if (response.status === 403) return { kind: 'no-writing' };
		const body: unknown = response.ok ? await response.json() : null;
		if (!isRecord(body) || !Array.isArray(body.suggestions)) return { kind: 'unavailable' };
		return { kind: 'ready', value: take(body, body.suggestions.flatMap(parse)) };
	} catch {
		return { kind: 'unavailable' };
	}
}

export const readOwn = (): Promise<Read<{ limit: number; suggestions: Suggestion[] }>> =>
	read('/suggestions', (body, suggestions) => ({ limit: typeof body.limit === 'number' ? body.limit : 3, suggestions }));

export const readQueue = (): Promise<Read<{ counts: Counts; suggestions: QueuedSuggestion[] }>> =>
	read('/admin/suggestions', (body, suggestions) => {
		const given = isRecord(body.counts) ? body.counts : {};
		const count = (state: SuggestionState): number => (typeof given[state] === 'number' ? given[state] : 0);
		return { counts: { waiting: count('waiting'), added: count('added'), declined: count('declined') }, suggestions };
	});

async function post(path: string, payload: unknown): Promise<Sent> {
	try {
		const response = await fetch(apiUrl(`/api${path}`), {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(payload),
		});
		if (response.status === 401) return { kind: 'signed-out' };
		return response.ok ? { kind: 'done' } : { kind: 'refused', message: await errorText(response) };
	} catch {
		return { kind: 'refused', message: 'Sending failed. Try again.' };
	}
}

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

export const sendSuggestion = (form: { subject: string; reason: string; link: string }): Promise<Sent> =>
	post('/suggestions', { subject: form.subject.trim(), reason: orNull(form.reason), link: orNull(form.link) });

export const takeBack = (id: string): Promise<Sent> => post(`/suggestions/${encodeURIComponent(id)}/take-back`, {});

export const decline = (id: string, note: string): Promise<Sent> =>
	post(`/admin/suggestions/${encodeURIComponent(id)}/decline`, { note: orNull(note) });

/** "Dec 31", with the year when it is not this one. */
export function dayText(at: string, now: Date = new Date()): string {
	const day = new Date(at);
	const year = day.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const };
	return day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year });
}
