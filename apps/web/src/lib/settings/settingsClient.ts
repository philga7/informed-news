/**
 * The reader's Settings page (NEWS-460): who is signed in, their Home panel settings
 * (`GET/PUT /api/me/settings`, NEWS-447), changing their password (`POST /api/me/password`,
 * NEWS-448) and signing out. Every call here answers a plain result and never throws.
 */
import { apiUrl } from '$lib/api/apiUrl';
import { writeSignedInHint } from '$lib/landing/signedInHint';
import { parsePanelSettings, type PanelKind, type PanelSettings } from '$lib/dashboard/homePanels';

/** The new password's minimum length, as the server and the CLI count it. */
export const MIN_PASSWORD_LENGTH = 12;

export const SAVE_FAILED = "Couldn't save. Try again.";

/** Who the page is for, from `GET /api/me`. */
export type SettingsViewer =
	| { kind: 'signed-out' }
	| { kind: 'unavailable' }
	/** Signed in with no account (the password-only sign-in): nothing here is theirs to change. */
	| { kind: 'no-account' }
	/** `emailSignIn` is false for the password-only sign-in resolved to an account: no password change. */
	| { kind: 'account'; email: string; emailSignIn: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function bodyOf(response: Response): Promise<unknown> {
	return response.json().catch(() => null);
}

export async function readViewer(): Promise<SettingsViewer> {
	try {
		const response = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
		if (response.status === 401) {
			writeSignedInHint(false);
			return { kind: 'signed-out' };
		}
		if (!response.ok) return { kind: 'unavailable' };
		// NEWS-457: a good read keeps the landing page's hint current (a 401 above clears it).
		writeSignedInHint(true);
		const body = await bodyOf(response);
		if (!isRecord(body) || body.ok !== true) return { kind: 'unavailable' };
		if (body.user === null) return { kind: 'no-account' };
		if (!isRecord(body.user) || typeof body.user.email !== 'string') return { kind: 'unavailable' };
		return { kind: 'account', email: body.user.email, emailSignIn: body.passwordOnly !== true };
	} catch {
		return { kind: 'unavailable' };
	}
}

export type SettingsRead = { kind: 'ready'; panels: PanelSettings } | { kind: 'signed-out' } | { kind: 'unavailable' };

export async function readSettings(): Promise<SettingsRead> {
	try {
		const response = await fetch(apiUrl('/api/me/settings'), { credentials: 'include', cache: 'no-store' });
		if (response.status === 401) return { kind: 'signed-out' };
		const panels = response.ok ? parsePanelSettings(await bodyOf(response)) : null;
		return panels === null ? { kind: 'unavailable' } : { kind: 'ready', panels };
	} catch {
		return { kind: 'unavailable' };
	}
}

/** Save one panel. `ready` carries the server's settings after the save; anything else saved nothing. */
export async function savePanel(kind: PanelKind, visible: boolean): Promise<SettingsRead> {
	try {
		const response = await fetch(apiUrl('/api/me/settings'), {
			method: 'PUT',
			credentials: 'include',
			cache: 'no-store',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ panels: { [kind]: visible } }),
		});
		if (response.status === 401) return { kind: 'signed-out' };
		const panels = response.ok ? parsePanelSettings(await bodyOf(response)) : null;
		return panels === null ? { kind: 'unavailable' } : { kind: 'ready', panels };
	} catch {
		return { kind: 'unavailable' };
	}
}

export type PasswordResult = { kind: 'changed' } | { kind: 'signed-out' } | { kind: 'refused'; message: string };

const PASSWORD_FALLBACK = "Couldn't change your password. Try again.";

/** The new password's problem before anything is sent, or null. */
export function passwordProblem(current: string, next: string): string | null {
	if (current === '' || next === '') return 'Enter your current and new password.';
	if (next.length < MIN_PASSWORD_LENGTH) return `A new password needs at least ${MIN_PASSWORD_LENGTH} characters.`;
	return null;
}

function sentence(text: string): string {
	const trimmed = text.trim();
	if (trimmed === '') return PASSWORD_FALLBACK;
	const capital = trimmed[0]!.toUpperCase() + trimmed.slice(1);
	return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<PasswordResult> {
	try {
		const response = await fetch(apiUrl('/api/me/password'), {
			method: 'POST',
			credentials: 'include',
			cache: 'no-store',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ currentPassword, newPassword }),
		});
		if (response.status === 401) return { kind: 'signed-out' };
		const body = await bodyOf(response);
		if (response.ok && isRecord(body) && body.ok === true) return { kind: 'changed' };
		if (response.status === 429) return { kind: 'refused', message: 'Too many tries. Wait a few minutes, then try again.' };
		// The server's own words for a wrong password, a short one or an email-only change.
		const error = isRecord(body) && typeof body.error === 'string' && response.status < 500 ? body.error : '';
		return { kind: 'refused', message: error === '' ? PASSWORD_FALLBACK : sentence(error) };
	} catch {
		return { kind: 'refused', message: PASSWORD_FALLBACK };
	}
}

/** Sign out. True once the server has ended the session. */
export async function signOut(): Promise<boolean> {
	try {
		const response = await fetch(apiUrl('/api/logout'), { method: 'POST', credentials: 'include', cache: 'no-store' });
		// NEWS-457: `/` no longer treats this browser as signed in when the API is down.
		if (response.ok) writeSignedInHint(false);
		return response.ok;
	} catch {
		return false;
	}
}

/** One row of the Home panels box, in Home's order as the Settings drawing lists it. */
export type PanelRow = {
	kind: PanelKind;
	label: string;
	note: string;
	/** False for a panel that is always on (no toggle). */
	settable: boolean;
	on: boolean;
};

const ROWS: readonly { kind: PanelKind; label: string; note: string; settable: boolean }[] = [
	{ kind: 'moving', label: "What's moving", note: 'Breaking and stories with news. Starts on "Yours".', settable: true },
	{ kind: 'stories', label: 'Stories', note: "Always shown: it's where you follow.", settable: false },
	{ kind: 'topics', label: 'Topics', note: 'The topics heatmap, last 2 days.', settable: true },
	{ kind: 'cfp', label: 'CFP roundup', note: "Today's outside roundup, newest first.", settable: true },
	{ kind: 'quiet', label: 'Quiet', note: 'Your stories with nothing new.', settable: true },
	{ kind: 'morning', label: 'Morning', note: 'BLUF, weather, markets and OSINT. Only on your account.', settable: true },
];

/**
 * The rows to draw. Morning is listed only when the settings list it (the server lists it for
 * the operator alone); every other row is always drawn, on unless the settings say false.
 */
export function panelRows(settings: PanelSettings): PanelRow[] {
	const rows: PanelRow[] = [];
	for (const row of ROWS) {
		const value = settings[row.kind];
		if (row.kind === 'morning' && value === undefined) continue;
		rows.push({ ...row, on: row.settable ? value !== false : true });
	}
	return rows;
}
