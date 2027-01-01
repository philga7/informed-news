import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderOpen } from './openCards';
import { cleanup } from '@testing-library/svelte';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { FIT_OPEN_MS } from './timelineClear';
import StoryModule from './StoryModule.svelte';
import StoryRail from './StoryRail.svelte';
import StoryTimeline from './StoryTimeline.svelte';
import { frontChipKey } from './storyFilters';
import {
	figureStale,
	formatQuakeTime,
	leadPanel,
	quakesChecked,
	railPanels,
	readStoryRail,
	storyRailVisible,
	type RailModule,
	type StoryRail as Rail,
} from './storyRail';

const NOW = new Date('2026-11-26T15:00:00.000Z');

const empty: Rail = { seats: [], dates: [], sources: { groups: [], note: null }, related: [] };

const fronts: RailModule = {
	id: 'm-fronts',
	kind: 'fronts',
	title: 'Where things stand',
	rows: [
		{ front: 'US posture', summary: 'Agent summary', branchId: 'branch-us' },
		{ front: 'Hormuz', summary: 'ADNOC ship hit' },
		{ front: 'Nuclear', summary: 'No IAEA access' },
	],
};

const watch = (count: number): RailModule => ({
	id: 'm-watch',
	kind: 'watch',
	title: 'What to watch',
	items: Array.from({ length: count }, (_, index) => `Item ${index + 1}`),
});

describe('reading the rail (NEWS-456)', () => {
	const base = { ok: true, ...empty };

	it('reads a rail from an older server with no modules or associations', () => {
		const rail = readStoryRail(base);
		expect(rail?.modules).toEqual([]);
		expect(rail?.branches).toEqual([]);
		expect(rail?.breaking).toEqual([]);
		expect(rail?.alsoIn).toEqual([]);
	});

	it('keeps the modules it can draw and leaves out one it cannot', () => {
		const rail = readStoryRail({
			...base,
			modules: [
				{ id: 'a', kind: 'watch', title: 'Watch', payload: { items: ['One'] }, lead: true },
				{ id: 'b', kind: 'claims', title: 'Bad', payload: { rows: [{ claim: 'x' }] } },
				{ id: 'c', kind: 'mystery', title: 'Unknown', payload: { rows: [{}] } },
				{
					id: 'd',
					kind: 'claims',
					title: 'Claims',
					payload: { rows: [{ claim: 'Stolen', who: 'Likud', date: '2026-11-12', label: 'claim_no_new_evidence' }] },
				},
			],
		});
		expect(rail?.modules?.map((module) => module.id)).toEqual(['a', 'd']);
		expect(rail?.modules?.[0]).toEqual({ id: 'a', kind: 'watch', title: 'Watch', items: ['One'], lead: true });
	});

	it('leaves out removed Breaking items and removed also-in stories', () => {
		const rail = readStoryRail({
			...base,
			breaking: [
				{ id: 'b1', occurredAt: '2026-11-18T10:00:00Z', headline: 'Live', label: 'on_record', storyId: 's', entryId: null },
				{ id: 'b2', occurredAt: '2026-11-18T10:00:00Z', headline: 'Gone', label: 'on_record', storyId: 's', entryId: null, removed: { text: 'x' } },
			],
			alsoIn: [
				{ tag: { slug: 'israel', name: 'Israel' }, stories: [{ id: 's2', title: 'Election' }, { id: 's3', title: 'Old', removed: { text: 'x' } }] },
				{ tag: { slug: 'only-removed', name: 'X' }, stories: [{ id: 's4', title: 'Old', removed: { text: 'x' } }] },
			],
		});
		expect(rail?.breaking?.map((item) => item.id)).toEqual(['b1']);
		const bad = readStoryRail({
			...base,
			breaking: [{ id: 'b3', occurredAt: 'yesterday', headline: 'x', label: 'on_record', storyId: null, entryId: null }],
		});
		expect(bad?.breaking).toEqual([]);
		expect(rail?.alsoIn).toEqual([{ tag: { slug: 'israel', name: 'Israel' }, stories: [{ id: 's2', title: 'Election' }] }]);
	});

	it('reads null optional fields as absent, as the server stores them', () => {
		const rail = readStoryRail({
			...base,
			modules: [
				{ id: 'f', kind: 'fronts', title: 'Fronts', payload: { rows: [{ front: 'US', summary: 'x', branchId: null, label: null }] }, lead: true },
				{
					id: 'c',
					kind: 'claims',
					title: 'Claims',
					payload: { rows: [{ claim: 'Stolen', who: 'Likud', date: '2026-11-12', label: 'claim_no_new_evidence', entryId: null }] },
				},
			],
		});
		expect(rail?.modules).toEqual([
			{ id: 'f', kind: 'fronts', title: 'Fronts', rows: [{ front: 'US', summary: 'x' }], lead: true },
			{ id: 'c', kind: 'claims', title: 'Claims', rows: [{ claim: 'Stolen', who: 'Likud', date: '2026-11-12', label: 'claim_no_new_evidence' }] },
		]);
		render(StoryModule, { props: { module: rail!.modules![1], storyId: 's', now: NOW } });
		expect(document.querySelector('a[href*="entry=null"]')).toBeNull();
	});

	it('leaves out a removed branch, so its front is not drawn as live', () => {
		const rail = readStoryRail({
			...base,
			branches: [
				{ id: 'live', title: 'Live', nowSummary: 'x' },
				{ id: 'gone', title: 'Gone', nowSummary: 'y', removed: { text: 'Removed' } },
			],
		});
		expect(rail?.branches?.map((branch) => branch.id)).toEqual(['live']);
	});

	it('still refuses a rail whose older parts are malformed', () => {
		expect(readStoryRail({ ...base, seats: 'x' })).toBeNull();
	});
});

describe('the lead panel (NEWS-456)', () => {
	it('takes the lead module out of the rail', () => {
		const rail: Rail = { ...empty, modules: [{ ...fronts, lead: true }, watch(2)] };
		const lead = leadPanel(rail);
		expect(lead?.kind).toBe('module');
		expect(railPanels(rail).modules.map((module) => module.id)).toEqual(['m-watch']);
	});

	it('takes a lead seats panel out of the rail', () => {
		const seat = { title: 'Knesset', segments: [{ name: 'A', value: 1 }], threshold: null, note: null, lead: true };
		const rail: Rail = { ...empty, seats: [seat] };
		expect(leadPanel(rail)).toEqual({ kind: 'seats', panel: seat });
		expect(railPanels(rail).seats).toEqual([]);
		expect(storyRailVisible(rail, [])).toBe(false);
	});

	it('has no lead when nothing is marked lead', () => {
		expect(leadPanel({ ...empty, modules: [fronts] })).toBeNull();
		expect(storyRailVisible({ ...empty, modules: [fronts] }, [])).toBe(true);
	});
});

describe('module rules (NEWS-456)', () => {
	it('marks a figure stale after 30 days', () => {
		expect(figureStale('2026-10-27', NOW)).toBe(false);
		expect(figureStale('2026-10-26', NOW)).toBe(true);
	});

	it("uses a figure's own limit when it has one (NEWS-532)", () => {
		expect(figureStale('2026-11-12', NOW, 14)).toBe(false);
		expect(figureStale('2026-11-11', NOW, 14)).toBe(true);
		expect(figureStale('2026-10-01', NOW, 90)).toBe(false);
	});

	it('matches a front to a tag by name or slug, in any case', () => {
		const entries = [
			{
				id: 'e',
				occurredAt: '2026-11-20',
				precision: 'day' as const,
				label: 'reported' as const,
				tags: [
					{ slug: 'hormuz', name: 'Hormuz' },
					{ slug: 'us-posture', name: 'us-posture' },
					{ slug: 'official', name: 'Official' },
				],
			},
		];
		expect(frontChipKey('Hormuz', entries)).toBe('tag:hormuz');
		expect(frontChipKey('US posture', entries)).toBe('tag:us-posture');
		expect(frontChipKey('Official', entries)).toBeNull();
		expect(frontChipKey('Nuclear', entries)).toBeNull();
	});
});

describe('StoryModule (NEWS-456)', () => {
	it('shows five rows, then All N', async () => {
		render(StoryModule, { props: { module: watch(23), storyId: 's', now: NOW } });
		expect(screen.getAllByRole('listitem')).toHaveLength(5);
		await fireEvent.click(screen.getByRole('button', { name: 'All 23 ›' }));
		expect(screen.getAllByRole('listitem')).toHaveLength(23);
		expect(screen.getByRole('button', { name: 'Fewer' })).toBeVisible();
	});

	it('has no All button with five rows or fewer', () => {
		render(StoryModule, { props: { module: watch(5), storyId: 's', now: NOW } });
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
	});

	it('shows a branch front with the branch NOW line and a Branch link; a tag front is a button', async () => {
		const picked: string[] = [];
		render(StoryModule, {
			props: {
				module: fronts,
				storyId: 's',
				now: NOW,
				branches: [{ id: 'branch-us', title: 'US strike decision', nowSummary: 'Two carriers remain' }],
				chipFor: (front: string) => (front === 'Hormuz' ? 'tag:hormuz' : null),
				onPick: (key: string) => picked.push(key),
			},
		});
		expect(screen.getByText('Two carriers remain')).toBeVisible();
		expect(screen.queryByText('Agent summary')).not.toBeInTheDocument();
		expect(screen.getByText('from branch: US strike decision')).toBeVisible();
		expect(screen.getByRole('link', { name: 'Branch ›' })).toHaveAttribute('href', '/shell/story/branch-us');
		await fireEvent.click(screen.getByRole('button', { name: /Hormuz: ADNOC ship hit/ }));
		expect(picked).toEqual(['tag:hormuz']);
		expect(screen.queryByRole('button', { name: /Nuclear/ })).not.toBeInTheDocument();
		expect(screen.getByText('No IAEA access')).toBeVisible();
	});

	it('uses the label over the branch title, and the agent summary when the branch has no NOW line', () => {
		render(StoryModule, {
			props: {
				module: { ...fronts, rows: [{ front: 'Talks', summary: 'Stalled', branchId: 'b', label: 'Qatar talks' }] },
				storyId: 's',
				now: NOW,
				branches: [{ id: 'b', title: 'Qatar and Pakistan talks', nowSummary: null }],
			},
		});
		expect(screen.getByText('Stalled')).toBeVisible();
		expect(screen.getByText('from branch: Qatar talks')).toBeVisible();
	});

	it('draws claims with their label chip and entry link', () => {
		render(StoryModule, {
			props: {
				module: {
					id: 'c',
					kind: 'claims',
					title: 'Claims',
					rows: [{ claim: 'The result was stolen', who: 'Likud', date: '2026-11-12', label: 'claim_no_new_evidence', entryId: 'e-7' }],
				},
				storyId: 'israel election',
				now: NOW,
			},
		});
		expect(screen.getByText('CLAIM · NO NEW EVIDENCE')).toBeVisible();
		expect(screen.getByText('The result was stolen')).toBeVisible();
		expect(screen.getByRole('link', { name: 'entry ›' })).toHaveAttribute('href', '/shell/story/israel%20election?entry=e-7');
	});

	it('draws figures with a stale mark on an old row', () => {
		render(StoryModule, {
			props: {
				module: {
					id: 'f',
					kind: 'figures',
					title: 'Costs',
					rows: [
						{ row: 'US cost', value: '$47B+', source: 'Pentagon', asOf: '2026-11-20' },
						{ row: 'Iran, all killed', value: '3,468+', source: 'MoH', asOf: '2026-05-01' },
					],
				},
				storyId: 's',
				now: NOW,
			},
		});
		expect(screen.getByRole('rowheader', { name: 'US cost' })).toBeVisible();
		expect(document.querySelectorAll('[data-stale="true"]')).toHaveLength(1);
		expect(within(screen.getByRole('row', { name: /Iran/ })).getByText('stale')).toBeVisible();
	});

	it('links the source of a figure that has a link, and marks it stale by its own limit (NEWS-532)', () => {
		render(StoryModule, {
			props: {
				module: {
					id: 'f',
					kind: 'figures',
					title: 'Official figures',
					rows: [
						{ row: 'Crude stocks', value: '423.3M', source: 'EIA', asOf: '2026-11-06', url: 'https://www.example.gov/report', staleAfterDays: 14 },
						{ row: 'US cost', value: '$47B+', source: 'Pentagon', asOf: '2026-11-06' },
					],
				},
				storyId: 's',
				now: NOW,
			},
		});
		const link = screen.getByRole('link', { name: 'EIA' });
		expect(link).toHaveAttribute('href', 'https://www.example.gov/report');
		expect(link).toHaveAttribute('target', '_blank');
		expect(link).toHaveAttribute('rel', 'noopener noreferrer');
		expect(screen.getAllByRole('link')).toHaveLength(1);
		expect(within(screen.getByRole('row', { name: /Crude/ })).getByText('stale')).toBeVisible();
		expect(within(screen.getByRole('row', { name: /US cost/ })).queryByText('stale')).toBeNull();
	});

	it("shows a figure's note on a line of its own under it (NEWS-541)", () => {
		render(StoryModule, {
			props: {
				module: {
					id: 'f',
					kind: 'figures',
					title: 'Official figures',
					rows: [
						{ row: 'Prices', value: 'up 3.7%', source: 'BLS.gov', asOf: '2026-11-06', url: 'https://www.example.gov/report', note: 'BLS.gov cannot vouch for this.' },
						{ row: 'US cost', value: '$47B+', source: 'Pentagon', asOf: '2026-11-06' },
					],
				},
				storyId: 's',
				now: NOW,
			},
		});
		expect(screen.getAllByRole('row')).toHaveLength(3);
		expect(screen.getByRole('row', { name: 'BLS.gov cannot vouch for this.' })).toBeVisible();
		expect(screen.getByRole('link')).not.toHaveTextContent('vouch');
	});

	it('draws actors as groups with names', () => {
		render(StoryModule, {
			props: {
				module: { id: 'a', kind: 'actors', title: 'Key actors', rows: [{ group: 'Iran', names: ['Pezeshkian', 'Araghchi'] }] },
				storyId: 's',
				now: NOW,
			},
		});
		expect(screen.getByText('Iran')).toBeVisible();
		expect(screen.getByText('Pezeshkian, Araghchi')).toBeVisible();
	});
});

describe('the rail with modules (NEWS-456)', () => {
	it('draws modules, Breaking and Also in, and leaves the lead out', () => {
		renderOpen(StoryRail, {
			props: {
				rail: {
					...empty,
					modules: [{ ...fronts, lead: true }, watch(3)],
					breaking: [
						{ id: 'b1', occurredAt: '2026-11-18T10:00:00Z', headline: 'Drones intercepted', label: 'on_record', storyId: 's', entryId: 'e1' },
					],
					alsoIn: [{ tag: { slug: 'israel', name: 'Israel' }, stories: [{ id: 's2', title: "Israel's election" }] }],
				},
				entries: [],
				now: NOW,
				storyId: 's',
			},
		});
		expect(screen.queryByRole('heading', { name: 'Where things stand' })).not.toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'What to watch' })).toBeVisible();
		expect(screen.getByRole('heading', { name: 'BREAKING ABOUT THIS STORY' })).toBeVisible();
		expect(screen.getByRole('link', { name: 'Drones intercepted' })).toHaveAttribute('href', '/shell/story/s?entry=e1');
		expect(screen.getByText('ON RECORD')).toBeVisible();
		expect(screen.getByRole('heading', { name: 'ALSO IN' })).toBeVisible();
		expect(screen.getByRole('link', { name: "Israel's election" })).toHaveAttribute('href', '/shell/story/s2');
	});
});

describe('Breaking dates (NEWS-456)', () => {
	it('shows a Breaking item on its New York day', () => {
		renderOpen(StoryRail, {
			props: {
				rail: {
					...empty,
					breaking: [
						{ id: 'b', occurredAt: '2026-11-19T03:00:00.000Z', headline: 'Late', label: 'reported', storyId: null, entryId: null },
					],
				},
				entries: [],
				now: NOW,
			},
		});
		expect(screen.getByText('Nov 18')).toBeVisible();
	});
});

describe('the lead above the timeline (NEWS-456)', () => {
	const timeline = {
		id: 'story-1',
		role: 'hub' as const,
		status: 'active' as const,
		title: 'Iran war',
		nowSummary: 'Now line',
		nowUpdatedAt: null,
		cadence: null,
		hubId: null,
		hubTitle: null,
		categories: [],
		private: false,
		hasAccount: false,
		followState: null,
		readUpTo: null,
		lastOpenedAt: null,
		unchangedNote: null,
		earlierSummary: null,
		entries: [
			{
				id: 'e1',
				occurredAt: '2026-11-20',
				occurredUntil: null,
				precision: 'day' as const,
				label: 'reported' as const,
				headline: 'Hormuz entry',
				body: null,
				changes: [],
				citations: [],
				tags: [{ slug: 'hormuz', name: 'Hormuz' }],
			},
			{
				id: 'e2',
				occurredAt: '2026-11-19',
				occurredUntil: null,
				precision: 'day' as const,
				label: 'reported' as const,
				headline: 'Other entry',
				body: null,
				changes: [],
				citations: [],
				tags: [{ slug: 'talks', name: 'Talks' }],
			},
		],
	};

	it('draws a lead seats panel above the timeline, not in the rail', () => {
		// A wide screen (NEWS-456 chamber needs 360px or more).
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: !query.includes('max-width'), media: query }));
		const seat = {
			title: 'Knesset',
			segments: [
				{ name: 'Coalition', value: 64 },
				{ name: 'Opposition', value: 56 },
			],
			threshold: 61,
			total: 120,
			note: null,
			lead: true,
		};
		renderOpen(StoryTimeline, { props: { timeline, highlightId: null, rail: { ...empty, seats: [seat] } } });
		const lead = document.querySelector('[data-lead="seats"]');
		const section = document.querySelector('section.timeline');
		expect(lead).not.toBeNull();
		expect(lead?.compareDocumentPosition(section as Node) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
		expect(within(lead as HTMLElement).getByRole('heading', { name: 'Knesset' })).toBeVisible();
		expect(lead?.querySelectorAll('[data-seat]').length).toBe(120);
		expect(screen.getAllByRole('heading', { name: 'Knesset' })).toHaveLength(1);
		vi.unstubAllGlobals();
	});

	it('draws the lead module above the timeline, and a tap on a front picks its chip', async () => {
		renderOpen(StoryTimeline, {
			props: { timeline, highlightId: null, rail: { ...empty, modules: [{ ...fronts, lead: true }] } },
		});
		const lead = document.querySelector('[data-lead="fronts"]');
		const section = document.querySelector('section.timeline');
		expect(lead).not.toBeNull();
		expect(section).not.toBeNull();
		expect(lead?.compareDocumentPosition(section as Node) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
		expect(screen.getByRole('heading', { name: 'Where things stand' })).toBeVisible();
		await fireEvent.click(screen.getByRole('button', { name: /Hormuz: ADNOC ship hit/ }));
		expect(screen.getByRole('button', { name: /^Hormuz/, pressed: true })).toBeVisible();
		expect(screen.getByText('Hormuz entry')).toBeVisible();
		expect(screen.queryByText('Other entry')).not.toBeInTheDocument();
	});

	describe('a tap on a front does not mark the story read (NEWS-492)', () => {
		afterEach(() => {
			cleanup();
			vi.useRealTimers();
			vi.unstubAllGlobals();
		});

		/** A signed-in reader with both entries NEW, the read-place timer on a fake clock. */
		async function openSignedIn() {
			vi.useFakeTimers({
				toFake: ['Date', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
				shouldAdvanceTime: true,
			});
			vi.setSystemTime(NOW);
			const mock = installBriefFetchMock(() => jsonResponse(200, { ok: true, readUpTo: null, lastOpenedAt: null }));
			renderOpen(StoryTimeline, {
				props: {
					timeline: { ...timeline, hasAccount: true, readUpTo: '2026-11-18T00:00:00.000Z' },
					highlightId: null,
					rail: { ...empty, modules: [{ ...fronts, lead: true }] },
				},
			});
			// Let the open write (lastOpenedAt) settle, so only later writes are judged.
			await vi.advanceTimersByTimeAsync(50);
			return mock;
		}

		const readWrites = (mock: ReturnType<typeof installBriefFetchMock>) =>
			mock.calls.filter((call) => 'readUpTo' in ((call.body as object | undefined) ?? {}));
		const newMarks = () => document.querySelectorAll('article[data-new="true"]').length;

		it('sends no readUpTo and leaves the NEW marks, after the read timer would have fired', async () => {
			const mock = await openSignedIn();
			expect(newMarks()).toBe(2);
			const before = mock.calls.length;
			await fireEvent.click(screen.getByRole('button', { name: /Hormuz: ADNOC ship hit/ }));
			expect(screen.getByRole('button', { name: /^Hormuz/, pressed: true })).toBeVisible();
			await vi.advanceTimersByTimeAsync(FIT_OPEN_MS + 2_000);
			expect(mock.calls.slice(before)).toEqual([]);
			expect(readWrites(mock)).toEqual([]);
			expect(newMarks()).toBe(1);
			await fireEvent.click(screen.getByRole('button', { name: /^All/ }));
			expect(newMarks()).toBe(2);
			expect(screen.getAllByText('NEW')).toHaveLength(2);
		});

		it('turns New only off without a readUpTo write or cleared marks', async () => {
			const mock = await openSignedIn();
			await fireEvent.click(screen.getByRole('switch', { name: 'New only' }));
			expect(screen.getByRole('switch', { name: 'New only' })).toHaveAttribute('aria-checked', 'true');
			await fireEvent.click(screen.getByRole('button', { name: /Hormuz: ADNOC ship hit/ }));
			expect(screen.getByRole('switch', { name: 'New only' })).toHaveAttribute('aria-checked', 'false');
			await vi.advanceTimersByTimeAsync(FIT_OPEN_MS + 2_000);
			expect(readWrites(mock)).toEqual([]);
			expect(newMarks()).toBe(1);
		});
	});

	it('looks as today when no panel is marked lead', () => {
		renderOpen(StoryTimeline, { props: { timeline, highlightId: null, rail: { ...empty, modules: [fronts] } } });
		expect(document.querySelector('[data-lead]')).toBeNull();
	});
});

describe('the Earthquakes card (NEWS-556)', () => {
	const NIGHT = new Date('2026-12-31T02:45:00.000Z'); // 9:45 PM ET on Dec 30
	const row = (n: number, more: Record<string, unknown> = {}) => ({
		ids: [`us${n}`],
		magnitude: 5,
		place: `Place ${n}, Iran`,
		at: '2026-12-20T14:37:03.001Z',
		url: `https://earthquake.usgs.gov/earthquakes/eventpage/us${n}`,
		reviewed: true,
		...more,
	});
	const sent = (rows: unknown[], more: Record<string, unknown> = {}, payload: Record<string, unknown> = {}) => ({
		ok: true,
		...empty,
		modules: [
			{
				id: 'q',
				kind: 'quakes',
				title: 'Earthquakes · Iran and the Strait of Hormuz',
				payload: { minMagnitude: 4.5, days: 30, total: rows.length, rows, ...payload },
				checkedAt: '2026-12-31T02:30:00.000Z',
				...more,
			},
		],
	});
	const draw = (body: unknown) => renderOpen(StoryRail, { props: { rail: readStoryRail(body), entries: [], now: NIGHT } });

	it('shows size, place, time in ET and a link to USGS, and when it was checked', () => {
		draw(sent([row(1), row(2, { reviewed: false, type: 'explosion' })]));
		expect(screen.getByRole('heading', { name: 'Earthquakes · Iran and the Strait of Hormuz' })).toBeVisible();
		const [first, second] = screen.getAllByRole('listitem');
		expect(first).toHaveTextContent('Magnitude 5.0 Place 1, Iran Sun Dec 20, 9:37 AM ET USGS');
		expect(first).not.toHaveTextContent('reviewed');
		expect(second).toHaveTextContent('Sun Dec 20, 9:37 AM ET · explosion · not yet reviewed');
		const link = within(first!).getByRole('link', { name: 'USGS' });
		expect(link).toHaveAttribute('href', 'https://earthquake.usgs.gov/earthquakes/eventpage/us1');
		expect(link).toHaveAttribute('target', '_blank');
		expect(screen.getByText('Magnitude 4.5 and up, last 30 days')).toBeVisible();
		expect(screen.getByText('Checked with USGS at 9:30 PM ET')).toBeVisible();
	});

	it('shows five rows, then all of them, and says when more were measured than it holds', async () => {
		draw(sent(Array.from({ length: 7 }, (_, i) => row(i)), {}, { total: 9 }));
		expect(screen.getAllByRole('listitem')).toHaveLength(5);
		await fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
		expect(screen.getAllByRole('listitem')).toHaveLength(7);
		expect(screen.getByRole('button', { name: 'Show fewer' })).toBeVisible();
		expect(screen.getByText('Magnitude 4.5 and up, last 30 days (the newest 7 of 9)')).toBeVisible();
	});

	it('a quiet month and a stopped feed never look the same', () => {
		draw(sent([]));
		expect(screen.getByText('None of magnitude 4.5 or more in the last 30 days')).toBeVisible();
		expect(screen.getByText('Checked with USGS at 9:30 PM ET')).toBeVisible();
		cleanup();
		draw(sent([], { checkedAt: '2026-12-30T19:00:00.000Z' }));
		expect(screen.getByText('Not checked since Dec 30, 2:00 PM ET')).toBeVisible();
	});

	it('a page left open past midnight dates its check, and does not call the feed stopped', async () => {
		vi.useFakeTimers({ now: NIGHT });
		try {
			draw(sent([]));
			await vi.advanceTimersByTimeAsync(15 * 3600_000);
			expect(screen.getByText('Checked with USGS Dec 30, 9:30 PM ET')).toBeVisible();
			expect(screen.queryByText(/Not checked/)).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it('says so when the time of the last check is missing, a day old, or from last year', () => {
		expect(quakesChecked(null, NIGHT)).toEqual({ text: 'Last check with USGS not known', late: true });
		const midnight = new Date('2026-12-31T05:20:00.000Z'); // 12:20 AM ET on Dec 31
		expect(quakesChecked('2026-12-31T04:50:00.000Z', midnight).text).toBe('Checked with USGS Dec 30, 11:50 PM ET');
		expect(quakesChecked('2026-12-31T02:20:00.000Z', midnight).late).toBe(false);
		expect(quakesChecked('2026-12-31T02:19:59.000Z', midnight).late).toBe(true);
		expect(formatQuakeTime('2026-12-20T14:37:03.001Z', new Date('2027-01-02T12:00:00Z'))).toBe('Sun Dec 20, 2026, 9:37 AM ET');
	});

	it('draws a quake listed twice, rather than break the page', () => {
		draw(sent([row(1), row(1)]));
		expect(screen.getAllByRole('listitem')).toHaveLength(2);
	});

	it('leaves the card out when it cannot read a row, rather than list fewer', () => {
		for (const bad of [{ url: 'javascript:alert(1)' }, { at: 'yesterday' }, { magnitude: null }]) {
			expect(readStoryRail(sent([row(1), row(2, bad)]))?.modules).toEqual([]);
		}
	});
});
