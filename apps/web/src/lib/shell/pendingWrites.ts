/**
 * Follow/Hide writes in flight on this page (NEWS-374). A password change counts as a write too:
 * it ends one session and starts another (NEWS-512). The shell's re-check (interval and
 * tab return) skips while any is pending, so it cannot read what the write is about to change
 * or run twice beside the post-write reload. A skipped re-check is not queued: the next tick
 * or tab return runs it.
 * Decision (Phil): a skipped re-check is dropped, not replayed, when the write resolves.
 */
let pending = 0;
let begun = 0;

export function beginWrite(): void {
	pending += 1;
	begun += 1;
}

export function endWrite(): void {
	pending = Math.max(0, pending - 1);
}

/** How many writes have started so far: a changed count means one began since you last looked. */
export function writesBegun(): number {
	return begun;
}

export function writesPending(): boolean {
	return pending > 0;
}
