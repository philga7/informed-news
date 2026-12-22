import { healthzUrl } from '$lib/api/apiUrl';

/**
 * NEWS-462: the planned-maintenance notice the API carries on /healthz (NEWS-450). The banner
 * shows it, and the last one read is kept in this browser, so the unreachable state can still say
 * "Planned maintenance until …" once the API is down and /healthz no longer answers.
 */

export type MaintenanceNotice = { notice: string; until: string };
export type MaintenanceRecord = MaintenanceNotice & { dismissed: boolean };

export const MAINTENANCE_KEY = 'informed-news:maintenance';

/** Shared by the banner and the unreachable state. */
export const maintenance = $state<{ record: MaintenanceRecord | null }>({ record: null });

/** The notice in a /healthz body, or null when it carries none that can be shown. */
export function parseNotice(body: unknown): MaintenanceNotice | null {
	if (typeof body !== 'object' || body === null) return null;
	const { notice, until } = body as { notice?: unknown; until?: unknown };
	if (typeof notice !== 'string' || notice.trim() === '') return null;
	if (typeof until !== 'string' || Number.isNaN(Date.parse(until))) return null;
	return { notice, until };
}

function readStored(): MaintenanceRecord | null {
	try {
		const body: unknown = JSON.parse(window.localStorage.getItem(MAINTENANCE_KEY) ?? 'null');
		const notice = parseNotice(body);
		return notice === null ? null : { ...notice, dismissed: (body as { dismissed?: unknown }).dismissed === true };
	} catch {
		return null;
	}
}

function keep(record: MaintenanceRecord | null): void {
	maintenance.record = record;
	try {
		if (record === null) window.localStorage.removeItem(MAINTENANCE_KEY);
		else window.localStorage.setItem(MAINTENANCE_KEY, JSON.stringify(record));
	} catch {
		// Storage can be off; the notice still shows for this visit.
	}
}

/** The notice kept from an earlier read, for a page that opens while the API is down. */
export function restoreMaintenance(): void {
	maintenance.record ??= readStored();
}

/**
 * Read /healthz once. An answer replaces the kept notice (or clears it when there is none); a
 * dismissed notice stays dismissed until its words or its end time change. No answer, or one that
 * isn't the API's, keeps what was there.
 */
export async function checkMaintenance(): Promise<void> {
	let body: unknown;
	try {
		const response = await fetch(healthzUrl(), { credentials: 'include', cache: 'no-store' });
		if (!response.ok) return;
		body = await response.json();
	} catch {
		return;
	}
	if (typeof body !== 'object' || body === null || (body as { status?: unknown }).status !== 'ok') return;
	const notice = parseNotice(body);
	if (notice === null) return keep(null);
	const prior = readStored() ?? maintenance.record;
	const same = prior !== null && prior.notice === notice.notice && prior.until === notice.until;
	keep({ ...notice, dismissed: same && prior.dismissed });
}

export function dismissMaintenance(): void {
	if (maintenance.record !== null) keep({ ...maintenance.record, dismissed: true });
}

/** The notice while its end time is still ahead. */
export function activeMaintenance(record: MaintenanceRecord | null, nowMs: number): MaintenanceRecord | null {
	return record !== null && nowMs < Date.parse(record.until) ? record : null;
}

/** "10:30 PM EST" today, "Sat, Dec 26, 10:30 PM EST" on another day, in the reader's zone. */
export function untilLabel(until: string, now: Date): string {
	const at = new Date(until);
	const time: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
	return at.toDateString() === now.toDateString()
		? at.toLocaleTimeString('en-US', time)
		: at.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...time });
}
