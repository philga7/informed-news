/**
 * The shell's main links, in the mockup's order (Home, Stories, Topics, Sources). A link
 * appears only when its page exists: Stories since NEWS-341, Sources since NEWS-342.
 */
export type ShellPage = 'home' | 'stories' | 'topics' | 'sources';

/**
 * Where the Stories page will live (NEWS-341). The story page breadcrumb links
 * "Stories" here only once an entry with this href is in SHELL_NAV (NEWS-301).
 */
export const STORIES_HREF = '/shell/stories';

export const SHELL_NAV: readonly { page: ShellPage; href: string; label: string }[] = [
	{ page: 'home', href: '/shell', label: 'Home' },
	{ page: 'stories', href: STORIES_HREF, label: 'Stories' },
	{ page: 'topics', href: '/shell/topics', label: 'Topics' },
	{ page: 'sources', href: '/shell/sources', label: 'Sources' },
];
