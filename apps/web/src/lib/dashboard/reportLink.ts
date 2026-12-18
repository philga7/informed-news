/** The reports address (Phil, Dec 17). A mailto, so there is no server route (NEWS-461). */
export const REPORT_ADDRESS = 'informednewsbugs+informedcrewbot@mail.grokbot.com';

/** The "Report" link for one entry: an email with the story and entry ids in the subject. */
export function reportHref(storyId: string, entryId: string): string {
	return `mailto:${REPORT_ADDRESS}?subject=${encodeURIComponent(`Report: story ${storyId}, entry ${entryId}`)}`;
}
