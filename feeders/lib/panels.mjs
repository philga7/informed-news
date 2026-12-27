// Panels a feeder owns (NEWS-34). Phil, Dec 27, 2026: official figures sit in a panel of their own, which only
// their feeder writes. The Claude runner leaves these alone.
const SUFFIX = ':p-official';

/** The id of a story's Official figures panel. */
export const officialPanelId = (storyId) => `${storyId}${SUFFIX}`;
export const isOfficialPanel = (panel) => typeof panel?.id === 'string' && panel.id.endsWith(SUFFIX);
