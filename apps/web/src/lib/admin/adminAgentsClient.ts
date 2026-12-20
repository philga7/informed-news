/**
 * The admin Agents and Categories pages' calls (NEWS-465): `GET /api/admin/agents`,
 * `POST /api/admin/agents/:name/disable|enable`, `GET/POST /api/admin/categories` (NEWS-453).
 * Every call answers a plain result and never throws. No answer carries a token: making and
 * rotating them stay in the CLI.
 */
import { apiUrl } from '$lib/api/apiUrl';

export const UNAVAILABLE = 'data unavailable';

export interface AdminAgent {
	id: string;
	name: string;
	enabled: boolean;
	createdAt: string;
	/** When the newest row this agent wrote was stored; null when it has written nothing. */
	lastWroteAt: string | null;
}

export interface AdminCategory {
	id: string;
	name: string;
	sort: number;
}

export type AgentsRead = { kind: 'ready'; agents: AdminAgent[] } | { kind: 'unavailable' } | { kind: 'signed-out' };
export type CategoriesRead =
	| { kind: 'ready'; categories: AdminCategory[] }
	| { kind: 'unavailable' }
	| { kind: 'signed-out' };
export type AgentChange =
	| { kind: 'done'; agent: AdminAgent | null }
	| { kind: 'refused'; message: string }
	| { kind: 'signed-out' };
export type CategoryChange = { kind: 'done' } | { kind: 'refused'; message: string } | { kind: 'signed-out' };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function bodyOf(response: Response): Promise<unknown> {
	return response.json().catch(() => null);
}

export function parseAgent(value: unknown): AdminAgent | null {
	if (!isRecord(value)) return null;
	const { id, name, enabled, createdAt, lastWroteAt } = value;
	if (typeof id !== 'string' || typeof name !== 'string') return null;
	return {
		id,
		name,
		enabled: enabled === true,
		createdAt: typeof createdAt === 'string' ? createdAt : '',
		lastWroteAt: typeof lastWroteAt === 'string' ? lastWroteAt : null,
	};
}

function parseCategory(value: unknown): AdminCategory | null {
	if (!isRecord(value)) return null;
	const { id, name, sort } = value;
	if (typeof id !== 'string' || typeof name !== 'string' || typeof sort !== 'number') return null;
	return { id, name, sort };
}

async function readList(url: string): Promise<{ kind: 'signed-out' | 'unavailable' } | { kind: 'ok'; body: Record<string, unknown> }> {
	try {
		const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
		if (response.status === 401) return { kind: 'signed-out' };
		const body = response.ok ? await bodyOf(response) : null;
		if (!isRecord(body) || body.ok !== true) return { kind: 'unavailable' };
		return { kind: 'ok', body };
	} catch {
		return { kind: 'unavailable' };
	}
}

export async function readAgents(): Promise<AgentsRead> {
	const read = await readList(apiUrl('/api/admin/agents'));
	if (read.kind !== 'ok') return read;
	if (!Array.isArray(read.body.agents)) return { kind: 'unavailable' };
	return { kind: 'ready', agents: read.body.agents.map(parseAgent).filter((agent): agent is AdminAgent => agent !== null) };
}

export async function readCategories(): Promise<CategoriesRead> {
	const read = await readList(apiUrl('/api/admin/categories'));
	if (read.kind !== 'ok') return read;
	if (!Array.isArray(read.body.categories)) return { kind: 'unavailable' };
	return {
		kind: 'ready',
		categories: read.body.categories.map(parseCategory).filter((category): category is AdminCategory => category !== null),
	};
}

async function post(url: string, payload?: Record<string, string>): Promise<{ kind: 'signed-out' } | { kind: 'refused'; message: string } | { kind: 'ok'; body: unknown }> {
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
		if (response.ok && isRecord(body) && body.ok === true) return { kind: 'ok', body };
		// The server's own words (a taken id, a 403 for the password-only sign-in).
		const error = isRecord(body) && typeof body.error === 'string' && body.error.trim() !== '' ? body.error : UNAVAILABLE;
		return { kind: 'refused', message: error };
	} catch {
		return { kind: 'refused', message: UNAVAILABLE };
	}
}

/** Turn an agent off (its token is refused at ingest) or back on (the same token works again). */
export async function setAgentEnabled(name: string, enabled: boolean): Promise<AgentChange> {
	const sent = await post(apiUrl(`/api/admin/agents/${encodeURIComponent(name)}/${enabled ? 'enable' : 'disable'}`));
	if (sent.kind !== 'ok') return sent;
	return { kind: 'done', agent: isRecord(sent.body) ? parseAgent(sent.body.agent) : null };
}

/** The server puts a new category last, as the CLI does. */
export async function addCategory(id: string, name: string): Promise<CategoryChange> {
	const sent = await post(apiUrl('/api/admin/categories'), { id, name });
	return sent.kind === 'ok' ? { kind: 'done' } : sent;
}

const TIME = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

/** "9:01 PM" for a write today, "Dec 17" before, "never" when there is none. Viewer's zone. */
export function lastWroteText(iso: string | null, now: Date = new Date()): string {
	if (iso === null) return 'never';
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return 'never';
	const sameDay =
		date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
	return sameDay ? TIME.format(date) : SHORT.format(date);
}

/** "5 agents · 4 on". */
export function agentsSummary(agents: readonly AdminAgent[]): string {
	const on = agents.filter((agent) => agent.enabled).length;
	return `${agents.length} ${agents.length === 1 ? 'agent' : 'agents'} · ${on} on`;
}
