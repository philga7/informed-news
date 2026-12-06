/**
 * True for the dashboard at `/`, the Brief at `/brief`, shared brief URLs,
 * and the shell page tree. `/shellish`, `/briefish`, `/latestish`, and other
 * non-shell routes are not served.
 */
export function shellOwnsPath(pathname: string): boolean {
	if (pathname === '/' || pathname === '/shell' || pathname.startsWith('/shell/')) return true;
	if (pathname === '/brief' || pathname.startsWith('/brief/')) return true;
	if (pathname === '/latest' || pathname.startsWith('/latest/')) return true;
	return false;
}
