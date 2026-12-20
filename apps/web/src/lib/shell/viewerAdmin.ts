import { apiUrl } from '$lib/api/apiUrl';
import { writeSignedInHint } from '$lib/landing/signedInHint';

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
let inFlight: Promise<boolean> | null = null;

async function readOnce(): Promise<boolean> {
	try {
		const response = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
		// NEWS-457: keep the landing page's signed-in hint current from the read every page already makes.
		if (response.status === 401) writeSignedInHint(false);
		if (!response.ok) return false;
		writeSignedInHint(true);
		const body: unknown = await response.json().catch(() => null);
		return typeof body === 'object' && body !== null && (body as { admin?: unknown }).admin === true;
	} catch {
		return false;
	}
}

export function readViewerAdmin(): Promise<boolean> {
	if (inFlight) return inFlight;
	const read = readOnce().finally(() => {
		if (inFlight === read) inFlight = null;
	});
	inFlight = read;
	return read;
}
