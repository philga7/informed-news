import { apiUrl } from '$lib/api/apiUrl';
import { writeSignedInHint } from '$lib/landing/signedInHint';
import { writesBegun, writesPending } from './pendingWrites';

/**
 * NEWS-512: a page that shows signed-in content reads `/api/me` again when its tab becomes
 * visible, so a sign-out in another tab does not leave that content on screen. `onEnded` runs
 * only on a 401; any other answer, or none, leaves the page as it is (unreachable is not signed
 * out). Home has its own re-check, which reads `/api/me` too, so it does not use this.
 *
 * Like the header's re-check, it is skipped, not queued, while a write is out (NEWS-374).
 * An answer is dropped when a write began after its check: a password change ends the session
 * the check was made with.
 * Only the newest check counts: an older answer may be from before a new sign-in.
 *
 * Returns the function that ends the watch.
 */
export function watchSession(onEnded: () => void): () => void {
	let newest = 0;

	async function check(): Promise<void> {
		const mine = ++newest;
		const writes = writesBegun();
		try {
			const response = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
			if (mine !== newest || writes !== writesBegun() || response.status !== 401) return;
		} catch {
			return;
		}
		writeSignedInHint(false);
		onEnded();
	}

	const onVisible = (): void => {
		if (document.visibilityState === 'visible' && !writesPending()) void check();
	};
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		newest += 1;
		document.removeEventListener('visibilitychange', onVisible);
	};
}
