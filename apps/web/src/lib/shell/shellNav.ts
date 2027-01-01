/**
 * The shell's main links, in the mockup's order (Home, Stories, Topics, Sources). A link
 * appears only when its page exists: Stories since NEWS-341, Sources since NEWS-342.
 */
export type ShellPage = 'home' | 'stories' | 'topics' | 'sources' | 'settings' | 'admin';

/**
 * The reader's Settings page (NEWS-460). It is not one of the main links: the header draws it
 * on the date line (wide) or as a gear beside Search (phone), for a signed-in reader only.
 */
export const SETTINGS_HREF = '/shell/settings';

/**
 * The admin area (NEWS-463). Not a main link: the header draws it for the operator only.
 * Each admin tab is a page under it; Accounts is the area's front.
 */
export const ADMIN_HREF = '/shell/admin';
/** The admin tabs that have their own page (NEWS-465). Integrations is a slot on the Agents page. */
export const ADMIN_AGENTS_HREF = `${ADMIN_HREF}/agents`;
export const ADMIN_CATEGORIES_HREF = `${ADMIN_HREF}/categories`;
export const ADMIN_INTEGRATIONS_HREF = `${ADMIN_AGENTS_HREF}#integrations`;
export const ADMIN_CHECKS_HREF = `${ADMIN_HREF}/checks`;
export const ADMIN_STORIES_HREF = `${ADMIN_HREF}/stories`;
/** Readers' suggestions, for the admin to answer (NEWS-522). */
export const ADMIN_SUGGESTIONS_HREF = `${ADMIN_HREF}/suggestions`;
/** The admin's New story page (NEWS-522). */
export const ADMIN_NEW_STORY_HREF = `${ADMIN_STORIES_HREF}/new`;
/** The admin's Edit page of a story (NEWS-522). */
export const adminEditHref = (storyId: string): string => `${ADMIN_STORIES_HREF}/${encodeURIComponent(storyId)}/edit`;

/**
 * Where the Stories page lives (NEWS-341). The story page breadcrumb links
 * "Stories" here while an entry with this href is in SHELL_NAV (NEWS-301).
 */
export const STORIES_HREF = '/shell/stories';
/** Where a reader suggests a story (NEWS-522). */
export const SUGGEST_HREF = `${STORIES_HREF}/suggest`;

export const SHELL_NAV: readonly { page: Exclude<ShellPage, 'settings' | 'admin'>; href: string; label: string }[] = [
	{ page: 'home', href: '/shell', label: 'Home' },
	{ page: 'stories', href: STORIES_HREF, label: 'Stories' },
	{ page: 'topics', href: '/shell/topics', label: 'Topics' },
	{ page: 'sources', href: '/shell/sources', label: 'Sources' },
];
