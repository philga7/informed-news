/**
 * NEWS-547: agents' new entries with no source link, for the admin alone
 * (`GET /api/admin/missing-links`): one line on Home, and the box on Checks.
 */
import { apiUrl } from '$lib/api/apiUrl';

export interface MissingLinkEntry {
	id: string;
	headline: string;
	receivedAt: string;
}

/** One story's entries posted by one agent, newest first. */
export interface MissingLinkGroup {
	storyId: string;
	storyTitle: string;
	agentName: string;
	entries: MissingLinkEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEntry(value: unknown): MissingLinkEntry[] {
	if (!isRecord(value)) return [];
	const { id, headline, receivedAt } = value;
	if (typeof id !== 'string' || typeof headline !== 'string' || typeof receivedAt !== 'string') return [];
	return [{ id, headline, receivedAt }];
}

function parseGroup(value: unknown): MissingLinkGroup[] {
	if (!isRecord(value) || !Array.isArray(value.entries)) return [];
	const { storyId, storyTitle, agentName } = value;
	if (typeof storyId !== 'string' || typeof storyTitle !== 'string' || typeof agentName !== 'string') return [];
	const entries = value.entries.flatMap(parseEntry);
	return entries.length === 0 ? [] : [{ storyId, storyTitle, agentName, entries }];
}

/** The entries by story, or null when they could not be read. Never throws. */
export async function readMissingLinks(): Promise<MissingLinkGroup[] | null> {
	try {
		const response = await fetch(apiUrl('/api/admin/missing-links'), { credentials: 'include', cache: 'no-store' });
		const body: unknown = response.ok ? await response.json() : null;
		if (!isRecord(body) || body.ok !== true || !Array.isArray(body.stories)) return null;
		return body.stories.flatMap(parseGroup);
	} catch {
		return null;
	}
}

/** How long a first view waits for this read, so its notice does not push the page down later. */
const WAIT_MS = 1_000;

export async function waitBriefly(read: Promise<unknown>): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | null = null;
	await Promise.race([read, new Promise<void>((resolve) => (timer = setTimeout(resolve, WAIT_MS)))]);
	if (timer !== null) clearTimeout(timer);
}

export const entryCount = (groups: readonly MissingLinkGroup[]): number =>
	groups.reduce((sum, group) => sum + group.entries.length, 0);

export const entriesWord = (n: number): string => (n === 1 ? '1 entry' : `${n} entries`);

/** "4 entries have no source link", "9 entries in 2 stories have no source link". */
export function missingLinksText(groups: readonly MissingLinkGroup[]): string {
	const n = entryCount(groups);
	const stories = new Set(groups.map((group) => group.storyId)).size;
	return `${entriesWord(n)}${stories > 1 ? ` in ${stories} stories` : ''} ${n === 1 ? 'has' : 'have'} no source link`;
}

/** What the admin pastes to the agent: which entries, and the one way the site takes the links. */
export function agentMessage(group: MissingLinkGroup): string {
	const one = group.entries.length === 1;
	return [
		`${entriesWord(group.entries.length)} you posted on the story "${group.storyTitle}" (${group.storyId}) ${one ? 'has' : 'have'} no source link:`,
		'',
		...group.entries.map((entry) => `- ${entry.id}: ${entry.headline}`),
		'',
		`Find the source of ${one ? 'it' : 'each one'} and post the entry again through ingest with the same id. Put the link and the outlet's name in "sources", and keep any outlet it already names. Leave everything else exactly as it is stored: the site takes links for an entry that has none, and answers 409 to any other change. Do not change the database directly.`,
		'',
		'Use only a page that supports the entry. If you cannot find one, leave the entry as it is and tell me which it was. From now on, put a link in "sources" on every new entry.',
	].join('\n');
}
