/**
 * The reader's access keys for AI assistants (NEWS-544): `GET`, `POST` and `DELETE`
 * `/api/me/assistant-keys`. The same read lists the Claude apps they let in (NEWS-545), which
 * `DELETE /api/me/assistant-connections/<id>` ends. Every call here answers a plain result and never throws.
 */
import { apiUrl } from '$lib/api/apiUrl';
import { localTime } from '$lib/dashboard/relativeTime';

/** An access key, or a Claude app that signed in; `name` is then the app's. */
export type AssistantKey = {
	kind: 'key' | 'connection';
	id: string;
	name: string;
	createdAt: string;
	lastUsedAt: string | null;
};

export const KEY_NAME_MAX = 60;
export const KEY_CHANGE_FAILED = "That didn't go through. Try again.";

const KEYS_URL = apiUrl('/api/me/assistant-keys');
const CONNECTIONS_URL = apiUrl('/api/me/assistant-connections');

type Signed = { kind: 'signed-out' };
type Refused = { kind: 'refused'; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseKey(value: unknown, kind: AssistantKey['kind'] = 'key'): AssistantKey | null {
	if (!isRecord(value)) return null;
	const { id, createdAt, lastUsedAt } = value;
	const name = kind === 'key' ? value.name : value.app;
	if (typeof id !== 'string' || typeof name !== 'string' || typeof createdAt !== 'string') return null;
	return { kind, id, name, createdAt, lastUsedAt: typeof lastUsedAt === 'string' ? lastUsedAt : null };
}

async function call(url: string, method: string, body?: object): Promise<{ status: number; body: Record<string, unknown> }> {
	try {
		const response = await fetch(url, {
			method,
			credentials: 'include',
			cache: 'no-store',
			...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
		});
		const read: unknown = await response.json().catch(() => null);
		return { status: response.status, body: isRecord(read) ? read : {} };
	} catch {
		return { status: 0, body: {} };
	}
}

/** The server's own words for a request it refused; its trouble, or none, gets the plain line. */
function refused(answer: { status: number; body: Record<string, unknown> }): Refused {
	const { error } = answer.body;
	if (typeof error !== 'string' || error === '' || answer.status >= 500) return { kind: 'refused', message: KEY_CHANGE_FAILED };
	return { kind: 'refused', message: `${error[0]!.toUpperCase()}${error.slice(1)}.` };
}

/** The keys and signed-in apps, newest first; null when this account may have none (404) or they can't be read now. */
export async function readKeys(): Promise<AssistantKey[] | null> {
	const { status, body } = await call(KEYS_URL, 'GET');
	if (status !== 200 || !Array.isArray(body.keys)) return null;
	// A server from before NEWS-545 sends no connections.
	const connections = Array.isArray(body.connections) ? body.connections : [];
	return [
		...body.keys.flatMap((key) => parseKey(key) ?? []),
		...connections.flatMap((connection) => parseKey(connection, 'connection') ?? []),
	].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export async function makeKey(name: string): Promise<{ kind: 'made'; key: AssistantKey; secret: string } | Signed | Refused> {
	const answer = await call(KEYS_URL, 'POST', { name });
	if (answer.status === 401) return { kind: 'signed-out' };
	const key = parseKey(answer.body.key);
	const { secret } = answer.body;
	return answer.status === 201 && key !== null && typeof secret === 'string' ? { kind: 'made', key, secret } : refused(answer);
}

/** A key or app that is already gone counts as turned off. */
export async function endKey({ kind, id }: Pick<AssistantKey, 'kind' | 'id'>): Promise<{ kind: 'ended' } | Signed | Refused> {
	const answer = await call(`${kind === 'key' ? KEYS_URL : CONNECTIONS_URL}/${encodeURIComponent(id)}`, 'DELETE');
	if (answer.status === 401) return { kind: 'signed-out' };
	return answer.status === 200 || answer.status === 404 ? { kind: 'ended' } : refused(answer);
}

function day(iso: string, now: Date): string {
	const date = new Date(iso);
	return date.toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
	});
}

/** "Key made Dec 29 · last used today, 9:12 AM", or "Signed in Dec 29 · …" for an app, in the reader's zone. */
export function keyLine(key: AssistantKey, now: Date): string {
	const made = `${key.kind === 'key' ? 'Key made' : 'Signed in'} ${day(key.createdAt, now)}`;
	if (key.lastUsedAt === null) return `${made} · not used yet`;
	const today = new Date(key.lastUsedAt).toDateString() === now.toDateString();
	return `${made} · last used ${today ? `today, ${localTime(key.lastUsedAt)}` : day(key.lastUsedAt, now)}`;
}

/** The command that adds the site to Claude Code. */
export function claudeCodeCommand(address: string, key: string): string {
	return `claude mcp add --transport http informed-news ${address} --header "Authorization: Bearer ${key}"`;
}
