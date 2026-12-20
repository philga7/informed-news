/**
 * The admin Checks page's calls (NEWS-401): `GET /api/admin/checks` (the same rows as
 * `npm run checks -- list`) and the story routes NEWS-452 built, `POST /api/admin/stories/:id/check-now`
 * and `/skip`. Every call answers a plain result and never throws.
 */
import { apiUrl } from '$lib/api/apiUrl';

export const UNAVAILABLE = 'data unavailable';

export type CheckState = 'missed' | 'late' | 'due' | 'upcoming';

export interface ScheduledCheck {
	id: string;
	title: string;
	agentName: string | null;
	lastCheckedAt: string | null;
	nextCheckAt: string;
	state: CheckState;
}

export type ChecksRead = { kind: 'ready'; checks: ScheduledCheck[] } | { kind: 'unavailable' } | { kind: 'signed-out' };
export type CheckChange = { kind: 'done' } | { kind: 'refused'; message: string } | { kind: 'signed-out' };

const STATES: readonly string[] = ['missed', 'late', 'due', 'upcoming'];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCheck(value: unknown): ScheduledCheck | null {
	if (!isRecord(value)) return null;
	const { id, title, agentName, lastCheckedAt, nextCheckAt, state } = value;
	if (typeof id !== 'string' || typeof title !== 'string' || typeof nextCheckAt !== 'string') return null;
	if (typeof state !== 'string' || !STATES.includes(state)) return null;
	return {
		id,
		title,
		agentName: typeof agentName === 'string' ? agentName : null,
		lastCheckedAt: typeof lastCheckedAt === 'string' ? lastCheckedAt : null,
		nextCheckAt,
		state: state as CheckState,
	};
}

export async function readChecks(): Promise<ChecksRead> {
	try {
		const response = await fetch(apiUrl('/api/admin/checks'), { credentials: 'include', cache: 'no-store' });
		if (response.status === 401) return { kind: 'signed-out' };
		const body: unknown = response.ok ? await response.json().catch(() => null) : null;
		if (!isRecord(body) || body.ok !== true || !Array.isArray(body.checks)) return { kind: 'unavailable' };
		return { kind: 'ready', checks: body.checks.map(parseCheck).filter((check): check is ScheduledCheck => check !== null) };
	} catch {
		return { kind: 'unavailable' };
	}
}

async function send(id: string, action: 'check-now' | 'skip'): Promise<CheckChange> {
	try {
		const response = await fetch(apiUrl(`/api/admin/stories/${encodeURIComponent(id)}/${action}`), {
			method: 'POST',
			credentials: 'include',
			cache: 'no-store',
			headers: { 'content-type': 'application/json' },
			body: '{}',
		});
		if (response.status === 401) return { kind: 'signed-out' };
		const body: unknown = await response.json().catch(() => null);
		if (response.ok && isRecord(body) && body.ok === true) return { kind: 'done' };
		// The server's own words (a closed story, the password-only sign-in).
		const error = isRecord(body) && typeof body.error === 'string' && body.error.trim() !== '' ? body.error : UNAVAILABLE;
		return { kind: 'refused', message: error };
	} catch {
		return { kind: 'refused', message: UNAVAILABLE };
	}
}

export const checkNow = (id: string): Promise<CheckChange> => send(id, 'check-now');
export const skipCheck = (id: string): Promise<CheckChange> => send(id, 'skip');

const TIME = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const DAY_MS = 86_400_000;

function startOfDay(date: Date): number {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * "9:00 PM" today, "Wed 9:00 AM" within six days either way, "Nov 2, 9:00 AM" otherwise, in the
 * viewer's zone (the operator's). "never" for no time at all.
 */
export function whenText(iso: string | null, now: Date): string {
	if (iso === null) return 'never';
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return 'never';
	const time = TIME.format(date);
	const days = Math.round((startOfDay(date) - startOfDay(now)) / DAY_MS);
	if (days === 0) return time;
	if (Math.abs(days) <= 6) return `${WEEKDAY.format(date)} ${time}`;
	return `${DAY.format(date)}, ${time}`;
}

/** "26 m ago", "1 h 26 m ago", "37 h ago"; empty for a time that has not come. */
export function agoText(iso: string, now: Date): string {
	const ms = now.getTime() - new Date(iso).getTime();
	if (!Number.isFinite(ms) || ms < 0) return '';
	const minutes = Math.floor(ms / 60_000);
	if (minutes < 60) return `${minutes} m ago`;
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	if (hours >= 6 || rest === 0) return `${hours} h ago`;
	return `${hours} h ${rest} m ago`;
}
