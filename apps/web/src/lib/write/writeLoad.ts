import { apiUrl } from '$lib/api/apiUrl';
/**
 * Who may write a private story (NEWS-343), and the categories to choose from. An account
 * signed in with its email writes; a sign-in with no account, or the password-only
 * sign-in (`passwordOnly` on /api/me), does not.
 */

export type WriterState =
	| { kind: 'loading' }
	| { kind: 'signed-out' }
	| { kind: 'no-writing' }
	| { kind: 'unavailable' }
	| { kind: 'ready'; categories: { id: string; name: string }[] };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The writing screen of a private story. */
export function writeHref(storyId: string): string {
	return `/shell/story/${encodeURIComponent(storyId)}/write`;
}

/** The story page of a story. */
export function storyHref(storyId: string): string {
	return `/shell/story/${encodeURIComponent(storyId)}`;
}

/** True when /api/me names an account that may write: signed in with its email. */
export function canWrite(me: unknown): boolean {
	return isRecord(me) && isRecord(me.user) && me.passwordOnly !== true;
}

export async function loadWriter(): Promise<WriterState> {
	try {
		const me = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
		if (me.status === 401) return { kind: 'signed-out' };
		if (!me.ok) return { kind: 'unavailable' };
		if (!canWrite(await me.json().catch(() => null))) return { kind: 'no-writing' };
		const stories = await fetch(apiUrl('/api/stories'), { credentials: 'include', cache: 'no-store' });
		if (stories.status === 401) return { kind: 'signed-out' };
		const body: unknown = await stories.json().catch(() => null);
		if (!stories.ok || !isRecord(body) || !Array.isArray(body.categories)) return { kind: 'unavailable' };
		const categories = body.categories
			.filter((c): c is { id: string; name: string } => isRecord(c) && typeof c.id === 'string' && typeof c.name === 'string')
			.map((c) => ({ id: c.id, name: c.name }));
		return { kind: 'ready', categories };
	} catch {
		return { kind: 'unavailable' };
	}
}
