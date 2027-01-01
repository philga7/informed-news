import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { replaceState } from '$app/navigation';
import { page } from '$app/state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { entryLabelChip, type EntryLabel } from './entryLabels';
import StoryPage from '../../routes/shell/story/[id]/+page.svelte';
import StoryTimeline, { entryWhen, shortZoneName } from './StoryTimeline.svelte';
import { FIT_OPEN_MS, WRITE_GAP_MS } from './timelineClear';

vi.mock('$app/navigation', () => ({ goto: vi.fn(), replaceState: vi.fn() }));

const NOW = new Date('2026-11-26T15:00:00.000Z');
const DOT = '\u00B7';
const HOME = '\u2190 Home';
const CAUGHT_UP = '\u2713 Caught up.';
const STORY_ID = 'story-1';

const signedIn = { ok: true, user: null, admin: true };
const signedOut = { ok: false, error: 'Unauthorized' };

const overviewReady = {
	ok: true,
	keysOn: true,
	signedIn: true,
	version: 'test',
	refresh: {
		running: false,
		last: {
			ok: true,
			startedAt: '2026-11-26T14:00:00.000Z',
			completedAt: '2026-11-26T14:05:00.000Z',
			error: null,
		},
	},
};

type Precision = 'time' | 'day';
type StoryStatus = 'developing' | 'active' | 'stalled' | 'waiting' | 'closed';
type StoryRole = 'hub' | 'branch';

type FixtureEntry = {
	id: string;
	occurredAt: string;
	occurredUntil: string | null;
	precision: Precision;
	label: EntryLabel;
	headline: string;
	body: string | null;
	changes: string[];
	citations: { outlet: string; url: string | null }[];
	tags: { slug: string; name: string }[];
	artifacts?: unknown;
};

type FixtureTimeline = {
	closedAt?: string;
	id: string;
	role: StoryRole;
	status: StoryStatus;
	title: string;
	nowSummary: string | null;
	nowUpdatedAt: string | null;
	cadence: string | null;
	hubId: string | null;
	hubTitle: string | null;
	categories: { id: string; name: string }[];
	private: boolean;
	hasAccount: boolean;
	followState: 'follow' | 'hide' | null;
	readUpTo: string | null;
	lastOpenedAt: string | null;
	unchangedNote: string | null;
	earlierSummary: string | null;
	entries: FixtureEntry[];
};

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;
let scrolled: HTMLElement[] = [];
const originalScroll = HTMLElement.prototype.scrollIntoView;

function localTime(iso: string): string {
	return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function readerMonthDay(iso: string): string {
	const date = new Date(iso);
	const showYear = date.getFullYear() !== new Date().getFullYear();
	return date.toLocaleDateString(undefined, {
		month: 'short',
		day: 'numeric',
		...(showYear ? { year: 'numeric' } : {}),
	});
}

function utcMonthDay(iso: string): string {
	const date = new Date(iso);
	const showYear = date.getUTCFullYear() !== new Date().getUTCFullYear();
	return date.toLocaleDateString(undefined, {
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC',
		...(showYear ? { year: 'numeric' } : {}),
	});
}

/** Date column in the reader's zone, as the mockup draws it: "Thu Nov 26". */
function readerDateColumn(iso: string): string {
	const date = new Date(iso);
	const weekday = date.toLocaleDateString(undefined, { weekday: 'short' });
	return `${weekday} ${readerMonthDay(iso)}`;
}

/** Local clock with the short zone name: "9:10 AM ET". */
function zonedClock(iso: string): string {
	const zone = shortZoneName(new Date(iso));
	return zone === null ? localTime(iso) : `${localTime(iso)} ${zone}`;
}

/** The "you last opened this story" divider's time: weekday, clock, zone. */
function openedText(iso: string): string {
	const weekday = new Date(iso).toLocaleDateString(undefined, { weekday: 'short' });
	return `${weekday} ${zonedClock(iso)}`;
}

function entry(partial: Partial<FixtureEntry> & Pick<FixtureEntry, 'id'>): FixtureEntry {
	return {
		occurredAt: '2026-11-26T14:10:00.000Z',
		occurredUntil: null,
		precision: 'time',
		label: 'reported',
		headline: partial.id,
		body: null,
		changes: [],
		citations: [],
		tags: [],
		...partial,
	};
}

function timeline(partial: Partial<FixtureTimeline> = {}): FixtureTimeline {
	return {
		id: STORY_ID,
		role: 'hub',
		status: 'developing',
		title: 'Iran talks',
		nowSummary: null,
		nowUpdatedAt: '2026-11-26T14:40:00.000Z',
		cadence: null,
		hubId: null,
		hubTitle: null,
		categories: [],
		private: false,
		hasAccount: true,
		followState: null,
		readUpTo: null,
		lastOpenedAt: null,
		unchangedNote: null,
		earlierSummary: null,
		entries: [],
		...partial,
	};
}

function setPage(id: string, query = ''): void {
	(page.params as { id?: string }).id = id;
	const suffix = query === '' ? '' : query.startsWith('?') ? query : `?${query}`;
	page.url.href = `http://localhost/shell/story/${id}${suffix}`;
}

function install(handler: Parameters<typeof installBriefFetchMock>[0]): Mock {
	const mock = installBriefFetchMock(handler);
	active = mock;
	return mock;
}

function renderStory(
	data: FixtureTimeline,
	options: { query?: string; follow?: (method: string) => Response; marker?: (body: unknown) => Response } = {},
): Mock {
	const id = data.id;
	setPage(id, options.query ?? '');
	const mock = install(({ url, method, body }) => {
		if (url === '/api/me') return jsonResponse(200, signedIn);
		if (url === `/api/stories/${encodeURIComponent(id)}/timeline` && method === 'GET') {
			return jsonResponse(200, { ok: true, ...data });
		}
		if (url === '/api/brief/overview') return jsonResponse(200, overviewReady);
		if (url === `/api/stories/${encodeURIComponent(id)}/read-marker` && method === 'PUT') {
			if (options.marker) return options.marker(body);
			return jsonResponse(404, { ok: false, error: 'Story not found' });
		}
		if (url === `/api/stories/${encodeURIComponent(id)}/follow-state`) {
			if (options.follow) return options.follow(method);
			if (method === 'DELETE') return new Response(null, { status: 204 });
			return jsonResponse(200, { ok: true });
		}
		return jsonResponse(404, { ok: false, error: 'Story not found' });
	});
	render(StoryPage);
	return mock;
}

function entryEl(id: string): HTMLElement {
	const el = document.querySelector(`[data-entry-id="${id}"]`);
	if (!(el instanceof HTMLElement)) throw new Error(`missing entry ${id}`);
	return el;
}

function follows(earlier: HTMLElement, later: HTMLElement): void {
	expect(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
		Node.DOCUMENT_POSITION_FOLLOWING,
	);
}

function readMarkerCalls(mock: Mock): Mock['calls'] {
	return mock.calls.filter((call) => call.url.includes('/read-marker'));
}

function markerInits(mock: Mock): Array<RequestInit | undefined> {
	return mock.fetchMock.mock.calls
		.filter((call) => String(call[0]).includes('/read-marker'))
		.map((call) => call[1]);
}

async function expectOpenedAtOnly(mock: Mock, id = STORY_ID): Promise<void> {
	await vi.waitFor(() => {
		expect(readMarkerCalls(mock)).toHaveLength(1);
	});
	expect(readMarkerCalls(mock)).toEqual([
		{
			url: `/api/stories/${id}/read-marker`,
			method: 'PUT',
			body: { openedAt: NOW.toISOString() },
			credentials: 'include',
		},
	]);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
	scrolled = [];
	HTMLElement.prototype.scrollIntoView = function scrollIntoView(this: HTMLElement) {
		scrolled.push(this);
	};
	setPage(STORY_ID);
});

afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
	HTMLElement.prototype.scrollIntoView = originalScroll;
	vi.useRealTimers();
	setPage(STORY_ID);
});

describe('entry label map', () => {
	it('names the eight stored labels and their tones', () => {
		const rows: { label: EntryLabel; text: string; tone: 'green' | 'neutral' | 'amber' }[] = [
			{ label: 'official_ruling', text: 'OFFICIAL RULING', tone: 'green' },
			{ label: 'official', text: 'OFFICIAL', tone: 'green' },
			{ label: 'on_record', text: 'ON RECORD', tone: 'green' },
			{ label: 'reported', text: 'REPORTED', tone: 'neutral' },
			{ label: 'working', text: 'WORKING', tone: 'amber' },
			{ label: 'single_outlet', text: 'SINGLE OUTLET', tone: 'amber' },
			{ label: 'claim_no_new_evidence', text: `CLAIM ${DOT} NO NEW EVIDENCE`, tone: 'amber' },
			{ label: 'claim_no_evidence_shown', text: `CLAIM ${DOT} NO EVIDENCE SHOWN`, tone: 'amber' },
		];
		for (const row of rows) {
			expect(entryLabelChip(row.label)).toEqual({ text: row.text, tone: row.tone });
		}
		expect(rows.filter((row) => row.text.includes(DOT)).map((row) => row.label)).toEqual([
			'claim_no_new_evidence',
			'claim_no_evidence_shown',
		]);
	});
});

describe('label explainer and Report link (NEWS-461)', () => {
	it('opens the explainer from the entry chip and links the label row', async () => {
		renderStory(
			timeline({
				entries: [
					entry({
						id: 'n1',
						label: 'single_outlet',
						citations: [{ outlet: 'KAN', url: 'https://kan.example/a' }],
					}),
				],
			}),
		);
		await screen.findByRole('heading', { name: 'Iran talks' });
		const chip = within(entryEl('n1')).getByRole('button', { name: /SINGLE OUTLET/ });
		await fireEvent.click(chip);
		expect(within(entryEl('n1')).getByText('This update: 1 source.')).toBeVisible();
		expect(within(entryEl('n1')).getByRole('link', { name: /How labels are set/ })).toHaveAttribute(
			'href',
			'/how-it-works#label-single_outlet',
		);
		await fireEvent.keyDown(document, { key: 'Escape' });
		expect(chip).toHaveAttribute('aria-expanded', 'false');
	});

	it('gives each entry a Report mailto with the story and entry ids', async () => {
		renderStory(timeline({ entries: [entry({ id: 'n1' }), entry({ id: 'n2' })] }));
		await screen.findByRole('heading', { name: 'Iran talks' });
		const link = within(entryEl('n2')).getByRole('link', { name: 'Report' });
		const href = link.getAttribute('href') ?? '';
		expect(href.startsWith('mailto:informednewsbugs+informedcrewbot@mail.grokbot.com?subject=')).toBe(true);
		const subject = decodeURIComponent(href.split('subject=')[1]);
		expect(subject).toContain(STORY_ID);
		expect(subject).toContain('n2');
	});
});

describe('entry date column (NEWS-298)', () => {
	const now = new Date('2026-11-30T15:00:00.000Z');

	it('shows weekday and date, then local time with a short zone name, in the reader zone', () => {
		const item = { occurredAt: '2026-11-13T02:00:00.000Z', precision: 'time' as const };
		expect(entryWhen(item, { now, timeZone: 'America/New_York', locale: 'en-US' })).toEqual({
			date: 'Thu Nov 12',
			clock: '9:00 PM ET',
		});
		expect(entryWhen(item, { now, timeZone: 'America/Los_Angeles', locale: 'en-US' })).toEqual({
			date: 'Thu Nov 12',
			clock: '6:00 PM PT',
		});
	});

	it('falls back to a short zone name and never shows a long generic one', () => {
		const item = { occurredAt: '2026-11-13T02:00:00.000Z', precision: 'time' as const };
		const london = entryWhen(item, { now, timeZone: 'Europe/London', locale: 'en-US' });
		expect(london).toEqual({ date: 'Fri Nov 13', clock: '2:00 AM GMT' });
		expect(london.clock).not.toContain('United Kingdom');
		expect(entryWhen(item, { now, timeZone: 'UTC', locale: 'en-US' })).toEqual({
			date: 'Fri Nov 13',
			clock: '2:00 AM UTC',
		});
		const summer = entryWhen(
			{ occurredAt: '2026-07-01T12:00:00.000Z', precision: 'time' },
			{ now, timeZone: 'Europe/Paris', locale: 'en-US' },
		);
		expect(summer.clock).toBe('2:00 PM GMT+2');
	});

	it('adds the year only when it is not the current year in that zone', () => {
		const lastYear = { occurredAt: '2025-12-31T23:30:00.000Z', precision: 'time' as const };
		expect(entryWhen(lastYear, { now, timeZone: 'America/New_York', locale: 'en-US' }).date).toBe(
			'Wed Dec 31, 2025',
		);
		// Still 2025 in UTC, but already 2026 in Tokyo, which is the current year there.
		expect(entryWhen(lastYear, { now, timeZone: 'Asia/Tokyo', locale: 'en-US' }).date).toBe('Thu Jan 1');
	});

	it('keeps a day-precision entry on its UTC date with no clock, whatever the reader zone', () => {
		const day = { occurredAt: '2026-11-04T00:30:00.000Z', precision: 'day' as const };
		expect(entryWhen(day, { now, timeZone: 'America/Los_Angeles', locale: 'en-US' })).toEqual({
			date: 'Wed Nov 4',
			clock: null,
		});
		expect(
			entryWhen({ occurredAt: '2024-03-04T00:00:00.000Z', precision: 'day' }, { now, locale: 'en-US' }),
		).toEqual({ date: 'Mon Mar 4, 2024', clock: null });
	});
});

describe('Story timeline layout (NEWS-298)', () => {
	it('boxes the timeline under its heading and marks new entries for the blue bar', async () => {
		const opened = '2026-11-25T18:30:00.000Z';
		renderStory(
			timeline({
				readUpTo: '2026-11-26T12:00:00.000Z',
				lastOpenedAt: opened,
				entries: [
					entry({
						id: 'n1',
						occurredAt: '2026-11-26T14:10:00.000Z',
						citations: [
							{ outlet: 'Reuters', url: 'https://reuters.example/a' },
							{ outlet: 'Pool report', url: null },
						],
						tags: [{ slug: 'knesset', name: 'Knesset' }],
					}),
					entry({ id: 'old', occurredAt: '2026-11-20T12:00:00.000Z' }),
				],
			}),
		);

		expect(await screen.findByRole('heading', { name: 'Iran talks' })).toBeVisible();
		const card = screen.getByRole('region', { name: `Timeline ${DOT} newest first` });
		expect(within(card).getByRole('heading', { level: 3 })).toHaveTextContent(`Timeline ${DOT} newest first`);
		expect(card).toContainElement(entryEl('n1'));
		expect(card).toContainElement(entryEl('old'));
		expect(screen.getByRole('heading', { name: 'Iran talks' }).closest('section.timeline')).toBeNull();

		expect(entryEl('n1')).toHaveAttribute('data-new', 'true');
		expect(entryEl('old')).not.toHaveAttribute('data-new');

		const n1 = entryEl('n1');
		const chips = n1.querySelector('.chips');
		expect(Array.from(chips?.children ?? []).map((el) => el.textContent?.trim())).toEqual([
			'NEW',
			'REPORTED \u25BE',
			'#knesset',
		]);
		const link = within(n1).getByRole('link', { name: 'Reuters' });
		expect(link).toHaveTextContent('Reuters\u2197');
		expect(link.querySelector('[aria-hidden="true"]')?.textContent).toBe('\u2197');
		expect(within(n1).getByText('Pool report')).not.toHaveTextContent('\u2197');

		const divider = screen.getByText(`you last opened this story ${DOT} ${openedText(opened)}`);
		expect(card).toContainElement(divider);
		follows(entryEl('n1'), divider);
		follows(divider, entryEl('old'));
	});
});

describe('artifacts on a timeline entry (NEWS-515)', () => {
	const record = {
		id: 'a1', type: 'report', title: 'Verification and monitoring in Iran', issuer: 'IAEA',
		url: 'https://iaea.example/1', date: '2025-05-31', reference: 'GOV/2025/24',
	};

	it('puts records before the news outlets, by reference or title, and a removed one as text', async () => {
		renderStory(
			timeline({
				entries: [
					entry({
						id: 'e1',
						citations: [{ outlet: 'Reuters', url: 'https://reuters.example/a' }],
						artifacts: [
							record,
							{ ...record, id: 'a2', type: 'ruling', reference: null, title: 'Opinion', url: 'https://court.example/2' },
							{ id: 'a3', removed: { text: 'Removed on 2026-12-26: withdrawn' } },
							{ ...record, id: 'a4', url: 'javascript:alert(1)' },
						],
					}),
				],
			}),
		);
		await screen.findByRole('heading', { name: 'Iran talks' });
		const cites = entryEl('e1').querySelector('.cites');
		expect(Array.from(cites?.children ?? []).map((el) => el.textContent?.trim())).toEqual([
			'Report GOV/2025/24\u2197',
			'Ruling Opinion\u2197',
			'Artifact: Removed on 2026-12-26: withdrawn',
			'Reuters\u2197',
		]);
		expect(within(entryEl('e1')).getByRole('link', { name: /GOV\/2025\/24/ })).toHaveAttribute('href', 'https://iaea.example/1');
		await fireEvent.click(within(entryEl('e1')).getByRole('button', { name: /REPORTED/ }));
		expect(within(entryEl('e1')).getByText('This update: 3 sources.')).toBeVisible();
	});

	it('an entry that rests on one record alone still counts it', async () => {
		renderStory(timeline({ entries: [entry({ id: 'e1', artifacts: [record] })] }));
		await screen.findByRole('heading', { name: 'Iran talks' });
		await fireEvent.click(within(entryEl('e1')).getByRole('button', { name: /REPORTED/ }));
		expect(within(entryEl('e1')).getByText('This update: 1 source.')).toBeVisible();
	});
});

describe('Story timeline page', () => {
	it('shows the facts line without cadence or a last open, and the story header', async () => {
		const updated = '2026-11-26T14:40:00.000Z';
		const newest = '2026-11-26T14:10:00.000Z';
		const oldest = '2024-06-15T18:00:00.000Z';
		const since = readerMonthDay(oldest);
		expect(since).toContain('2024');
		const mock = renderStory(
			timeline({
				nowSummary: 'Envoy is in Muscat',
				nowUpdatedAt: updated,
				cadence: null,
				lastOpenedAt: null,
				categories: [{ id: 'cat-1', name: 'Should Not Show Category' }],
				entries: [
					entry({
						id: 'e-new',
						occurredAt: newest,
						occurredUntil: 'UNTIL-HIDDEN',
						headline: 'Envoy lands',
						body: 'The envoy landed.',
						changes: ['SHOULD-NOT-LIST'],
						label: 'reported',
						citations: [
							{ outlet: 'Reuters', url: 'https://reuters.example/a' },
							{ outlet: 'Pool report', url: null },
							{ outlet: 'Script', url: 'javascript:alert(1)' },
						],
						tags: [{ slug: 'ceasefire', name: 'Ceasefire Desk' }],
					}),
					entry({
						id: 'e-old',
						occurredAt: oldest,
						precision: 'time',
						headline: 'Talks proposed',
					}),
				],
			}),
		);

		expect(await screen.findByRole('heading', { name: 'Iran talks' })).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Iran talks' })).not.toBeInTheDocument();
		expect(screen.queryByRole('link', { name: 'Iran talks' })).not.toBeInTheDocument();
		expect(document.title).toBe('Iran talks');

		const home = screen.getByRole('link', { name: 'Home' });
		expect(home).toHaveAttribute('href', '/shell');
		expect(home).not.toHaveAttribute('aria-current');
		expect(screen.getByRole('link', { name: 'Topics' })).toHaveAttribute('href', '/shell/topics');
		// NEWS-366: a story is read under Stories, so that tab is the lit one.
		const mainNav = within(screen.getByRole('navigation', { name: 'Main' }));
		expect(mainNav.getByRole('link', { name: 'Stories' })).toHaveAttribute('aria-current', 'page');
		expect(mainNav.getAllByRole('link').filter((l) => l.hasAttribute('aria-current'))).toHaveLength(1);
		expect(screen.getByRole('link', { name: HOME })).toHaveAttribute('href', '/shell');
		expect(screen.getByText('informed-news')).toBeVisible();
		expect(screen.getByText('Last fetch succeeded')).toBeVisible();
		expect(screen.getByRole('button', { name: 'Refresh' })).toBeVisible();

		expect(shortZoneName(new Date(updated))).not.toBeNull();
		const facts = `Updated ${zonedClock(updated)} ${DOT} 2 entries since ${since}`;
		expect(screen.getByText(facts)).toBeVisible();
		expect(screen.getByText(facts).textContent).not.toContain('you last opened');
		// The category shows only in the breadcrumb, as a link to Stories (NEWS-341).
		expect(screen.getByText('Should Not Show Category').closest('nav')).toHaveAttribute('aria-label', 'Breadcrumb');

		expect(screen.getByText('Developing')).toBeVisible();
		expect(screen.queryByText('Branch')).not.toBeInTheDocument();
		expect(screen.queryByText('Private')).not.toBeInTheDocument();
		expect(screen.getByText('NOW')).toBeVisible();
		expect(screen.queryByRole('button', { name: 'NOW' })).not.toBeInTheDocument();
		expect(screen.getByText('Envoy is in Muscat')).toBeVisible();
		expect(screen.getByText(`Timeline ${DOT} newest first`)).toBeVisible();

		const landed = entryEl('e-new');
		const landedWhen = landed.querySelector('time');
		expect(landedWhen).toHaveAttribute('datetime', newest);
		expect(landedWhen?.querySelector('.date')?.textContent).toBe(readerDateColumn(newest));
		expect(landedWhen?.querySelector('.clock')?.textContent).toBe(zonedClock(newest));
		expect(landed).not.toHaveTextContent('ago');
		expect(landed).toHaveTextContent('REPORTED');
		expect(landed).toHaveTextContent('#ceasefire');
		expect(landed).not.toHaveTextContent('Ceasefire Desk');
		expect(landed).toHaveTextContent('The envoy landed.');
		expect(landed).not.toHaveTextContent('SHOULD-NOT-LIST');
		expect(landed).not.toHaveTextContent('UNTIL-HIDDEN');
		expect(within(landed).getByRole('link', { name: 'Reuters' })).toHaveAttribute(
			'href',
			'https://reuters.example/a',
		);
		expect(within(landed).getByText('Pool report')).toBeVisible();
		expect(within(landed).queryByRole('link', { name: 'Pool report' })).not.toBeInTheDocument();
		expect(within(landed).getByText('Script')).toBeVisible();
		expect(within(landed).queryByRole('link', { name: 'Script' })).not.toBeInTheDocument();

		expect(screen.queryByText(/What changed/i)).not.toBeInTheDocument();
		expect(screen.queryByText(/Showing/)).not.toBeInTheDocument();
		expect(screen.queryByText(/Telegram/i)).not.toBeInTheDocument();
		expect(screen.queryByText(/cleared/)).not.toBeInTheDocument();

		await expectOpenedAtOnly(mock);
		// The shared header reads its own update times and the overview (NEWS-340, NEWS-345); the page's reads are these.
		expect(mock.calls.filter((call) => call.url === '/api/brief/overview')).toHaveLength(1);
		expect(mock.calls.filter((call) => !call.url.includes('/read-marker') && call.url !== '/api/dashboard/updates' && call.url !== '/api/brief/overview')).toEqual([
			{ url: '/api/me', method: 'GET', body: undefined, credentials: 'include' },
			{
				url: '/api/stories/story-1/timeline',
				method: 'GET',
				body: undefined,
				credentials: 'include',
			},
			{
				url: '/api/stories/story-1/rail',
				method: 'GET',
				body: undefined,
				credentials: 'include',
			},
		]);
	});

	it('shows a day-precision entry as a UTC date, with no clock and no relative age', async () => {
		const day = '2024-03-04T00:30:00.000Z';
		const timed = '2026-11-26T14:00:00.000Z';
		const utc = utcMonthDay(day);
		expect(utc).toContain('2024');
		renderStory(
			timeline({
				status: 'waiting',
				nowSummary: null,
				entries: [
					entry({ id: 'timed', occurredAt: timed, headline: 'Timed row', precision: 'time' }),
					entry({ id: 'day', occurredAt: day, headline: 'Day row', precision: 'day', label: 'official' }),
				],
			}),
		);

		expect(await screen.findByRole('heading', { name: 'Iran talks' })).toBeVisible();
		expect(screen.queryByText('NOW')).not.toBeInTheDocument();
		expect(screen.getByText('Waiting')).toBeVisible();

		const facts = screen.getByText(/entries since/);
		expect(facts).toHaveTextContent(`2 entries since ${utc}`);
		expect(facts.textContent?.endsWith(`2 entries since ${utc}`)).toBe(true);

		const dayRow = entryEl('day');
		const utcWeekday = new Date(day).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
		expect(dayRow.querySelector('.date')?.textContent).toBe(`${utcWeekday} ${utc}`);
		expect(dayRow.querySelector('.clock')).toBeNull();
		expect(dayRow.querySelector('time')).toHaveAttribute('datetime', '2024-03-04');
		expect(dayRow).toHaveTextContent('OFFICIAL');
		expect(dayRow).not.toHaveTextContent('ago');
		expect(dayRow).not.toHaveTextContent(localTime(day));
		expect(entryEl('timed').querySelector('.clock')?.textContent).toBe(zonedClock(timed));
		expect(entryEl('timed')).not.toHaveTextContent('ago');
	});

	it('names a removed hub as plain text with no link, date or reason for a reader (NEWS-337)', async () => {
		renderStory(
			timeline({
				role: 'branch',
				title: 'Ceasefire annex',
				hubId: 'hub-9',
				hubTitle: 'The hub',
				hubLink: false,
				entries: [entry({ id: 'only', occurredAt: '2026-11-01T16:00:00.000Z', headline: 'Annex note' })],
			} as never),
		);
		expect(await screen.findByRole('heading', { name: 'Ceasefire annex' })).toBeVisible();
		const part = screen.getByText(/part of/);
		expect(part).toHaveTextContent('part of The hub');
		expect(screen.queryByRole('link', { name: 'The hub' })).toBeNull();
		expect(part.textContent).not.toMatch(/Removed|20\d\d/);
	});

	it('shows the operator the removal line above a removed story and a removed entry (NEWS-338)', async () => {
		renderStory(
			timeline({
				title: 'Gone story',
				removed: { at: '2026-12-02T15:00:00.000Z', reason: 'wrong story', text: 'Removed on 2026-12-02: wrong story' },
				entries: [
					entry({ id: 'e1', headline: 'Gone entry', removed: { at: '2026-12-02T15:00:00.000Z', reason: 'dupe', text: 'Removed on 2026-12-02: dupe' } } as never),
					entry({ id: 'e2', headline: 'Live entry' }),
				],
			} as never),
		);
		const heading = await screen.findByRole('heading', { name: 'Gone story' });
		const storyMark = screen.getByText('Removed on 2026-12-02: wrong story');
		expect(storyMark.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		const gone = entryEl('e1');
		const entryMark = within(gone).getByText('Removed on 2026-12-02: dupe');
		expect(entryMark.compareDocumentPosition(within(gone).getByText('Gone entry')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(entryEl('e2').textContent).not.toContain('Removed on');
	});

	it('draws no removal line for a reader\'s live story (NEWS-338)', async () => {
		renderStory(timeline({ title: 'Live story', entries: [entry({ id: 'e2', headline: 'Live entry' })] }));
		await screen.findByRole('heading', { name: 'Live story' });
		expect(document.body.textContent).not.toContain('Removed on');
	});

	it('links a branch to the hub it is part of and keeps every facts segment', async () => {
		const updated = '2026-11-26T14:40:00.000Z';
		const opened = '2026-11-25T18:30:00.000Z';
		const oldest = '2026-11-01T16:00:00.000Z';
		const since = readerMonthDay(oldest);
		expect(since).not.toContain('2026');
		renderStory(
			timeline({
				role: 'branch',
				status: 'stalled',
				title: 'Ceasefire annex',
				hubId: 'hub-9',
				hubTitle: 'The hub',
				cadence: 'When something happens',
				nowUpdatedAt: updated,
				lastOpenedAt: opened,
				entries: [entry({ id: 'only', occurredAt: oldest, headline: 'Annex note' })],
			}),
		);

		expect(await screen.findByRole('heading', { name: 'Ceasefire annex' })).toBeVisible();
		expect(screen.getByText('Stalled')).toBeVisible();
		expect(screen.getByText('Branch')).toBeVisible();
		const hub = screen.getByRole('link', { name: 'The hub' });
		expect(hub).toHaveAttribute('href', '/shell/story/hub-9');
		expect(hub.textContent).toBe('The hub');
		expect(hub.parentElement?.textContent).toContain('part of');
		expect(hub.textContent).not.toContain('part of');

		const facts = `Updated ${zonedClock(updated)} ${DOT} When something happens ${DOT} 1 entry since ${since} ${DOT} you last opened ${openedText(opened)}`;
		expect(screen.getByText(facts)).toBeVisible();
	});

	it('marks a private story Private', async () => {
		renderStory(timeline({ private: true, status: 'active', title: 'Owner memo' }));

		expect(await screen.findByRole('heading', { name: 'Owner memo' })).toBeVisible();
		expect(screen.getByText('Active')).toBeVisible();
		expect(screen.getByText('Private')).toBeVisible();
	});

	it('shows Write for the owner who may write, and the correction lines on both entries (NEWS-343)', async () => {
		renderStory(
			timeline({
				private: true,
				writable: true,
				entries: [
					{ ...entry({ id: 'fix', headline: 'Fixed' }), corrects: 'old' },
					{ ...entry({ id: 'old', occurredAt: '2026-11-26T10:00:00.000Z', headline: 'Original' }), correctedBy: 'fix' },
				],
			} as unknown as Partial<FixtureTimeline>),
		);
		expect(await screen.findByRole('link', { name: 'Write' })).toHaveAttribute('href', `/shell/story/${STORY_ID}/write`);
		expect(screen.getByText('Corrects: Original')).toBeVisible();
		expect(screen.getByText('Corrected by a later entry')).toBeVisible();
	});

	it('shows no Write link when the session may not write (NEWS-343)', async () => {
		renderStory(timeline({ private: true, writable: false } as Partial<FixtureTimeline>));
		expect(await screen.findByRole('heading', { name: 'Iran talks' })).toBeVisible();
		expect(screen.queryByRole('link', { name: 'Write' })).not.toBeInTheDocument();
	});

	it('shows a no-account story without Follow, Hide, NEW, a divider, or Caught up', async () => {
		const mock = renderStory(
			timeline({
				hasAccount: false,
				followState: 'hide',
				readUpTo: '2026-11-26T12:00:00.000Z',
				lastOpenedAt: '2026-11-25T18:30:00.000Z',
				entries: [
					entry({ id: 'newer', occurredAt: '2026-11-26T14:10:00.000Z', headline: 'Still visible' }),
				],
			}),
		);

		expect(await screen.findByRole('heading', { name: 'Iran talks' })).toBeVisible();
		expect(screen.getByText('Still visible')).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Following' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Unhide' })).not.toBeInTheDocument();
		expect(screen.queryByText('NEW')).not.toBeInTheDocument();
		expect(screen.queryByText(/you last opened this story/)).not.toBeInTheDocument();
		expect(screen.queryByText(CAUGHT_UP)).not.toBeInTheDocument();
		expect(screen.queryByText('Hidden')).not.toBeInTheDocument();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(readMarkerCalls(mock)).toEqual([]);
	});

	it('marks every entry NEW and shows no divider when readUpTo is null', async () => {
		const rows = [
			{ id: 'just', at: '2026-11-26T14:59:30.000Z', phrase: 'just now' },
			{ id: 'min', at: '2026-11-26T14:59:00.000Z', phrase: '1 min ago' },
			{ id: 'mins', at: '2026-11-26T14:01:00.000Z', phrase: '59 min ago' },
			{ id: 'hour', at: '2026-11-26T14:00:00.000Z', phrase: '1 h ago' },
			{ id: 'hours', at: '2026-11-26T12:00:00.000Z', phrase: '3 h ago' },
			{ id: 'day', at: '2026-11-25T15:00:00.000Z', phrase: '1 day ago' },
			{ id: 'days', at: '2026-11-23T15:00:00.000Z', phrase: '3 days ago' },
		];
		renderStory(
			timeline({
				readUpTo: null,
				hasAccount: true,
				entries: rows.map((row) => entry({ id: row.id, occurredAt: row.at, headline: `Row ${row.id}` })),
			}),
		);

		expect(await screen.findByRole('heading', { name: 'Iran talks' })).toBeVisible();
		for (const row of rows) {
			// No relative age: the date column shows the date and the local time only.
			expect(entryEl(row.id)).not.toHaveTextContent(row.phrase);
			expect(entryEl(row.id).querySelector('.clock')?.textContent).toBe(zonedClock(row.at));
		}
		const since = readerMonthDay(rows[rows.length - 1].at);
		expect(since).not.toContain('2026');
		const facts = screen.getByText(`7 entries since ${since}`, { exact: false });
		expect(facts.textContent).not.toContain('2026');
		expect(screen.getAllByText('NEW')).toHaveLength(rows.length);
		for (const row of rows) {
			expect(within(entryEl(row.id)).getByText('NEW')).toBeVisible();
		}
		expect(screen.queryByText(/you last opened this story/)).not.toBeInTheDocument();
		expect(screen.queryByText(CAUGHT_UP)).not.toBeInTheDocument();
	});

	it('says caught up when readUpTo covers the newest entry, with no chips and no divider', async () => {
		const newest = '2026-11-26T14:10:00.000Z';
		renderStory(
			timeline({
				readUpTo: newest,
				hasAccount: true,
				lastOpenedAt: null,
				entries: [
					entry({ id: 'newest', occurredAt: newest, headline: 'Newest row' }),
					entry({ id: 'older', occurredAt: '2026-11-20T12:00:00.000Z', headline: 'Older row' }),
				],
			}),
		);

		expect(await screen.findByText(CAUGHT_UP)).toBeVisible();
		expect(screen.queryByText('NEW')).not.toBeInTheDocument();
		expect(screen.queryByText('you last opened this story')).not.toBeInTheDocument();
		expect(screen.queryByText(/cleared/)).not.toBeInTheDocument();
		expect(entryEl('newest')).not.toHaveAttribute('data-highlight');
	});

	it('omits Caught up and the entries-since segment when the story has no entries', async () => {
		const updated = '2026-11-26T14:40:00.000Z';
		renderStory(
			timeline({
				entries: [],
				readUpTo: updated,
				hasAccount: true,
				cadence: 'Daily',
				nowUpdatedAt: updated,
				lastOpenedAt: '2026-11-25T18:30:00.000Z',
			}),
		);

		expect(await screen.findByRole('heading', { name: 'Iran talks' })).toBeVisible();
		expect(screen.queryByText(CAUGHT_UP)).not.toBeInTheDocument();
		expect(screen.queryByText(/entries since/)).not.toBeInTheDocument();
		expect(screen.getByText(new RegExp(`Updated ${zonedClock(updated).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))).toBeVisible();
		expect(screen.getByText(/Daily/)).toBeVisible();
	});

	it('puts NEW on the two newer entries and the divider under that block', async () => {
		const opened = '2026-11-25T18:30:00.000Z';
		renderStory(
			timeline({
				hasAccount: true,
				readUpTo: '2026-11-26T12:00:00.000Z',
				lastOpenedAt: opened,
				entries: [
					entry({ id: 'n1', occurredAt: '2026-11-26T14:00:00.000Z', headline: 'Newer one' }),
					entry({ id: 'n2', occurredAt: '2026-11-26T13:00:00.000Z', headline: 'Newer two' }),
					entry({ id: 'old', occurredAt: '2026-11-20T12:00:00.000Z', headline: 'Older one' }),
				],
			}),
		);

		expect(await findInTimeline('Newer one')).toBeVisible();
		const divider = screen.getByText(`you last opened this story ${DOT} ${openedText(opened)}`);
		follows(entryEl('n1'), entryEl('n2'));
		follows(entryEl('n2'), divider);
		follows(divider, entryEl('old'));
		expect(within(entryEl('n1')).getByText('NEW')).toBeVisible();
		expect(within(entryEl('n2')).getByText('NEW')).toBeVisible();
		expect(within(entryEl('old')).queryByText('NEW')).not.toBeInTheDocument();
		expect(screen.queryByText(CAUGHT_UP)).not.toBeInTheDocument();
		expect(screen.getAllByText('NEW')).toHaveLength(2);
	});

	it('ends the facts line and the divider with the same weekday, clock and zone text', async () => {
		const opened = '2026-11-25T18:30:00.000Z';
		renderStory(
			timeline({
				hasAccount: true,
				readUpTo: '2026-11-26T12:00:00.000Z',
				lastOpenedAt: opened,
				nowUpdatedAt: '2026-11-26T14:40:00.000Z',
				entries: [
					entry({ id: 'newer', occurredAt: '2026-11-26T14:00:00.000Z', headline: 'Newer row' }),
					entry({ id: 'older', occurredAt: '2026-11-20T12:00:00.000Z', headline: 'Older row' }),
				],
			}),
		);

		expect(await findInTimeline('Newer row')).toBeVisible();
		const divider = screen.getByText(/^you last opened this story/);
		const facts = screen.getByText(/^Updated .* you last opened /);
		const text = openedText(opened);
		expect(divider.textContent?.endsWith(text)).toBe(true);
		expect(facts.textContent?.endsWith(text)).toBe(true);
		const zone = shortZoneName(new Date(opened));
		expect(zone).not.toBeNull();
		expect(text.endsWith(` ${zone}`)).toBe(true);
	});

	it('draws no divider when no older entry is under the new block', async () => {
		renderStory(
			timeline({
				hasAccount: true,
				readUpTo: '2026-11-01T00:00:00.000Z',
				lastOpenedAt: null,
				entries: [
					entry({ id: 'a', occurredAt: '2026-11-26T14:00:00.000Z', headline: 'First new' }),
					entry({ id: 'b', occurredAt: '2026-11-26T13:00:00.000Z', headline: 'Second new' }),
				],
			}),
		);

		expect(await findInTimeline('Second new')).toBeVisible();
		follows(entryEl('a'), entryEl('b'));
		expect(screen.queryByText(/^you last opened this story/)).not.toBeInTheDocument();
		expect(screen.queryByText(CAUGHT_UP)).not.toBeInTheDocument();
	});

	it('shows each stored label on its entry', async () => {
		const rows: { label: EntryLabel; text: string }[] = [
			{ label: 'official_ruling', text: 'OFFICIAL RULING' },
			{ label: 'official', text: 'OFFICIAL' },
			{ label: 'on_record', text: 'ON RECORD' },
			{ label: 'reported', text: 'REPORTED' },
			{ label: 'working', text: 'WORKING' },
			{ label: 'single_outlet', text: 'SINGLE OUTLET' },
			{ label: 'claim_no_new_evidence', text: `CLAIM ${DOT} NO NEW EVIDENCE` },
			{ label: 'claim_no_evidence_shown', text: `CLAIM ${DOT} NO EVIDENCE SHOWN` },
		];
		renderStory(
			timeline({
				entries: rows.map((row, index) =>
					entry({
						id: row.label,
						label: row.label,
						headline: `Note ${index + 1}`,
						occurredAt: new Date(NOW.getTime() - index * 60_000).toISOString(),
					}),
				),
			}),
		);

		expect(await screen.findByText('OFFICIAL RULING')).toBeVisible();
		for (const row of rows) {
			expect(within(entryEl(row.label)).getByText(row.text)).toBeVisible();
		}
	});

	it('uses the body when it has text, otherwise the change list, and otherwise the headline only', async () => {
		renderStory(
			timeline({
				entries: [
					entry({
						id: 'with-body',
						headline: 'Body headline',
						body: 'A real sentence.',
						changes: ['Hidden change'],
					}),
					entry({
						id: 'with-changes',
						headline: 'Change headline',
						body: ' \n\t',
						changes: ['Talks paused', 'Border closed'],
					}),
					entry({
						id: 'headline-only',
						headline: 'Headline only',
						body: null,
						changes: [],
					}),
				],
			}),
		);

		expect(await screen.findByText('A real sentence.')).toBeVisible();
		expect(entryEl('with-body')).not.toHaveTextContent('Hidden change');
		const changes = within(entryEl('with-changes'));
		expect(changes.getByRole('list')).toBeVisible();
		expect(changes.getByText('Talks paused')).toBeVisible();
		expect(changes.getByText('Border closed')).toBeVisible();
		expect(within(entryEl('headline-only')).getByText('Headline only')).toBeVisible();
		expect(within(entryEl('headline-only')).queryByRole('list')).not.toBeInTheDocument();
	});

	it('stays on the page after Hide and shows Hidden and Unhide', async () => {
		const mock = renderStory(timeline({ followState: null, title: 'Iran talks' }));

		expect(await screen.findByRole('button', { name: 'Follow' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Hide' })).toBeVisible();
		await fireEvent.click(screen.getByRole('button', { name: 'Hide' }));

		expect(await screen.findByRole('button', { name: 'Unhide' })).toBeVisible();
		expect(screen.getByText('Hidden')).toBeVisible();
		expect(screen.getByRole('heading', { name: 'Iran talks' })).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Following' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
		expect(page.url.pathname).toBe('/shell/story/story-1');
		expect(mock.calls.filter((call) => call.url.endsWith('/timeline'))).toHaveLength(1);
		await expectOpenedAtOnly(mock);
		expect(mock.calls.filter((call) => call.url.endsWith('/follow-state'))).toEqual([
			{
				url: '/api/stories/story-1/follow-state',
				method: 'PUT',
				body: { state: 'hide' },
				credentials: 'include',
			},
		]);

		await fireEvent.click(screen.getByRole('button', { name: 'Unhide' }));
		expect(await screen.findByRole('button', { name: 'Follow' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Hide' })).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Unhide' })).not.toBeInTheDocument();
		expect(screen.queryByText('Hidden')).not.toBeInTheDocument();
		expect(mock.calls.filter((call) => call.url.endsWith('/follow-state'))).toEqual([
			{
				url: '/api/stories/story-1/follow-state',
				method: 'PUT',
				body: { state: 'hide' },
				credentials: 'include',
			},
			{
				url: '/api/stories/story-1/follow-state',
				method: 'DELETE',
				body: undefined,
				credentials: 'include',
			},
		]);
	});

	it('sends PUT follow and DELETE when Following is chosen', async () => {
		const mock = renderStory(timeline({ followState: null }));

		await screen.findByRole('button', { name: 'Follow' });
		await fireEvent.click(screen.getByRole('button', { name: 'Follow' }));
		expect(await screen.findByRole('button', { name: 'Following' })).toBeVisible();
		expect(mock.calls.filter((call) => call.url.endsWith('/follow-state'))).toEqual([
			{
				url: '/api/stories/story-1/follow-state',
				method: 'PUT',
				body: { state: 'follow' },
				credentials: 'include',
			},
		]);

		await fireEvent.click(screen.getByRole('button', { name: 'Following' }));
		expect(await screen.findByRole('button', { name: 'Follow' })).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Following' })).not.toBeInTheDocument();
		expect(mock.calls.filter((call) => call.url.endsWith('/follow-state'))).toEqual([
			{
				url: '/api/stories/story-1/follow-state',
				method: 'PUT',
				body: { state: 'follow' },
				credentials: 'include',
			},
			{
				url: '/api/stories/story-1/follow-state',
				method: 'DELETE',
				body: undefined,
				credentials: 'include',
			},
		]);
	});

	it('shows Hidden and Unhide for a story that loaded already hidden', async () => {
		const mock = renderStory(timeline({ followState: 'hide', title: 'Hidden memo' }));

		expect(await screen.findByRole('button', { name: 'Unhide' })).toBeVisible();
		expect(screen.getByText('Hidden')).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Unhide' }));
		expect(await screen.findByRole('button', { name: 'Follow' })).toBeVisible();
		expect(mock.calls.filter((call) => call.url.endsWith('/follow-state'))).toEqual([
			{
				url: '/api/stories/story-1/follow-state',
				method: 'DELETE',
				body: undefined,
				credentials: 'include',
			},
		]);
	});

	it('leaves Follow and Hide in place when Hide fails', async () => {
		renderStory(timeline(), {
			follow: () => jsonResponse(503, { ok: false, error: 'data unavailable' }),
		});

		await screen.findByRole('button', { name: 'Hide' });
		await fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
		await vi.waitFor(() =>
			expect(active?.calls.some((call) => call.url.endsWith('/follow-state') && call.method === 'PUT')).toBe(
				true,
			),
		);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(screen.getByRole('heading', { name: 'Iran talks' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Follow' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Hide' })).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Unhide' })).not.toBeInTheDocument();
		expect(screen.queryByText('Hidden')).not.toBeInTheDocument();
		expect(screen.queryByText('data unavailable')).not.toBeInTheDocument();
	});

	it('highlights the deep-linked entry and scrolls it into view', async () => {
		const mock = renderStory(
			timeline({
				entries: [
					entry({ id: 'e1', headline: 'First' }),
					entry({ id: 'e2', headline: 'Second', occurredAt: '2026-11-26T13:00:00.000Z' }),
				],
			}),
			{ query: '?entry=e2' },
		);

		expect(await screen.findByText('Second')).toBeVisible();
		expect(entryEl('e2')).toHaveAttribute('data-highlight', 'true');
		expect(entryEl('e1')).not.toHaveAttribute('data-highlight');
		expect(scrolled).toContain(entryEl('e2'));
		expect(scrolled).not.toContain(entryEl('e1'));
		await expectOpenedAtOnly(mock);
		expect(
			mock.calls.filter((call) => !call.url.includes('/read-marker')).every((call) => call.body === undefined),
		).toBe(true);
	});

	it('leaves an unknown entry id at the top with no error', async () => {
		renderStory(
			timeline({
				entries: [entry({ id: 'e1', headline: 'Only row' })],
			}),
			{ query: '?entry=missing' },
		);

		expect(await screen.findByText('Only row')).toBeVisible();
		expect(document.querySelector('[data-highlight]')).toBeNull();
		expect(scrolled).toEqual([]);
		expect(screen.queryByText(/not found/i)).not.toBeInTheDocument();
		expect(screen.queryByText('Story not found')).not.toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'Iran talks' })).toBeVisible();
	});

	it('shows Story not found and a home link on 404, with the Informed News title', async () => {
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/stories/story-1/timeline') {
				return jsonResponse(404, { ok: false, error: 'Story not found' });
			}
			return jsonResponse(200, overviewReady);
		});
		render(StoryPage);

		expect(await screen.findByText('Story not found')).toBeVisible();
		expect(screen.getByRole('link', { name: HOME })).toHaveAttribute('href', '/shell');
		const home = screen.getByRole('link', { name: 'Home' });
		expect(home).toHaveAttribute('href', '/shell');
		expect(home).not.toHaveAttribute('aria-current');
		expect(screen.queryByRole('link', { name: 'Sign in to see this story' })).not.toBeInTheDocument();
		expect(screen.queryByText('data unavailable')).not.toBeInTheDocument();
		expect(document.title).toBe('Informed News');
		// The shared header reads the overview itself on mount (NEWS-345); these are the page's reads.
		expect(mock.calls.filter((call) => call.url !== '/api/dashboard/updates' && call.url !== '/api/brief/overview').map((call) => call.url)).toEqual(['/api/me', '/api/stories/story-1/timeline']);
	});

	it('shows the signed-out line and does not load the timeline', async () => {
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(401, signedOut);
			if (url.includes('/timeline')) {
				return jsonResponse(200, { ok: true, ...timeline({ title: 'Should Not Load' }) });
			}
			return jsonResponse(404, { ok: false });
		});
		render(StoryPage);

		const signIn = await screen.findByRole('link', { name: 'Sign in to see this story' });
		expect(signIn).toHaveAttribute('href', '/shell/sign-in?next=%2Fshell%2Fstory%2Fstory-1');
		expect(document.body.textContent ?? '').not.toMatch(/dashboard/i);
		expect(screen.queryByText('Should Not Load')).not.toBeInTheDocument();
		expect(screen.queryByText('Story not found')).not.toBeInTheDocument();
		expect(screen.queryByText('data unavailable')).not.toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/shell');
		expect(document.title).toBe('Informed News');
		// The shared header reads the overview itself on mount (NEWS-345); these are the page's reads.
		expect(mock.calls.filter((call) => call.url !== '/api/dashboard/updates' && call.url !== '/api/brief/overview')).toEqual([
			{ url: '/api/me', method: 'GET', body: undefined, credentials: 'include' },
		]);
	});

	it.each([
		[502, "This story can't be loaded right now."],
		[503, "This story can't be loaded right now."],
		[504, "This story can't be loaded right now."],
		[500, 'Something went wrong on our side'],
	])('a timeline %i shows "%s" (NEWS-462)', async (status, text) => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url.includes('/timeline')) return jsonResponse(status, { ok: false, error: 'data unavailable' });
			return jsonResponse(404, { ok: false });
		});
		render(StoryPage);

		expect(await screen.findByText(text)).toBeVisible();
		expect(screen.queryByText('data unavailable')).not.toBeInTheDocument();
		expect(screen.queryByText('Story not found')).not.toBeInTheDocument();
		expect(screen.queryByRole('link', { name: 'Sign in to see this story' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Try again now' })).toBeVisible();
		expect(document.title).toBe('Informed News');
	});

	it('the unreachable story page links home, and says the link is fine', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url.includes('/timeline')) return jsonResponse(503, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(StoryPage);
		expect(await screen.findByText("The news service isn't answering. The link is fine: try again shortly.")).toBeVisible();
		expect(screen.getByRole('link', { name: '← Home' })).toHaveAttribute('href', '/shell');
	});

	it('a body that is not a timeline says "went wrong on our side"; a throw says unreachable; offline says offline', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url.includes('/timeline')) return jsonResponse(200, { ok: true, title: 'Nope' });
			return jsonResponse(404, { ok: false });
		});
		render(StoryPage);
		expect(await screen.findByText('Something went wrong on our side')).toBeVisible();
		expect(screen.queryByText('Nope')).not.toBeInTheDocument();
		expect(document.title).toBe('Informed News');

		cleanup();
		active?.restore();
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url.includes('/timeline')) throw new Error('socket down');
			return jsonResponse(404, { ok: false });
		});
		render(StoryPage);
		expect(await screen.findByText("This story can't be loaded right now.")).toBeVisible();
		expect(screen.queryByText(/socket/)).not.toBeInTheDocument();

		cleanup();
		active?.restore();
		Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
		try {
			install(({ url }) => {
				if (url === '/api/me') throw new Error('offline');
				return jsonResponse(404, { ok: false });
			});
			render(StoryPage);
			expect(await screen.findByText("You're offline")).toBeVisible();
		} finally {
			Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
		}
	});

	it('404 is still "Story not found" and 401 still the sign-in link', async () => {
		install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url.includes('/timeline')) return jsonResponse(404, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(StoryPage);
		expect(await screen.findByText('Story not found')).toBeVisible();
		cleanup();
		active?.restore();
		install(({ url }) => (url === '/api/me' ? jsonResponse(401, { ok: false }) : jsonResponse(404, { ok: false })));
		render(StoryPage);
		expect(await screen.findByRole('link', { name: 'Sign in to see this story' })).toBeVisible();
	});

	it('Try again now reads the timeline again without flashing the skeleton, and the story comes back', async () => {
		let up = false;
		const mock = install(({ url }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === '/api/brief/overview') return up ? jsonResponse(200, overviewReady) : jsonResponse(503, { ok: false });
			if (url.includes('/timeline')) return up ? jsonResponse(200, { ok: true, ...timeline() }) : jsonResponse(503, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(StoryPage);
		await screen.findByText("This story can't be loaded right now.");
		up = true;
		await fireEvent.click(screen.getByRole('button', { name: 'Try again now' }));
		await vi.waitFor(() => expect(screen.queryByText("This story can't be loaded right now.")).toBeNull());
		expect(mock.calls.filter((call) => call.url.includes('/timeline')).length).toBeGreaterThanOrEqual(2);
		// The header's own read failed on mount, so the retry reads it again and Search comes back.
		await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Search' })).toBeVisible());
	});
});

const CLEARED_TWO = '\u2713 Caught up. The +2 is cleared.';
const NEWEST_AT = '2026-11-26T14:00:00.000Z';
const MID_AT = '2026-11-26T13:00:00.000Z';
const MARK_AT = '2026-11-26T12:00:00.000Z';

/**
 * NEWS-392: the read-place tests below run their timers on a fake clock, so the five-second
 * timer and the write gap are advanced, not waited out. A block opts in with fakeClockTimers().
 */
let timersFaked = false;

function fakeClockTimers(): void {
	beforeEach(() => {
		// Frames too: the gesture check runs in requestAnimationFrame, and a real frame may not
		// arrive while the fake clock steps. shouldAdvanceTime keeps the fake clock moving with
		// real time, so waits for a frame or a fetch still settle; wait() and withinMs() jump it.
		vi.useFakeTimers({
			toFake: ['Date', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
			shouldAdvanceTime: true,
		});
		vi.setSystemTime(NOW);
		timersFaked = true;
	});
	afterEach(async () => {
		// Unmount, then let any timer still pending run, as it would on a real clock between tests.
		cleanup();
		await vi.runOnlyPendingTimersAsync();
		timersFaked = false;
	});
}

/** Let `ms` pass: on the fake clock in an opted-in block, otherwise in real time. */
async function wait(ms: number): Promise<void> {
	if (timersFaked) {
		await vi.advanceTimersByTimeAsync(ms);
		return;
	}
	await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The assertion holds within `ms`. On the fake clock this steps time 50ms at a time and fails
 * once `ms` has passed, so "within 3 s" still means within 3 s, without waiting for it.
 */
async function withinMs(assertion: () => void, ms: number): Promise<void> {
	if (!timersFaked) {
		await vi.waitFor(assertion, { timeout: ms });
		return;
	}
	// Date is faked, so this measures the fake time that has really passed, real-time drift included.
	const start = Date.now();
	for (;;) {
		try {
			assertion();
			return;
		} catch (error) {
			if (Date.now() - start >= ms) throw error;
		}
		await vi.advanceTimersByTimeAsync(50);
	}
}

function installGeometry(
	bottoms: Map<string, number>,
	room: { scrollHeight: number; clientHeight: number; scrollTop: number },
): () => void {
	const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rectFor(
		this: HTMLElement,
	) {
		const bottom = this.dataset.entryId ? (bottoms.get(this.dataset.entryId) ?? 0) : 0;
		return {
			x: 0,
			y: 0,
			left: 0,
			right: 100,
			top: bottom - 24,
			bottom,
			width: 100,
			height: 24,
			toJSON() {
				return {};
			},
		} as DOMRect;
	});
	const roots = new Set<Element>([document.documentElement, document.body]);
	if (document.scrollingElement) roots.add(document.scrollingElement);
	const metrics = [...roots].flatMap((el) => [
		// Read at call time, so a test can change the page size after a list change.
		vi.spyOn(el, 'scrollHeight', 'get').mockImplementation(() => room.scrollHeight),
		vi.spyOn(el, 'clientHeight', 'get').mockImplementation(() => room.clientHeight),
		vi.spyOn(el, 'scrollTop', 'get').mockImplementation(() => room.scrollTop),
	]);
	return () => {
		rect.mockRestore();
		for (const spy of metrics) spy.mockRestore();
	};
}

async function wheel(): Promise<void> {
	await fireEvent(window, new WheelEvent('wheel', { deltaY: 600 }));
	await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
}

describe('Story timeline scroll clearing', () => {
	fakeClockTimers();

	const block = () =>
		timeline({
			hasAccount: true,
			readUpTo: MARK_AT,
			lastOpenedAt: '2026-11-25T18:30:00.000Z',
			entries: [
				entry({ id: 'n1', occurredAt: NEWEST_AT, headline: 'Newer one' }),
				entry({ id: 'n2', occurredAt: MID_AT, headline: 'Newer two' }),
				entry({ id: 'old', occurredAt: '2026-11-20T12:00:00.000Z', headline: 'Older one' }),
			],
		});

	it('sends readUpTo only after the oldest new bottom crosses, then shows the cleared count', async () => {
		const bottoms = new Map([
			['n1', 40],
			['n2', 800],
			['old', 2400],
		]);
		const restore = installGeometry(bottoms, { scrollHeight: 6000, clientHeight: 800, scrollTop: 0 });
		try {
			const loadedOpen = '2026-11-25T18:30:00.000Z';
			const responseOpen = '2030-05-05T08:15:00.000Z';
			const mock = renderStory(block(), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: responseOpen }),
			});
			expect(await findInTimeline('Newer two')).toBeVisible();
			await expectOpenedAtOnly(mock);
			expect(screen.getAllByText('NEW')).toHaveLength(2);
			expect(screen.getByText(`you last opened this story ${DOT} ${openedText(loadedOpen)}`)).toBeVisible();

			bottoms.set('n2', 120);
			await wheel();
			await wait(1200);
			expect(readMarkerCalls(mock)).toHaveLength(1);
			expect(screen.queryByText(CLEARED_TWO)).not.toBeInTheDocument();

			bottoms.set('n2', -8);
			await wheel();
			await vi.waitFor(() => expect(readMarkerCalls(mock)).toHaveLength(2));
			expect(readMarkerCalls(mock)[1]).toEqual({
				url: '/api/stories/story-1/read-marker',
				method: 'PUT',
				body: { readUpTo: NEWEST_AT },
				credentials: 'include',
			});
			expect(await screen.findByText(CLEARED_TWO)).toBeVisible();
			expect(screen.getAllByText('NEW')).toHaveLength(2);
			expect(screen.getByText(`you last opened this story ${DOT} ${openedText(loadedOpen)}`)).toBeVisible();
			expect(screen.queryByText(openedText(responseOpen), { exact: false })).not.toBeInTheDocument();
			expect(screen.queryByText(CAUGHT_UP)).not.toBeInTheDocument();
		} finally {
			restore();
		}
	});

	it('does not show the cleared sentence when the read marker write fails', async () => {
		const bottoms = new Map([
			['n1', 40],
			['n2', 800],
			['old', 2400],
		]);
		const restore = installGeometry(bottoms, { scrollHeight: 6000, clientHeight: 800, scrollTop: 0 });
		try {
			const mock = renderStory(block());
			expect(await findInTimeline('Newer one')).toBeVisible();
			await expectOpenedAtOnly(mock);
			bottoms.set('n2', -8);
			await wheel();
			await withinMs(() => expect(readMarkerCalls(mock)).toHaveLength(2), 3000);
			await wait(50);
			expect(screen.queryByText(/cleared/)).not.toBeInTheDocument();
			expect(screen.queryByText(CAUGHT_UP)).not.toBeInTheDocument();
			expect(screen.getAllByText('NEW')).toHaveLength(2);
		} finally {
			restore();
		}
	});

	it('flushes a pending readUpTo on pagehide with keepalive', async () => {
		const bottoms = new Map([
			['n1', 40],
			['n2', 800],
			['old', 2400],
		]);
		const restore = installGeometry(bottoms, { scrollHeight: 6000, clientHeight: 800, scrollTop: 0 });
		try {
			const mock = renderStory(block(), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await findInTimeline('Newer one')).toBeVisible();
			await expectOpenedAtOnly(mock);
			bottoms.set('n2', -8);
			await wheel();
			await fireEvent(window, new Event('pagehide'));
			await vi.waitFor(() => expect(readMarkerCalls(mock)).toHaveLength(2));
			const inits = mock.fetchMock.mock.calls
				.filter((call) => String(call[0]).includes('/read-marker'))
				.map((call) => call[1]);
			expect(inits[0]).toMatchObject({ keepalive: true, credentials: 'include', method: 'PUT' });
			expect(inits[1]).toMatchObject({ keepalive: true, credentials: 'include', method: 'PUT' });
			expect(JSON.parse(String(inits[1]?.body))).toEqual({ readUpTo: NEWEST_AT });
			expect(screen.queryByText(/cleared/)).not.toBeInTheDocument();
		} finally {
			restore();
		}
	});

	it('does not send readUpTo when a deep link already left the new block above the viewport', async () => {
		const bottoms = new Map([
			['n1', -200],
			['n2', -40],
			['old', 200],
		]);
		const restore = installGeometry(bottoms, { scrollHeight: 6000, clientHeight: 800, scrollTop: 1800 });
		try {
			const mock = renderStory(block(), { query: '?entry=old' });
			expect(await screen.findByText('Older one')).toBeVisible();
			expect(entryEl('old')).toHaveAttribute('data-highlight', 'true');
			await expectOpenedAtOnly(mock);
			bottoms.set('n2', -90);
			await wheel();
			await wait(1300);
			expect(readMarkerCalls(mock)).toHaveLength(1);
			expect(screen.queryByText(/cleared/)).not.toBeInTheDocument();
		} finally {
			restore();
		}
	});

	it('sends a queued clear when the reader leaves, and does not clear on open', async () => {
		const bottoms = new Map([
			['n1', 40],
			['n2', 800],
			['old', 2400],
		]);
		const restore = installGeometry(bottoms, { scrollHeight: 6000, clientHeight: 800, scrollTop: 0 });
		try {
			const opened = renderStory(block(), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: null, lastOpenedAt: null }),
			});
			expect(await findInTimeline('Newer one')).toBeVisible();
			await expectOpenedAtOnly(opened);
			cleanup();
			await wait(50);
			expect(readMarkerCalls(opened)).toHaveLength(1);
			expect(readMarkerCalls(opened).filter((call) => JSON.stringify(call.body).includes('readUpTo'))).toEqual([]);

			vi.setSystemTime(NOW);
			const leaving = renderStory(block(), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await findInTimeline('Newer one')).toBeVisible();
			await expectOpenedAtOnly(leaving);
			bottoms.set('n2', -8);
			await wheel();
			expect(readMarkerCalls(leaving)).toHaveLength(1);
			cleanup();
			await vi.waitFor(() => expect(readMarkerCalls(leaving)).toHaveLength(2));
			expect(readMarkerCalls(leaving).filter((call) => call.body && typeof call.body === 'object' && 'openedAt' in call.body)).toHaveLength(1);
			expect(readMarkerCalls(leaving)[1]).toEqual({
				url: '/api/stories/story-1/read-marker',
				method: 'PUT',
				body: { readUpTo: NEWEST_AT },
				credentials: 'include',
			});
			expect(markerInits(leaving)[1]).toMatchObject({ keepalive: true, method: 'PUT' });
			expect(markerInits(leaving).filter((init) => JSON.stringify(init?.body).includes('openedAt'))).toHaveLength(1);
		} finally {
			restore();
		}
	});

	it('sends readUpTo when the scroll event arrives after the gesture frame', async () => {
		const bottoms = new Map([
			['n1', 40],
			['n2', 480],
			['old', 2400],
		]);
		const restore = installGeometry(bottoms, { scrollHeight: 6000, clientHeight: 800, scrollTop: 0 });
		try {
			const mock = renderStory(block(), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await findInTimeline('Newer one')).toBeVisible();
			await expectOpenedAtOnly(mock);
			await fireEvent(window, new WheelEvent('wheel', { deltaY: 700 }));
			await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
			expect(readMarkerCalls(mock)).toHaveLength(1);
			bottoms.set('n2', 0);
			window.dispatchEvent(new Event('scroll'));
			await withinMs(() => expect(readMarkerCalls(mock)).toHaveLength(2), 3000);
			expect(readMarkerCalls(mock)[1]?.body).toEqual({ readUpTo: NEWEST_AT });
		} finally {
			restore();
		}
	});

	it('does not send readUpTo for a programmatic scroll after the reader has scrolled', async () => {
		const bottoms = new Map([
			['n1', 40],
			['n2', 500],
			['old', 2400],
		]);
		const restore = installGeometry(bottoms, { scrollHeight: 6000, clientHeight: 800, scrollTop: 0 });
		const jumpScroll = function jumpScroll(this: HTMLElement) {
			scrolled.push(this);
			window.dispatchEvent(new Event('scroll'));
		};
		try {
			const data = block();
			const mock = install(({ url, method }) => {
				if (url === `/api/stories/${STORY_ID}/read-marker` && method === 'PUT') {
					return jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null });
				}
				return jsonResponse(404, { ok: false });
			});
			const view = render(StoryTimeline, { props: { timeline: data, highlightId: null } });
			expect(await findInTimeline('Newer one')).toBeVisible();
			await expectOpenedAtOnly(mock);
			await fireEvent(window, new WheelEvent('wheel', { deltaY: 600 }));
			HTMLElement.prototype.scrollIntoView = jumpScroll;
			bottoms.set('n2', -30);
			await view.rerender({ highlightId: 'old' });
			expect(scrolled).toContain(entryEl('old'));
			await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
			await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
			window.dispatchEvent(new Event('scroll'));
			await wait(1200);
			expect(readMarkerCalls(mock)).toHaveLength(1);

			bottoms.set('n2', 240);
			window.dispatchEvent(new Event('scroll'));
			await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
			bottoms.set('n2', -2);
			await wheel();
			await withinMs(() => expect(readMarkerCalls(mock)).toHaveLength(2), 3000);
			expect(readMarkerCalls(mock)[1]?.body).toEqual({ readUpTo: NEWEST_AT });
		} finally {
			restore();
		}
	});
});

function pointerEvent(
	type: string,
	pointerType: string,
	clientX: number,
	clientY: number,
	movementX = 0,
	movementY = 0,
): Event {
	const event = new Event(type);
	for (const [key, value] of Object.entries({ pointerType, clientX, clientY, movementX, movementY })) {
		Object.defineProperty(event, key, { value });
	}
	return event;
}

function touchMoveEvent(clientX: number, clientY: number): Event {
	const event = new Event('touchmove');
	Object.defineProperty(event, 'touches', { value: [{ clientX, clientY }] });
	return event;
}

describe('Story timeline short page', () => {
	fakeClockTimers();

	const shortPage = (readUpTo: string | null) =>
		timeline({
			hasAccount: true,
			readUpTo,
			entries: [
				entry({ id: 'n1', occurredAt: NEWEST_AT, headline: 'Newer one' }),
				entry({ id: 'n2', occurredAt: MID_AT, headline: 'Newer two' }),
			],
		});
	const fits = () =>
		installGeometry(
			new Map([
				['n1', 200],
				['n2', 400],
			]),
			{ scrollHeight: 800, clientHeight: 800, scrollTop: 0 },
		);

	for (const [name, query, readUpTo] of [
		['no read place', '', null],
		['a stored read place', '', MARK_AT],
		['no read place and an entry query', '?entry=n2', null],
		['a stored read place and an entry query', '?entry=n2', MARK_AT],
	] as const) {
		it(`clears after about five seconds with ${name}`, { timeout: 15_000 }, async () => {
			const restore = fits();
			try {
				const mock = renderStory(shortPage(readUpTo), {
					query,
					marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
				});
				expect(await findInTimeline('Newer two')).toBeVisible();
				await expectOpenedAtOnly(mock);
				await wait(1500);
				expect(readMarkerCalls(mock)).toHaveLength(1);
				expect(screen.queryByText(/cleared/)).not.toBeInTheDocument();
				await withinMs(() => expect(readMarkerCalls(mock)).toHaveLength(2), 8000);
				expect(readMarkerCalls(mock)[1]?.body).toEqual({ readUpTo: NEWEST_AT });
				expect(await screen.findByText(CLEARED_TWO)).toBeVisible();
			} finally {
				restore();
			}
		});
	}

	for (const [name, query] of [
		['no entry query', ''],
		['an entry query', '?entry=n2'],
	] as const) {
		it(`does not arm the timer on a scrolled page at its end with ${name}`, { timeout: 15_000 }, async () => {
			const restore = installGeometry(
				new Map([
					['n1', -900],
					['n2', -700],
				]),
				{ scrollHeight: 3000, clientHeight: 800, scrollTop: 2200 },
			);
			try {
				const mock = renderStory(shortPage(null), {
					query,
					marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
				});
				expect(await screen.findByText('Newer two')).toBeVisible();
				await expectOpenedAtOnly(mock);
				await wait(6000);
				expect(readMarkerCalls(mock)).toHaveLength(1);
			} finally {
				restore();
			}
		});
	}

	it('does not clear when the page is unmounted before five seconds', { timeout: 15_000 }, async () => {
		const restore = fits();
		try {
			const mock = renderStory(shortPage(null), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await screen.findByText('Newer two')).toBeVisible();
			await expectOpenedAtOnly(mock);
			cleanup();
			await wait(FIT_OPEN_MS + 1000);
			expect(readMarkerCalls(mock)).toHaveLength(1);
			expect(readMarkerCalls(mock)[0]?.body).toHaveProperty('openedAt');
		} finally {
			restore();
		}
	});

	it('does not clear early when a pointer drag selects text on a short page', async () => {
		const restore = fits();
		try {
			const mock = renderStory(shortPage(null), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await screen.findByText('Newer two')).toBeVisible();
			await expectOpenedAtOnly(mock);
			await fireEvent(window, new Event('pointerdown'));
			const move = new Event('pointermove');
			Object.defineProperty(move, 'movementX', { value: 12 });
			Object.defineProperty(move, 'movementY', { value: 3 });
			await fireEvent(window, move);
			await wait(WRITE_GAP_MS + 500);
			await fireEvent(window, new Event('pointerup'));
			expect(readMarkerCalls(mock)).toHaveLength(1);
		} finally {
			restore();
		}
	});

	for (const pointerType of ['mouse', 'pen'] as const) {
		it(`does not clear early on a ${pointerType} drag on a short page`, async () => {
			const restore = fits();
			try {
				const mock = renderStory(shortPage(null), {
					marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
				});
				expect(await screen.findByText('Newer two')).toBeVisible();
				await expectOpenedAtOnly(mock);
				await fireEvent(window, new Event('pointerdown'));
				const move = new Event('pointermove');
				Object.defineProperty(move, 'pointerType', { value: pointerType });
				Object.defineProperty(move, 'movementX', { value: 12 });
				Object.defineProperty(move, 'movementY', { value: 3 });
				await fireEvent(window, move);
				await wait(WRITE_GAP_MS + 500);
				await fireEvent(window, new Event('pointerup'));
				expect(readMarkerCalls(mock)).toHaveLength(1);
			} finally {
				restore();
			}
		});
	}

	it('clears at once on a touch pointer move on a short page, with no touchmove', async () => {
		const restore = fits();
		try {
			const mock = renderStory(shortPage(null), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await screen.findByText('Newer two')).toBeVisible();
			await expectOpenedAtOnly(mock);
			await fireEvent(window, pointerEvent('pointerdown', 'touch', 100, 300));
			await fireEvent(window, pointerEvent('pointermove', 'touch', 100, 320, 0, 20));
			await withinMs(() => expect(readMarkerCalls(mock)).toHaveLength(2), 3000);
		} finally {
			restore();
		}
	});

	it('does not clear early on a tap that moves 8px on a short page', async () => {
		const restore = fits();
		try {
			const mock = renderStory(shortPage(null), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await screen.findByText('Newer two')).toBeVisible();
			await expectOpenedAtOnly(mock);
			await fireEvent(window, pointerEvent('pointerdown', 'touch', 100, 300));
			await fireEvent(window, pointerEvent('pointermove', 'touch', 105, 306, 5, 6));
			await fireEvent(window, touchMoveEvent(105, 306));
			await wait(WRITE_GAP_MS + 500);
			await fireEvent(window, pointerEvent('pointerup', 'touch', 105, 306));
			expect(readMarkerCalls(mock)).toHaveLength(1);
		} finally {
			restore();
		}
	});

	it('clears at once on a touchmove of 20px on a short page', async () => {
		const restore = fits();
		try {
			const mock = renderStory(shortPage(null), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await screen.findByText('Newer two')).toBeVisible();
			await expectOpenedAtOnly(mock);
			await fireEvent(window, pointerEvent('pointerdown', 'touch', 100, 300));
			await fireEvent(window, touchMoveEvent(100, 320));
			await withinMs(() => expect(readMarkerCalls(mock)).toHaveLength(2), 3000);
		} finally {
			restore();
		}
	});

	it('treats a blank entry query as no entry link and clears at once on a wheel', async () => {
		const restore = fits();
		try {
			const mock = renderStory(shortPage(null), {
				query: '?entry=',
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await screen.findByText('Newer two')).toBeVisible();
			expect(document.querySelector('[data-highlight]')).toBeNull();
			expect(screen.queryByText(/not found/i)).not.toBeInTheDocument();
			await expectOpenedAtOnly(mock);
			await fireEvent(window, new WheelEvent('wheel', { deltaY: 100 }));
			await withinMs(() => expect(readMarkerCalls(mock)).toHaveLength(2), 3000);
		} finally {
			restore();
		}
	});

	it('still clears at once when a wheel scroll is tried on a short page', async () => {
		const restore = fits();
		try {
			const mock = renderStory(shortPage(null), {
				marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
			});
			expect(await screen.findByText('Newer two')).toBeVisible();
			await expectOpenedAtOnly(mock);
			await fireEvent(window, new WheelEvent('wheel', { deltaY: 100 }));
			await withinMs(() => expect(readMarkerCalls(mock)).toHaveLength(2), 3000);
		} finally {
			restore();
		}
	});
});

describe('What changed digest (NEWS-299)', () => {
	fakeClockTimers();

	const HEADING = 'What changed since you last opened this story';
	const OPENED_AT = '2026-11-25T03:00:00.000Z';
	const box = () => screen.queryByRole('region', { name: HEADING });
	const digest = (partial: Partial<FixtureTimeline> = {}) =>
		timeline({
			readUpTo: MARK_AT,
			lastOpenedAt: OPENED_AT,
			entries: [
				entry({ id: 'n1', occurredAt: NEWEST_AT, headline: 'Newer one', changes: ['A1', 'A2'] }),
				entry({ id: 'n2', occurredAt: MID_AT, headline: 'Newer two', changes: [] }),
				entry({ id: 'o1', occurredAt: '2026-11-26T11:00:00.000Z', headline: 'Old one', changes: ['Old change'] }),
			],
			...partial,
		});

	it('lists every change newest entry first, the headline when an entry has none, and skips old entries', async () => {
		renderStory(digest());
		const region = await screen.findByRole('region', { name: HEADING });
		const lines = within(region).getAllByRole('listitem').map((li) => li.textContent?.replace(/^\s*[+=]\s*/, ''));
		expect(lines).toEqual(['A1', 'A2', 'Newer two']);
		expect(within(region).queryByText('Old change')).not.toBeInTheDocument();
	});

	it('shows three lines, then all of them, and always the unchanged line (NEWS-571)', async () => {
		const many = entry({ id: 'n1', occurredAt: NEWEST_AT, headline: 'Newer one', changes: ['A1', 'A2', 'A3', 'A4', 'A5'] });
		renderStory(digest({ entries: [many], unchangedNote: 'Talks location' }));
		const region = await screen.findByRole('region', { name: HEADING });
		const rows = () => within(region).getAllByRole('listitem').length;
		expect(rows()).toBe(4);
		expect(within(region).getByText('Unchanged: Talks location')).toBeVisible();
		await fireEvent.click(within(region).getByRole('button', { name: 'Show all 5 changes' }));
		expect(rows()).toBe(6);
		await fireEvent.click(within(region).getByRole('button', { name: 'Show fewer' }));
		expect(rows()).toBe(4);
	});

	it('sits above the timeline card', async () => {
		renderStory(digest());
		const region = await screen.findByRole('region', { name: HEADING });
		follows(region, document.querySelector('.timeline') as HTMLElement);
	});

	it('shows last opened, an arrow, now and the entry count', async () => {
		renderStory(digest());
		const region = await screen.findByRole('region', { name: HEADING });
		expect(within(region).getByText(`${openedText(OPENED_AT)} \u2192 now ${DOT} 2 entries`)).toBeVisible();
	});

	it('says "1 entry" for one and only the count with no last-opened time', async () => {
		renderStory(
			digest({
				lastOpenedAt: null,
				readUpTo: NEWEST_AT.replace('14:00', '13:30'),
			}),
		);
		const region = await screen.findByRole('region', { name: HEADING });
		expect(within(region).getByText(`1 entry`)).toBeVisible();
		expect(region.textContent).not.toContain('\u2192');
	});

	it('adds the unchanged line without doubling the word', async () => {
		renderStory(digest({ unchangedNote: 'Talks location' }));
		let region = await screen.findByRole('region', { name: HEADING });
		expect(within(region).getByText('Unchanged: Talks location')).toBeVisible();
		cleanup();
		active?.restore();
		renderStory(digest({ unchangedNote: 'Unchanged: Talks location' }));
		region = await screen.findByRole('region', { name: HEADING });
		expect(within(region).getByText('Unchanged: Talks location')).toBeVisible();
		expect(region.textContent).not.toContain('Unchanged: Unchanged');
		cleanup();
		active?.restore();
		const note = 'Unchanged since Tuesday: seats 53 / 48 / 19.';
		renderStory(digest({ unchangedNote: note }));
		region = await screen.findByRole('region', { name: HEADING });
		expect(within(region).getByText(note)).toBeVisible();
		expect(region.textContent).not.toContain('Unchanged: Unchanged');
	});

	it('hides + and = from assistive tech', async () => {
		renderStory(digest({ unchangedNote: 'Same' }));
		const region = await screen.findByRole('region', { name: HEADING });
		const marks = region.querySelectorAll('.mark');
		expect(marks.length).toBe(4);
		for (const mark of marks) expect(mark).toHaveAttribute('aria-hidden', 'true');
	});

	it('is hidden with no account, no read place, or nothing new, even with a note', async () => {
		const cases = [
			digest({ hasAccount: false, unchangedNote: 'Note' }),
			digest({ readUpTo: null, unchangedNote: 'Note' }),
			digest({ readUpTo: NEWEST_AT, unchangedNote: 'Note' }),
		];
		for (const data of cases) {
			renderStory(data);
			await screen.findByText('Newer one');
			expect(box()).not.toBeInTheDocument();
			cleanup();
			active?.restore();
		}
	});

	it('keeps rows bullets-only-without-body in the timeline and stays after a clear', { timeout: 15_000 }, async () => {
		const restore = installGeometry(
			new Map([
				['n1', 200],
				['n2', 400],
			]),
			{ scrollHeight: 800, clientHeight: 800, scrollTop: 0 },
		);
		try {
			const mock = renderStory(
				timeline({
					readUpTo: MARK_AT,
					lastOpenedAt: OPENED_AT,
					entries: [
						entry({ id: 'n1', occurredAt: NEWEST_AT, headline: 'Newer one', body: 'Body text', changes: ['A1'] }),
						entry({ id: 'n2', occurredAt: MID_AT, headline: 'Newer two' }),
					],
				}),
				{ marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }) },
			);
			expect(await screen.findByRole('region', { name: HEADING })).toBeVisible();
			expect(within(entryEl('n1')).queryByText('A1')).not.toBeInTheDocument();
			await withinMs(() => expect(readMarkerCalls(mock)).toHaveLength(2), 8000);
			expect(await screen.findByText(CLEARED_TWO)).toBeVisible();
			expect(box()).toBeInTheDocument();
		} finally {
			restore();
		}
	});
});

/** Finds text inside the timeline card only. The digest above it repeats headlines. */
async function findInTimeline(text: string): Promise<HTMLElement> {
	const card = await screen.findByRole('region', { name: /^Timeline/ });
	return within(card).findByText(text);
}

describe('Story timeline filters, New only and paging (NEWS-280)', () => {
	const knesset = { slug: 'knesset', name: 'knesset' };
	const claims = { slug: 'fraud-claims', name: 'fraud-claims' };
	/** e0 is the newest. Each is one hour older than the one before. */
	const run = (count: number, over: (index: number) => Partial<FixtureEntry> = () => ({})) =>
		Array.from({ length: count }, (_, index) =>
			entry({
				id: `e${index}`,
				occurredAt: new Date(Date.parse(NEWEST_AT) - index * 3_600_000).toISOString(),
				headline: `Row ${index}`,
				...over(index),
			}),
		);
	/** A mark that leaves the newest `count` entries new. */
	const markAfter = (count: number) =>
		new Date(Date.parse(NEWEST_AT) - count * 3_600_000).toISOString();
	const ids = () =>
		[...document.querySelectorAll('[data-entry-id]')].map((el) => el.getAttribute('data-entry-id'));
	const chip = (name: string | RegExp) =>
		within(screen.getByRole('group', { name: 'Filter entries' })).getByRole('button', { name });
	const newOnly = () => screen.getByRole('switch', { name: 'New only' });
	const footer = () => screen.queryByRole('button', { name: /^Showing / });
	const divider = () => screen.queryByText(/^you last opened this story/);
	async function shown(data: FixtureTimeline, query = ''): Promise<Mock> {
		const mock = renderStory(data, {
			query,
			marker: () => jsonResponse(200, { ok: true, readUpTo: NEWEST_AT, lastOpenedAt: null }),
		});
		await screen.findByRole('region', { name: /^Timeline/ });
		return mock;
	}

	it('keeps the entries-per-day chart on every entry when a filter hides rows', async () => {
		await shown(
			timeline({
				readUpTo: NEWEST_AT,
				hasAccount: true,
				entries: [
					entry({
						id: 'tagged',
						precision: 'day',
						occurredAt: '2026-11-01',
						headline: 'Only tagged',
						tags: [{ slug: 'knesset', name: 'knesset' }],
					}),
					entry({ id: 'mid', precision: 'day', occurredAt: '2026-11-02', headline: 'Middle' }),
					entry({ id: 'last', precision: 'day', occurredAt: '2026-11-03', headline: 'Last day' }),
				],
			}),
		);
		expect(document.querySelectorAll('[data-day]')).toHaveLength(3);
		await fireEvent.click(chip(/^Knesset/));
		expect(ids()).toEqual(['tagged']);
		expect(document.querySelectorAll('[data-day]')).toHaveLength(3);
		expect(document.querySelector('[data-day="2026-11-03"]')).toHaveAttribute('data-latest', 'true');
	});

	it('loads the newest 10 and shows 10 more from the footer until all are shown', async () => {
		await shown(timeline({ readUpTo: NEWEST_AT, earlierSummary: 'count night', entries: run(25) }));
		expect(ids()).toHaveLength(10);
		expect(footer()?.textContent?.trim()).toMatch(
			new RegExp(`^Showing 10 of 25 entries ${DOT} earlier: count night \\(.+\\)$`),
		);
		await fireEvent.click(footer() as HTMLElement);
		expect(ids()).toHaveLength(20);
		await fireEvent.click(footer() as HTMLElement);
		expect(ids()).toHaveLength(25);
		expect(footer()).not.toBeInTheDocument();
	});

	it('extends the first view over the new block and one read entry, and to the ?entry= target', async () => {
		await shown(timeline({ readUpTo: markAfter(13), entries: run(25) }));
		expect(ids()).toHaveLength(14);
		cleanup();
		active?.restore();
		await shown(timeline({ readUpTo: NEWEST_AT, entries: run(25) }), '?entry=e17');
		expect(ids()).toHaveLength(18);
		expect(entryEl('e17')).toHaveAttribute('data-highlight', 'true');
		cleanup();
		active?.restore();
		await shown(timeline({ readUpTo: NEWEST_AT, entries: run(25) }), '?entry=gone');
		expect(ids()).toHaveLength(10);
	});

	it('filters by one chip over the loaded entries and keeps the footer', async () => {
		const entries = run(12, (index) => ({
			tags: index % 2 === 0 ? [knesset] : index === 11 ? [claims] : [],
			label: index === 1 ? 'official_ruling' : 'reported',
		}));
		await shown(timeline({ readUpTo: NEWEST_AT, entries }));
		const names = () =>
			within(screen.getByRole('group', { name: 'Filter entries' }))
				.getAllByRole('button')
				.map((button) => button.textContent?.replace(/\s+/g, ' ').trim());
		expect(names()).toEqual(['All', 'Knesset 5', 'Official 1']);
		expect(chip('All')).toHaveAttribute('aria-pressed', 'true');
		await fireEvent.click(chip(/^Knesset/));
		expect(chip(/^Knesset/)).toHaveAttribute('aria-pressed', 'true');
		expect(chip('All')).toHaveAttribute('aria-pressed', 'false');
		expect(ids()).toEqual(['e0', 'e2', 'e4', 'e6', 'e8']);
		expect(footer()?.textContent).toContain('Showing 5 of 6 matching entries');
		await fireEvent.click(footer() as HTMLElement);
		expect(ids()).toEqual(['e0', 'e2', 'e4', 'e6', 'e8', 'e10']);
		expect(names()).toEqual(['All', 'Fraud claims 1', 'Knesset 6', 'Official 1']);
		await fireEvent.click(chip(/^Official/));
		expect(ids()).toEqual(['e1']);
	});

	it('under a chip, shows more until another match appears, and hides the footer when none is left (NEWS-326)', async () => {
		const entries = run(30, (index) => ({ tags: index === 2 || index === 24 ? [knesset] : [] }));
		await shown(timeline({ readUpTo: NEWEST_AT, entries }));
		await fireEvent.click(chip(/^Knesset/));
		expect(ids()).toEqual(['e2']);
		expect(footer()?.textContent).toContain('Showing 1 of 2 matching entries');
		await fireEvent.click(footer() as HTMLElement);
		expect(ids()).toEqual(['e2', 'e24']);
		expect(footer()).not.toBeInTheDocument();
		await fireEvent.click(chip('All'));
		expect(ids()).toHaveLength(25);
		expect(footer()?.textContent).toContain('Showing 25 of 30 entries');
	});

	it('moves focus to the first newly shown entry when the last show more removes the footer (NEWS-326)', async () => {
		await shown(timeline({ readUpTo: NEWEST_AT, entries: run(15) }));
		const button = footer() as HTMLElement;
		button.focus();
		await fireEvent.click(button);
		expect(footer()).not.toBeInTheDocument();
		await vi.waitFor(() => expect(document.activeElement).toBe(entryEl('e10')));
		expect(entryEl('e10')).toHaveAttribute('tabindex', '-1');
		expect(readMarkerCalls(active as Mock).filter((call) => JSON.stringify(call.body).includes('readUpTo'))).toEqual([]);
	});

	it('keeps focus on the footer while it stays', async () => {
		await shown(timeline({ readUpTo: NEWEST_AT, entries: run(25) }));
		const button = footer() as HTMLElement;
		button.focus();
		await fireEvent.click(button);
		expect(footer()).toBe(button);
		expect(document.activeElement).toBe(button);
	});

	it('announces "No entries match." in a status region that is there before it fills (NEWS-326)', async () => {
		const entries = run(3, (index) => ({ tags: index === 2 ? [knesset] : [] }));
		await shown(timeline({ readUpTo: markAfter(2), entries }));
		const status = screen.getByRole('status');
		expect(status).toHaveTextContent('');
		await fireEvent.click(chip(/^Knesset/));
		await fireEvent.click(newOnly());
		expect(ids()).toEqual([]);
		expect(screen.getByRole('status')).toBe(status);
		expect(status).toHaveTextContent('No entries match.');
	});

	it('narrows to new entries with New only, hides the footer, and says when nothing matches', async () => {
		const entries = run(15, (index) => ({ tags: index === 5 ? [knesset] : [claims] }));
		await shown(timeline({ readUpTo: markAfter(2), lastOpenedAt: MARK_AT, unchangedNote: 'Same', entries }));
		const digestText = () => screen.getByRole('region', { name: /^What changed/ }).textContent;
		const before = digestText();
		expect(divider()).toBeInTheDocument();
		await fireEvent.click(chip(/^Knesset/));
		expect(ids()).toEqual(['e5']);
		expect(divider()).not.toBeInTheDocument();
		await fireEvent.click(newOnly());
		expect(newOnly()).toHaveAttribute('aria-checked', 'true');
		expect(ids()).toEqual([]);
		expect(screen.getByText('No entries match.')).toBeVisible();
		expect(chip(/^Knesset/).textContent?.replace(/\s+/g, ' ').trim()).toBe('Knesset 0');
		expect(footer()).not.toBeInTheDocument();
		await fireEvent.click(chip('All'));
		expect(ids()).toEqual(['e0', 'e1']);
		expect(divider()).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /^Knesset/ })).not.toBeInTheDocument();
		expect(digestText()).toBe(before);
		await fireEvent.click(newOnly());
		expect(footer()).toBeInTheDocument();
		expect(divider()).toBeInTheDocument();
	});

	it('hides New only with no account and disables it when nothing is new', async () => {
		await shown(timeline({ hasAccount: false, entries: run(3) }));
		expect(screen.queryByRole('switch')).not.toBeInTheDocument();
		expect(chip('All')).toBeInTheDocument();
		cleanup();
		active?.restore();
		await shown(timeline({ readUpTo: NEWEST_AT, entries: run(3) }));
		expect(newOnly()).toBeDisabled();
	});

	it('draws no chips, switch or footer for a story with no entries', async () => {
		await shown(timeline({ entries: [] }));
		expect(screen.queryByRole('group', { name: 'Filter entries' })).not.toBeInTheDocument();
		expect(screen.queryByRole('switch')).not.toBeInTheDocument();
		expect(footer()).not.toBeInTheDocument();
		expect(screen.queryByText('No entries match.')).not.toBeInTheDocument();
	});

	it('jumps to the ?entry= target once, not again after a filter brings it back', async () => {
		await shown(
			timeline({ readUpTo: NEWEST_AT, entries: run(3, (index) => ({ tags: index === 0 ? [knesset] : [] })) }),
			'?entry=e2',
		);
		expect(scrolled).toHaveLength(1);
		await fireEvent.click(chip(/^Knesset/));
		await fireEvent.click(chip('All'));
		expect(entryEl('e2')).toHaveAttribute('data-highlight', 'true');
		expect(scrolled).toHaveLength(1);
	});

	describe('clearing', () => {
		fakeClockTimers();

		/** n1 and n2 are new; only n1 and old carry the tag, so that chip hides a new entry. */
		const data = () =>
			timeline({
				readUpTo: MARK_AT,
				entries: [
					entry({ id: 'n1', occurredAt: NEWEST_AT, headline: 'Newer one', tags: [knesset] }),
					entry({ id: 'n2', occurredAt: MID_AT, headline: 'Newer two', tags: [claims] }),
					entry({ id: 'old', occurredAt: '2026-11-20T12:00:00.000Z', headline: 'Older one', tags: [knesset] }),
				],
			});
		const bottoms = () =>
			new Map([
				['n1', 40],
				['n2', 400],
				['old', 700],
			]);
		const long = () => ({ scrollHeight: 6000, clientHeight: 800, scrollTop: 0 });
		const short = () => ({ scrollHeight: 800, clientHeight: 800, scrollTop: 0 });
		const reads = (mock: Mock) =>
			readMarkerCalls(mock).filter((call) => JSON.stringify(call.body).includes('readUpTo'));

		it('sends nothing on a scroll while a chip hides a new entry, and clears once all show', { timeout: 15_000 }, async () => {
			const at = bottoms();
			const room = long();
			const restore = installGeometry(at, room);
			try {
				const mock = await shown(data());
				await expectOpenedAtOnly(mock);
				await fireEvent.click(chip(/^Knesset/));
				await wait(100);
				room.scrollTop = 5200;
				at.set('n1', -900);
				at.set('old', -100);
				await wheel();
				await wait(WRITE_GAP_MS + 300);
				expect(reads(mock)).toHaveLength(0);
				at.set('n2', 400);
				room.scrollTop = 0;
				await fireEvent.click(chip('All'));
				await wait(100);
				expect(reads(mock)).toHaveLength(0);
				at.set('n2', -8);
				await wheel();
				await withinMs(() => expect(reads(mock)).toHaveLength(1), 3000);
			} finally {
				restore();
			}
		});

		it('pauses the five-second timer while a new entry is hidden and restarts it after', { timeout: 25_000 }, async () => {
			const restore = installGeometry(bottoms(), short());
			try {
				const mock = await shown(data());
				await expectOpenedAtOnly(mock);
				await wait(1000);
				await fireEvent.click(chip(/^Knesset/));
				await wait(FIT_OPEN_MS + 800);
				expect(reads(mock)).toHaveLength(0);
				await fireEvent.click(chip('All'));
				await wait(FIT_OPEN_MS - 1500);
				expect(reads(mock)).toHaveLength(0);
				await withinMs(() => expect(reads(mock)).toHaveLength(1), 4000);
				expect(await screen.findByText(CLEARED_TWO)).toBeVisible();
			} finally {
				restore();
			}
		});

		it('starts the timer when New only leaves a page that cannot scroll', { timeout: 15_000 }, async () => {
			const room = long();
			const restore = installGeometry(bottoms(), room);
			try {
				const mock = await shown(data());
				await expectOpenedAtOnly(mock);
				room.scrollHeight = 800;
				await fireEvent.click(newOnly());
				await wait(1000);
				expect(reads(mock)).toHaveLength(0);
				await withinMs(() => expect(reads(mock)).toHaveLength(1), 8000);
			} finally {
				restore();
			}
		});

		it('cancels the timer when a list change lets the page scroll', { timeout: 15_000 }, async () => {
			const room = short();
			const restore = installGeometry(bottoms(), room);
			try {
				const mock = await shown(data());
				await expectOpenedAtOnly(mock);
				await wait(500);
				room.scrollHeight = 6000;
				await fireEvent.click(newOnly());
				await wait(FIT_OPEN_MS + 800);
				expect(reads(mock)).toHaveLength(0);
			} finally {
				restore();
			}
		});

		it('does not clear on a control press that jitters at the end of the page', async () => {
			const room = { scrollHeight: 6000, clientHeight: 800, scrollTop: 5200 };
			const restore = installGeometry(bottoms(), room);
			try {
				const mock = await shown(data());
				await expectOpenedAtOnly(mock);
				await wait(100);
				for (const control of [newOnly(), chip('All')]) {
					await fireEvent(control, new MouseEvent('pointerdown', { bubbles: true }));
					const move = new Event('pointermove', { bubbles: true });
					Object.defineProperty(move, 'movementX', { value: 2 });
					Object.defineProperty(move, 'movementY', { value: 1 });
					await fireEvent(control, move);
					await wait(60);
					await fireEvent(control, new Event('pointerup', { bubbles: true }));
					await fireEvent.click(control);
					await fireEvent(window, new Event('scroll'));
				}
				await wait(WRITE_GAP_MS + 300);
				expect(reads(mock)).toHaveLength(0);
			} finally {
				restore();
			}
		});

		it.each(['PageDown', 'ArrowDown', 'End'])(
			'counts %s as a scroll while a chip has focus',
			async (key) => {
				const at = bottoms();
				const room = long();
				const restore = installGeometry(at, room);
				try {
					const mock = await shown(data());
					await expectOpenedAtOnly(mock);
					await wait(100);
					await fireEvent.keyDown(chip('All'), { key });
					room.scrollTop = 1000;
					at.set('n2', -8);
					await fireEvent(window, new Event('scroll'));
					await withinMs(() => expect(reads(mock)).toHaveLength(1), WRITE_GAP_MS + 1000);
				} finally {
					restore();
				}
			},
		);

		it('does not count Space on a control as a scroll', async () => {
			const at = bottoms();
			const room = long();
			const restore = installGeometry(at, room);
			try {
				const mock = await shown(data());
				await expectOpenedAtOnly(mock);
				await wait(100);
				await fireEvent.keyDown(chip('All'), { key: ' ' });
				at.set('n2', -8);
				await fireEvent(window, new Event('scroll'));
				await wait(WRITE_GAP_MS + 300);
				expect(reads(mock)).toHaveLength(0);
			} finally {
				restore();
			}
		});

		it('counts a real swipe that starts on a control', async () => {
			const at = bottoms();
			const room = long();
			const restore = installGeometry(at, room);
			try {
				const mock = await shown(data());
				await expectOpenedAtOnly(mock);
				await wait(100);
				const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 400 });
				await fireEvent(chip('All'), down);
				const move = new Event('touchmove', { bubbles: true });
				Object.defineProperty(move, 'touches', { value: [{ clientX: 100, clientY: 300 }] });
				await fireEvent(chip('All'), move);
				room.scrollTop = 1000;
				at.set('n2', -8);
				await fireEvent(window, new Event('scroll'));
				await withinMs(() => expect(reads(mock)).toHaveLength(1), WRITE_GAP_MS + 1000);
			} finally {
				restore();
			}
		});

		it('drops a held scroll gesture when a control changes the list', async () => {
			const at = bottoms();
			const room = long();
			const restore = installGeometry(at, room);
			try {
				const mock = await shown(data());
				await expectOpenedAtOnly(mock);
				await wheel();
				await fireEvent.click(newOnly());
				// Let the list change settle, still inside the gesture hold.
				await wait(100);
				// The shorter list clamps the scroll position and fires a scroll of its own.
				room.scrollTop = 5200;
				at.set('n2', -8);
				await fireEvent(window, new Event('scroll'));
				await wait(WRITE_GAP_MS + 300);
				expect(reads(mock)).toHaveLength(0);
			} finally {
				restore();
			}
		});
	});
});

describe('Story page header, breadcrumb and Telegram banner (NEWS-301)', () => {
	const BANNER = `Opened from Telegram ${DOT} jumped to the entry it was about`;
	const two = () => [
		entry({ id: 'e1', occurredAt: '2026-11-26T14:10:00.000Z', headline: 'Newest' }),
		entry({ id: 'e2', occurredAt: '2026-11-26T13:10:00.000Z', headline: 'Pinged', label: 'official_ruling' }),
	];
	const badge = () => screen.queryByText('From Telegram', { exact: true });
	/** The banner's text runs across spans, so read the box. */
	const banner = () => document.querySelector('[data-telegram-banner]');
	async function findBanner(): Promise<HTMLElement> {
		await vi.waitFor(() => expect(banner()).not.toBeNull());
		const box = banner() as HTMLElement;
		expect(box.querySelector('p')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(`\u2197 ${BANNER}`);
		return box;
	}

	beforeEach(() => {
		vi.mocked(replaceState).mockClear();
	});

	it('draws the breadcrumb: Home, Stories and each category as links to the Stories page (NEWS-341)', async () => {
		renderStory(
			timeline({
				categories: [
					{ id: 'elections', name: 'Elections' },
					{ id: 'me', name: 'Middle East' },
				],
				entries: two(),
			}),
		);
		const crumbs = await screen.findByRole('navigation', { name: 'Breadcrumb' });
		expect(within(crumbs).getByRole('link', { name: HOME })).toHaveAttribute('href', '/shell');
		expect(within(crumbs).getByRole('link', { name: 'Stories' })).toHaveAttribute('href', '/shell/stories');
		expect(within(crumbs).getByRole('link', { name: 'Elections' })).toHaveAttribute('href', '/shell/stories?category=elections');
		expect(within(crumbs).getByRole('link', { name: 'Middle East' })).toHaveAttribute('href', '/shell/stories?category=me');
		expect(within(crumbs).getAllByRole('link')).toHaveLength(4);
		expect(crumbs.textContent?.replace(/\s+/g, ' ').trim()).toBe(`${HOME} Stories / Elections / Middle East`);
	});

	it('puts the status box and the facts on one header line above the title, with NOW boxed', async () => {
		renderStory(timeline({ status: 'developing', nowSummary: 'Certified result stands.', entries: two() }));
		await screen.findByRole('heading', { name: 'Iran talks' });
		const status = screen.getByText('Developing');
		expect(status).toHaveAttribute('data-status', 'developing');
		const line = status.closest('.header-line');
		expect(line).not.toBeNull();
		expect(within(line as HTMLElement).getByText(/2 entries since/)).toBeVisible();
		follows(line as HTMLElement, screen.getByRole('heading', { name: 'Iran talks' }));
		const now = screen.getByText('Certified result stands.', { exact: false });
		expect(now.closest('.now-box')).not.toBeNull();
	});

	it('shows the banner and the badge for a Telegram link to an entry on the story', async () => {
		renderStory(timeline({ entries: two() }), { query: '?entry=e2&from=telegram' });
		const box = await findBanner();
		expect(entryEl('e2')).toHaveAttribute('data-highlight', 'true');
		expect(within(entryEl('e2')).getByText('From Telegram', { exact: true })).toBeVisible();
		expect(within(entryEl('e1')).queryByText('From Telegram', { exact: true })).toBeNull();
		follows(box, screen.getByRole('navigation', { name: 'Breadcrumb' }));
	});

	it('Dismiss hides only the banner and drops from=telegram from the address', async () => {
		renderStory(timeline({ entries: two() }), { query: '?entry=e2&from=telegram' });
		await findBanner();
		await fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(banner()).not.toBeInTheDocument();
		expect(within(entryEl('e2')).getByText('From Telegram', { exact: true })).toBeVisible();
		expect(entryEl('e2')).toHaveAttribute('data-highlight', 'true');
		expect(replaceState).toHaveBeenCalledTimes(1);
		expect(vi.mocked(replaceState).mock.calls[0]?.[0]).toBe('/shell/story/story-1?entry=e2');
	});

	it('an entry link without from=telegram shows the highlight only', async () => {
		renderStory(timeline({ entries: two() }), { query: '?entry=e2' });
		await screen.findByRole('heading', { name: 'Iran talks' });
		expect(entryEl('e2')).toHaveAttribute('data-highlight', 'true');
		expect(banner()).not.toBeInTheDocument();
		expect(badge()).not.toBeInTheDocument();
	});

	it('a Telegram link to a missing or removed entry shows no banner and no badge', async () => {
		renderStory(timeline({ entries: two() }), { query: '?entry=gone&from=telegram' });
		await screen.findByRole('heading', { name: 'Iran talks' });
		expect(banner()).not.toBeInTheDocument();
		expect(badge()).not.toBeInTheDocument();
		cleanup();
		active?.restore();
		const removed = { id: 'e2', removed: true, text: 'Removed on 2026-11-26: duplicate' };
		renderStory(timeline({ entries: [two()[0], removed as unknown as FixtureEntry] }), {
			query: '?entry=e2&from=telegram',
		});
		await screen.findByRole('heading', { name: 'Iran talks' });
		expect(banner()).not.toBeInTheDocument();
		expect(badge()).not.toBeInTheDocument();
	});

	it('reads the separators between breadcrumb parts to screen readers', async () => {
		renderStory(timeline({ categories: [{ id: 'me', name: 'Middle East' }], entries: two() }));
		const crumbs = await screen.findByRole('navigation', { name: 'Breadcrumb' });
		expect(crumbs.querySelector('[aria-hidden="true"]')).toBeNull();
	});

	it('a signed-out Telegram link signs in back to the same story and entry', async () => {
		setPage(STORY_ID, '?entry=e2&from=telegram');
		install(({ url }) => (url === '/api/me' ? jsonResponse(401, signedOut) : jsonResponse(404, { ok: false })));
		render(StoryPage);
		const signIn = await screen.findByRole('link', { name: 'Sign in to see this story' });
		expect(signIn).toHaveAttribute(
			'href',
			'/shell/sign-in?next=%2Fshell%2Fstory%2Fstory-1%3Fentry%3De2%26from%3Dtelegram',
		);
	});
});

describe('Story page Refresh (NEWS-353)', () => {
	it('shows Refresh failed when a refresh started on the story page fails', async () => {
		const data = timeline();
		setPage(data.id);
		install(({ url, method }) => {
			if (url === '/api/me') return jsonResponse(200, signedIn);
			if (url === `/api/stories/${encodeURIComponent(data.id)}/timeline`) return jsonResponse(200, { ok: true, ...data });
			if (url === '/api/brief/overview') return jsonResponse(200, overviewReady);
			if (url === '/api/fetch' && method === 'POST') return jsonResponse(502, { ok: false });
			return jsonResponse(404, { ok: false });
		});
		render(StoryPage);
		await fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
		expect(await screen.findByText('Refresh failed. Try again.')).toBeVisible();
	});
});

describe('Story page re-check while a Follow or Hide write is pending (NEWS-376)', () => {
	const watched = ['/api/brief/overview', '/api/dashboard/updates'];

	function setup(button: string): {
		mock: Mock;
		release: (res: Response | Error) => void;
		reads: () => number[];
		tabReturn: () => Promise<void>;
		writeStarted: () => Promise<void>;
	} {
		let release: (res: Response | Error) => void = () => {};
		const held = new Promise<Response | Error>((resolve) => (release = resolve));
		const mock = renderStory(timeline(), {
			follow: () => held as unknown as Response,
		});
		const reads = () => watched.map((u) => mock.calls.filter((call) => call.url === u).length);
		return {
			mock,
			release,
			reads,
			tabReturn: async () => {
				document.dispatchEvent(new Event('visibilitychange'));
				await new Promise((resolve) => setTimeout(resolve, 50));
			},
			writeStarted: async () => {
				await fireEvent.click(await screen.findByRole('button', { name: button }));
				await vi.waitFor(() =>
					expect(mock.calls.some((c) => c.url.endsWith('/follow-state'))).toBe(true),
				);
			},
		};
	}

	for (const button of ['Follow', 'Hide']) {
		it(`starts no re-check read on a tab return while ${button} is held, and replays none after`, async () => {
			vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
			const s = setup(button);
			await screen.findByRole('button', { name: button });
			const before = s.reads();
			await s.writeStarted();
			await s.tabReturn();
			expect(s.reads()).toEqual(before);

			s.release(jsonResponse(200, { ok: true }));
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(s.reads()).toEqual(before);
		});
	}

	for (const [label, outcome] of [
		['a non-ok response', () => jsonResponse(503, { ok: false })],
		['a network error', () => new Error('offline')],
	] as const) {
		it(`clears the guard after ${label}, so a later tab return re-checks`, async () => {
			vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
			const s = setup('Follow');
			await screen.findByRole('button', { name: 'Follow' });
			await s.writeStarted();
			const outcomeValue = outcome();
			if (outcomeValue instanceof Error) {
				s.release(Promise.reject(outcomeValue) as never);
			} else {
				s.release(outcomeValue);
			}
			await new Promise((resolve) => setTimeout(resolve, 100));
			const before = s.reads();
			await s.tabReturn();
			expect(s.reads().reduce((a, b) => a + b, 0)).toBeGreaterThan(before.reduce((a, b) => a + b, 0));
		});
	}
});

describe('a closed story (NEWS-404)', () => {
	it('shows a grey Closed status and the closed box with the final summary in place of the NOW box', () => {
		const data = {
			ok: true as const,
			...timeline({ status: 'closed', nowSummary: 'Talks ended without a signed text.' }),
			closedAt: '2026-12-12T12:00:00.000Z',
		};
		const view = render(StoryTimeline, { props: { timeline: data, highlightId: null } });
		const status = view.container.querySelector('.header-line .status');
		expect(status?.textContent).toBe('Closed');
		expect(status?.getAttribute('data-status')).toBe('closed');
		const box = view.getByRole('region', { name: 'Closed' });
		expect(box).toHaveTextContent('Closed Sat Dec 12, 2026');
		expect(box).toHaveTextContent('no more checks');
		expect(box).toHaveTextContent('FINAL Talks ended without a signed text.');
		expect(view.container.querySelector('.now-box')).toBeNull();
	});

	it('an open story keeps its NOW box and has no closed box', () => {
		const data = { ok: true as const, ...timeline({ status: 'active', nowSummary: 'Talks go on.' }) };
		const view = render(StoryTimeline, { props: { timeline: data, highlightId: null } });
		expect(view.container.querySelector('.now-box')).toHaveTextContent('NOW Talks go on.');
		expect(view.queryByRole('region', { name: 'Closed' })).toBeNull();
	});
});

describe('a closed story breadcrumb (NEWS-404)', () => {
	it('links Stories and its categories with closed stories included', () => {
		const data = {
			ok: true as const,
			...timeline({ status: 'closed', nowSummary: 'Over.', categories: [{ id: 'world', name: 'World' }] }),
			closedAt: '2026-12-12T12:00:00.000Z',
		};
		const view = render(StoryTimeline, { props: { timeline: data, highlightId: null } });
		const crumbs = view.getByRole('navigation', { name: 'Breadcrumb' });
		expect(within(crumbs).getByRole('link', { name: 'Stories' })).toHaveAttribute('href', '/shell/stories?closed=1');
		expect(within(crumbs).getByRole('link', { name: 'World' })).toHaveAttribute('href', '/shell/stories?category=world&closed=1');
	});
});
