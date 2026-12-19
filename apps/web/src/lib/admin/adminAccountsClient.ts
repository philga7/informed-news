/**
 * The admin Accounts page's calls (NEWS-463): `GET/POST /api/admin/users` and
 * `POST /api/admin/users/:id/disable|enable|password` (NEWS-451). Every call answers a plain
 * result and never throws. A generated password is in an answer once; nothing here stores it.
 */
import { apiUrl } from '$lib/api/apiUrl';

export const UNAVAILABLE = 'data unavailable';

export interface AdminUser {
	id: string;
	email: string;
	displayName: string;
	createdAt: string;
	disabledAt: string | null;
	/** The operator's own account: it has no row actions. */
	admin: boolean;
	followedStories: number;
	/** False while the account follows nothing and has no read place. */
	started: boolean;
}

export type UsersRead = { kind: 'ready'; users: AdminUser[] } | { kind: 'unavailable' } | { kind: 'signed-out' };
export type UserChange =
	| { kind: 'done'; user: AdminUser | null; password: string | null }
	| { kind: 'refused'; message: string }
	/** The session has ended (a 401): the page shows the shell's signed-out treatment. */
	| { kind: 'signed-out' };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function bodyOf(response: Response): Promise<unknown> {
	return response.json().catch(() => null);
}

export function parseUser(value: unknown): AdminUser | null {
	if (!isRecord(value)) return null;
	const { id, email, displayName, createdAt, disabledAt } = value;
	if (typeof id !== 'string' || typeof email !== 'string' || typeof createdAt !== 'string') return null;
	const follows = isRecord(value.follows) ? value.follows : {};
	return {
		id,
		email,
		displayName: typeof displayName === 'string' ? displayName : '',
		createdAt,
		disabledAt: typeof disabledAt === 'string' ? disabledAt : null,
		admin: value.admin === true,
		followedStories: typeof follows.stories === 'number' ? follows.stories : 0,
		started: value.started === true,
	};
}

export async function readUsers(): Promise<UsersRead> {
	try {
		const response = await fetch(apiUrl('/api/admin/users'), { credentials: 'include', cache: 'no-store' });
		if (response.status === 401) return { kind: 'signed-out' };
		const body = response.ok ? await bodyOf(response) : null;
		if (!isRecord(body) || body.ok !== true || !Array.isArray(body.users)) return { kind: 'unavailable' };
		const users = body.users.map(parseUser).filter((user): user is AdminUser => user !== null);
		return { kind: 'ready', users };
	} catch {
		return { kind: 'unavailable' };
	}
}

async function send(url: string, payload?: Record<string, string>): Promise<UserChange> {
	try {
		const response = await fetch(url, {
			method: 'POST',
			credentials: 'include',
			cache: 'no-store',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(payload ?? {}),
		});
		if (response.status === 401) return { kind: 'signed-out' };
		const body = await bodyOf(response);
		if (response.ok && isRecord(body) && body.ok === true) {
			return { kind: 'done', user: parseUser(body.user), password: typeof body.password === 'string' ? body.password : null };
		}
		// The server's own words (a taken email, a 403 for the password-only sign-in, 'not found').
		const error = isRecord(body) && typeof body.error === 'string' && body.error.trim() !== '' ? body.error : UNAVAILABLE;
		return { kind: 'refused', message: error };
	} catch {
		return { kind: 'refused', message: UNAVAILABLE };
	}
}

export const createUser = (email: string, displayName: string): Promise<UserChange> =>
	send(apiUrl('/api/admin/users'), { email, displayName });
const action = (id: string, name: 'disable' | 'enable' | 'password'): Promise<UserChange> =>
	send(apiUrl(`/api/admin/users/${encodeURIComponent(id)}/${name}`));
export const disableUser = (id: string): Promise<UserChange> => action(id, 'disable');
export const enableUser = (id: string): Promise<UserChange> => action(id, 'enable');
export const resetPassword = (id: string): Promise<UserChange> => action(id, 'password');

const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

/** "Dec 31", in the viewer's zone; empty for a date that does not parse. */
export function shortDate(iso: string): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? '' : SHORT.format(date);
}

/** "4 accounts · 3 active · invite only". */
export function accountsSummary(users: readonly AdminUser[]): string {
	const active = users.filter((user) => user.disabledAt === null).length;
	return `${users.length} ${users.length === 1 ? 'account' : 'accounts'} · ${active} active · invite only`;
}

/** The Follows cell: "9 stories", "0 · not started", or a dash for a disabled account. */
export function followsText(user: AdminUser): string {
	if (user.disabledAt !== null) return '—';
	if (!user.started) return `${user.followedStories} · not started`;
	return `${user.followedStories} ${user.followedStories === 1 ? 'story' : 'stories'}`;
}
