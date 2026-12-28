import { apiUrl } from '$lib/api/apiUrl';
import { writeSignedInHint } from '$lib/landing/signedInHint';
import { accountOf, createPageAccount, type PageAccount } from './pageAccount';
import { writesBegun, writesPending } from './pendingWrites';
import { readViewerOnce } from './viewerAdmin';

/**
 * NEWS-512: a page that shows signed-in content reads `/api/me` again when its tab becomes
 * visible, so a sign-out in another tab does not leave that content on screen. `onEnded` runs
 * only on a 401. A 200 that names another account than the page was loaded for reloads the page
 * (NEWS-527). Any other answer, or none, leaves the page as it is (unreachable is not signed out).
 * Home has its own re-check, which reads `/api/me` too, so it does not use this.
 *
 * `account` is the page's own, for a page that reads `/api/me` itself and tells it who that named.
 * Without it, the account comes from the header's read, shared, so the load makes no extra one:
 * call this from the page's `onMount`, which runs just after the header's.
 *
 * Like the header's re-check, it is skipped, not queued, while a write is out (NEWS-374).
 * An answer is dropped when a write began after its check: a password change ends the session
 * the check was made with.
 * Only the newest check counts: an older answer may be from before a new sign-in.
 *
 * Returns the function that ends the watch.
 */
export function watchSession(onEnded: () => void, account?: PageAccount): () => void {
	let newest = 0;
	let stopped = false;
	const loadedFor = account ?? createPageAccount();
	if (account === undefined) {
		void readViewerOnce().then((viewer) => {
			if (!stopped) loadedFor.changed(viewer.account);
		});
	}

	async function check(): Promise<void> {
		const mine = ++newest;
		const writes = writesBegun();
		try {
			const response = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
			const seen = response.status === 200 ? accountOf(await response.json()) : undefined;
			if (mine !== newest || writes !== writesBegun()) return;
			if (response.status !== 401) {
				loadedFor.changed(seen);
				return;
			}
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
		stopped = true;
		newest += 1;
		document.removeEventListener('visibilitychange', onVisible);
	};
}
