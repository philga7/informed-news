import { redirect } from '@sveltejs/kit';
import { loadBrief } from '$lib/brief/briefClient';
import { legacyBriefTarget } from './myTopics';

/**
 * The old Brief addresses redirect (NEWS-312). `/brief`, `/latest` and
 * `/latest/<category>` need no read, so the server answers 307. A story link
 * `/latest/<category>/<index>` runs in the browser only (`ssr = false` on that
 * route), so the Brief read uses the reader's session. Without one, the reader
 * signs in first and comes back to the link (NEWS-506).
 */
export async function legacyBriefLoad({ url }: { url: URL }): Promise<never> {
	redirect(307, await legacyBriefTarget(url.pathname, loadBrief));
}
