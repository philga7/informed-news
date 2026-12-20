/**
 * NEWS-457: whether the root page (`/`) has finished its session check. The layout's footer waits
 * for it on `/`, so nothing draws before the check ends (no landing flash).
 */
export const gate = $state({ settled: false });

export function resetGateForTests(): void {
	gate.settled = false;
}
