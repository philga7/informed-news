import { reloadPage } from './reloadPage';

/** Who is signed in: an account's id, or null for a password-only session, which has no account. */
export type ViewerAccount = string | null;

/** The account a good `/api/me` body names; undefined when it does not say. */
export function accountOf(body: unknown): ViewerAccount | undefined {
	if (typeof body !== 'object' || body === null || (body as { ok?: unknown }).ok !== true) return undefined;
	const user = (body as { user?: unknown }).user;
	if (user === null) return null;
	const id = typeof user === 'object' ? (user as { id?: unknown }).id : undefined;
	return typeof id === 'string' ? id : undefined;
}

export type PageAccount = {
	/**
	 * Tell it who a `/api/me` read names. The first known answer is the account the page was loaded
	 * for. A later, different one reloads the page, once, and returns true: draw nothing more.
	 */
	changed: (seen: ViewerAccount | undefined) => boolean;
};

/**
 * NEWS-527: the account one page was loaded for, so a tab notices that another account has signed
 * in. The id is kept in memory only, for the life of the page.
 */
export function createPageAccount(): PageAccount {
	let loadedFor: ViewerAccount | undefined;
	let reloading = false;
	return {
		changed(seen) {
			if (seen === undefined) return false;
			if (loadedFor === undefined) loadedFor = seen;
			if (seen === loadedFor) return false;
			if (!reloading) {
				reloading = true;
				reloadPage();
			}
			return true;
		},
	};
}
