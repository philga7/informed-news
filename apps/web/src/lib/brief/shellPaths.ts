/**
 * True for the dashboard at `/`, the Brief at `/brief`, shared brief URLs,
 * the shell page tree, and the static how-it-works page (NEWS-457). `/shellish`, `/briefish`, `/latestish`, and other
 * non-shell routes are not served.
 */
export function shellOwnsPath(pathname: string): boolean {
	if (pathname === '/' || pathname === '/shell' || pathname.startsWith('/shell/')) return true;
	if (pathname === '/brief' || pathname === '/brief/') return true;
	if (pathname === '/latest' || pathname.startsWith('/latest/')) return true;
	if (pathname === '/how-it-works' || pathname === '/how-it-works/') return true;
	return false;
}
