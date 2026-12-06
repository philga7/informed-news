import { legacyBriefLoad } from '$lib/topics/legacyBriefLoad';

// NEWS-312: the old Brief address redirects to All topics (a 307 from the server).
export const load = legacyBriefLoad;
