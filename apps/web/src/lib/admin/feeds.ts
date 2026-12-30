/**
 * NEWS-551: how each feed's runs are going, for the admin alone (`GET /api/admin/feeds`): the
 * Feeds box on Agents, and one line on Home when a feed has a problem.
 */
import { apiUrl } from '$lib/api/apiUrl';
import { lastWroteText } from './adminAgentsClient';

export type FeedState = 'failing' | 'stopped' | 'unread' | 'waiting' | 'ok';

export interface FeedSource {
	name: string;
	publisher: string;
	termsUrl: string | null;
	/** YYYY-MM-DD */
	checkedOn: string;
	credit: string | null;
	limits: string | null;
	audience: 'all' | 'admin' | 'unsettled';
}

export interface Feed {
	id: string;
	name: string;
	state: FeedState;
	reportedAt: string | null;
	failingSince: string | null;
	failureReason: string | null;
	lastGoodAt: string | null;
	rows: number | null;
	atLeast: number | null;
	/** YYYY-MM-DD */
	coversTo: string | null;
	sources: FeedSource[];
}

const STATES: readonly string[] = ['failing', 'stopped', 'unread', 'waiting', 'ok'];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const count = (value: unknown): number | null => (typeof value === 'number' ? value : null);

function parseSource(value: unknown): FeedSource[] {
	if (!isRecord(value)) return [];
	const { name, publisher, checkedOn, audience, termsUrl } = value;
	if (typeof name !== 'string' || typeof publisher !== 'string' || typeof checkedOn !== 'string') return [];
	const terms = text(termsUrl);
	return [
		{
			name,
			publisher,
			checkedOn,
			termsUrl: terms !== null && terms.startsWith('https://') ? terms : null,
			credit: text(value.credit),
			limits: text(value.limits),
			audience: audience === 'all' || audience === 'admin' ? audience : 'unsettled',
		},
	];
}

function parseFeed(value: unknown): Feed[] {
	if (!isRecord(value)) return [];
	const { id, name, state, sources } = value;
	if (typeof id !== 'string' || typeof name !== 'string' || typeof state !== 'string' || !STATES.includes(state)) return [];
	return [
		{
			id,
			name,
			state: state as FeedState,
			reportedAt: text(value.reportedAt),
			failingSince: text(value.failingSince),
			failureReason: text(value.failureReason),
			lastGoodAt: text(value.lastGoodAt),
			rows: count(value.rows),
			atLeast: count(value.atLeast),
			coversTo: text(value.coversTo),
			sources: Array.isArray(sources) ? sources.flatMap(parseSource) : [],
		},
	];
}

/** Every feed, problems first as the server sends them, or null when they could not be read. Never throws. */
export async function readFeeds(): Promise<Feed[] | null> {
	try {
		const response = await fetch(apiUrl('/api/admin/feeds'), { credentials: 'include', cache: 'no-store' });
		const body: unknown = response.ok ? await response.json() : null;
		if (!isRecord(body) || body.ok !== true || !Array.isArray(body.feeds)) return null;
		return body.feeds.flatMap(parseFeed);
	} catch {
		return null;
	}
}

/** "OK", "Failing since Dec 29: BLS did not answer", "Not running since Dec 28", "No report yet". */
export function stateText(feed: Feed, now: Date = new Date()): string {
	switch (feed.state) {
		case 'failing':
			return `Failing since ${lastWroteText(feed.failingSince, now)}${feed.failureReason === null ? '' : `: ${feed.failureReason}`}`;
		case 'stopped':
			return `Not running since ${lastWroteText(feed.reportedAt, now)}`;
		case 'unread':
			return `No reading since ${lastWroteText(feed.lastGoodAt, now)}`;
		case 'waiting':
			return feed.reportedAt === null ? 'No report yet' : 'No reading yet';
		case 'ok':
			return 'OK';
	}
}

const TIME = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

/** "Today, 1:00 PM" or "Dec 28, 1:30 PM", in the viewer's zone; a dash with no reading. */
export function readingText(iso: string | null, now: Date = new Date()): string {
	if (iso === null || Number.isNaN(Date.parse(iso))) return '–';
	const at = new Date(iso);
	const day = at.toDateString() === now.toDateString() ? 'Today' : lastWroteText(iso, now);
	return `${day}, ${TIME.format(at)}`;
}

/** "314 (at least 52)". */
export function rowsText(feed: Feed): string {
	if (feed.rows === null) return '–';
	return feed.atLeast === null ? `${feed.rows}` : `${feed.rows} (at least ${feed.atLeast})`;
}

/** "Dec 25" for a calendar date, "Dec 25, 2025" in another year. The date itself never shifts by zone. */
export function dayText(day: string | null, now: Date = new Date()): string {
	const at = day === null ? null : new Date(`${day}T00:00:00Z`);
	if (day === null || at === null || Number.isNaN(at.getTime())) return '–';
	const year = Number(day.slice(0, 4)) === now.getFullYear() ? {} : { year: 'numeric' as const };
	return at.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...year });
}

export const AUDIENCE: Record<FeedSource['audience'], string> = {
	all: 'All readers',
	admin: 'Only you',
	unsettled: 'Not settled. Settle before other readers',
};

const PROBLEMS: readonly FeedState[] = ['failing', 'stopped', 'unread'];

/** Home's line, or null when no feed has a problem. */
export function feedsProblem(feeds: readonly Feed[], now: Date = new Date()): string | null {
	const bad = feeds.filter((feed) => PROBLEMS.includes(feed.state));
	const [first] = bad;
	if (first === undefined) return null;
	if (bad.length > 1) return `${bad.length} feeds have a problem: ${bad.map((feed) => feed.name).join(', ')}`;
	if (first.state === 'unread') return `${first.name} feed has not read its source since ${lastWroteText(first.lastGoodAt, now)}`;
	return first.state === 'failing'
		? `${first.name} feed has been failing since ${lastWroteText(first.failingSince, now)}`
		: `${first.name} feed has not run since ${lastWroteText(first.reportedAt, now)}`;
}
