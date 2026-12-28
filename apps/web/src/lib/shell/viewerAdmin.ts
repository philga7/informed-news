import { apiUrl } from '$lib/api/apiUrl';
import { writeSignedInHint } from '$lib/landing/signedInHint';
import { accountOf, type ViewerAccount } from './pageAccount';

/**
 * NEWS-445: whether the signed-in reader is the admin, from `GET /api/me` (`admin`).
 * Shared topics, mutes, Refresh and the Brief's Add story, Less like this and Remove
 * are the admin's alone; the server answers anyone else 404, and the shell hides them.
 * Signed out, a failed read, or anything but `admin: true` is not the admin.
 *
 * Calls made while one read is out share it, so a page with several of these controls
 * asks once. A settled answer is not kept: the next call reads again, so a sign-in or
 * sign-out is seen on the next page.
 */
let inFlight: Promise<Viewer> | null = null;

/** `account` is undefined when the read failed or did not say (NEWS-527). */
export type Viewer = { admin: boolean; account: ViewerAccount | undefined };

const UNKNOWN: Viewer = { admin: false, account: undefined };

async function readOnce(): Promise<Viewer> {
	try {
		const response = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
		// NEWS-457: keep the landing page's signed-in hint current from the read every page already makes.
		if (response.status === 401) writeSignedInHint(false);
		if (!response.ok) return UNKNOWN;
		writeSignedInHint(true);
		const body: unknown = await response.json().catch(() => null);
		const admin = typeof body === 'object' && body !== null && (body as { admin?: unknown }).admin === true;
		return { admin, account: accountOf(body) };
	} catch {
		return UNKNOWN;
	}
}

/** The same shared read, with whose session it is. */
export function readViewerOnce(): Promise<Viewer> {
	if (inFlight) return inFlight;
	const read = readOnce().finally(() => {
		if (inFlight === read) inFlight = null;
	});
	inFlight = read;
	return read;
}

export async function readViewerAdmin(): Promise<boolean> {
	return (await readViewerOnce()).admin;
}
