/**
 * The shell's main links, in the mockup's order (Home, Stories, Topics, Sources). A link
 * appears only when its page exists: Stories (NEWS-341) and Sources (NEWS-342) add
 * themselves here when they ship.
 */
export type ShellPage = 'home' | 'topics';

/**
 * Where the Stories page will live (NEWS-341). The story page breadcrumb links
 * "Stories" here only once an entry with this href is in SHELL_NAV (NEWS-301).
 */
export const STORIES_HREF = '/shell/stories';

export const SHELL_NAV: readonly { page: ShellPage; href: string; label: string }[] = [
	{ page: 'home', href: '/shell', label: 'Home' },
	{ page: 'topics', href: '/shell/topics', label: 'Topics' },
];
