/**
 * The shell's main links, in the mockup's order (Home, Stories, Topics, Sources). A link
 * appears only when its page exists: Stories since NEWS-341, Sources since NEWS-342.
 */
export type ShellPage = 'home' | 'stories' | 'topics' | 'sources' | 'settings';

/**
 * The reader's Settings page (NEWS-460). It is not one of the main links: the header draws it
 * on the date line (wide) or as a gear beside Search (phone), for a signed-in reader only.
 */
export const SETTINGS_HREF = '/shell/settings';

/**
 * Where the Stories page lives (NEWS-341). The story page breadcrumb links
 * "Stories" here while an entry with this href is in SHELL_NAV (NEWS-301).
 */
export const STORIES_HREF = '/shell/stories';

export const SHELL_NAV: readonly { page: Exclude<ShellPage, 'settings'>; href: string; label: string }[] = [
	{ page: 'home', href: '/shell', label: 'Home' },
	{ page: 'stories', href: STORIES_HREF, label: 'Stories' },
	{ page: 'topics', href: '/shell/topics', label: 'Topics' },
	{ page: 'sources', href: '/shell/sources', label: 'Sources' },
];
