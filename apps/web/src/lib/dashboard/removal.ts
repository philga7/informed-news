/**
 * Removal stubs (NEWS-334). The server sends `{ removed: true, text }` in place
 * of a removed story, and the same with an `id` in place of a removed entry or
 * CFP row. The operator's `removed` on an original is an object, never `true`.
 */

export type RemovedStory = { removed: true; text: string };

export type RemovedStub = RemovedStory & { id: string };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The body of a timeline or rail read of a removed story. */
export function isRemovedStory(value: unknown): value is RemovedStory & { ok: true } {
	return isRecord(value) && value.ok === true && value.removed === true && typeof value.text === 'string';
}

export function isRemovedStub(value: unknown): value is RemovedStub {
	return isRecord(value) && value.removed === true && typeof value.id === 'string' && typeof value.text === 'string';
}

/**
 * The operator's removal line on an original (NEWS-338): the server's text when the
 * row carries `removed: { text }`, otherwise null. Readers never get that field.
 */
export function operatorRemovalText(row: unknown): string | null {
	if (!isRecord(row) || !isRecord(row.removed)) return null;
	return typeof row.removed.text === 'string' ? row.removed.text : null;
}

/** The rows that are real entries or items. A removal line is neither new nor counted. */
export function liveRows<T extends object>(rows: readonly (T | RemovedStub)[]): T[] {
	return rows.filter((row): row is T => !isRemovedStub(row));
}
