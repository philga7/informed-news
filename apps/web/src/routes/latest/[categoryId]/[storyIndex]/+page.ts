import { legacyBriefLoad } from '$lib/topics/legacyBriefLoad';

// NEWS-312: an old shared story link goes to its topic page with the story open.
// It reads the Brief to find the story, so it runs in the browser with the reader's session.
export const ssr = false;
export const load = legacyBriefLoad;
