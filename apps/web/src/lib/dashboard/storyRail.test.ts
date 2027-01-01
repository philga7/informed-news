import { render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openCards, renderOpen } from './openCards';
import StoryRail from './StoryRail.svelte';
import {
	entriesPerDay,
	entryChart,
	formatStoryDate,
	formatStoryDateRange,
	httpCitation,
	isStoryRail,
	type StoryRail as Rail,
} from './storyRail';

const NOW = new Date('2026-11-26T15:00:00.000Z');

const empty: Rail = {
	seats: [],
	dates: [],
	sources: { groups: [], note: null },
	related: [],
};

describe('story rail dates and chart', () => {
	it('formats calendar dates the same way in every timezone', () => {
		expect(formatStoryDate('2026-11-17', NOW)).toBe('Tue Nov 17');
		expect(formatStoryDate('2025-11-17', NOW)).toBe('Mon Nov 17, 2025');
		expect(formatStoryDateRange('2026-11-17', '2026-11-18', NOW)).toBe('Nov 17-18');
		expect(formatStoryDateRange('2026-11-30', '2026-12-02', NOW)).toBe('Nov 30-Dec 2');
		expect(formatStoryDateRange('2026-12-30', '2027-01-02', NOW)).toBe('Dec 30, 2026-Jan 2, 2027');
	});

	it('buckets a day-precision entry on its UTC date and fills the days between', () => {
		const buckets = entriesPerDay([
			{ occurredAt: '2026-11-18', precision: 'day' },
			{ occurredAt: '2026-11-18T00:00:00.000Z', precision: 'day' },
			{ occurredAt: '2026-11-20', precision: 'day' },
		]);
		expect(buckets.map((bucket) => bucket.date)).toEqual(['2026-11-18', '2026-11-19', '2026-11-20']);
		expect(buckets.map((bucket) => bucket.count)).toEqual([2, 0, 1]);
	});

	it('buckets a timed entry on the viewer local day', () => {
		const iso = '2026-12-03T03:30:00.000Z';
		const buckets = entriesPerDay([{ occurredAt: iso, precision: 'time' }]);
		const date = new Date(iso);
		const month = String(date.getMonth() + 1).padStart(2, '0');
		const day = String(date.getDate()).padStart(2, '0');
		const local = `${date.getFullYear()}-${month}-${day}`;
		expect(buckets.map((bucket) => bucket.date)).toEqual([local]);
		const known: Record<string, string> = {
			'America/New_York': '2026-12-02',
			UTC: '2026-12-03',
			'Asia/Tokyo': '2026-12-03',
		};
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		const want = known[zone];
		if (want !== undefined) expect(local).toBe(want);
	});
});

function days(first: string, count: number): { occurredAt: string; precision: 'day' }[] {
	const start = Date.parse(`${first}T00:00:00.000Z`);
	return Array.from({ length: count }, (_, index) => ({
		occurredAt: new Date(start + index * 86_400_000).toISOString().slice(0, 10),
		precision: 'day' as const,
	}));
}

function ends(first: string, last: string): { occurredAt: string; precision: 'day' }[] {
	return [
		{ occurredAt: first, precision: 'day' },
		{ occurredAt: last, precision: 'day' },
	];
}

describe('entries chart buckets on long stories (NEWS-330)', () => {
	it('keeps one bar a day up to a 60-day span', () => {
		const chart = entryChart(ends('2026-01-01', '2026-03-02'));
		expect(chart.unit).toBe('day');
		expect(chart.buckets).toHaveLength(61);
	});

	it('switches to weekly bars, Monday to Sunday, after 60 days', () => {
		// 2026-01-01 is a Thursday; its week starts Mon Dec 29, 2025.
		const chart = entryChart([...ends('2026-01-01', '2026-03-03'), ...days('2026-01-04', 2)]);
		expect(chart.unit).toBe('week');
		expect(chart.buckets[0]).toEqual({ date: '2025-12-29', count: 2 });
		expect(chart.buckets[1]).toEqual({ date: '2026-01-05', count: 1 });
		expect(chart.buckets[chart.buckets.length - 1]).toEqual({ date: '2026-03-02', count: 1 });
		expect(chart.buckets).toHaveLength(10);
		expect(chart.buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(4);
	});

	it('keeps weekly bars up to a 365-day span, then switches to monthly bars', () => {
		expect(entryChart(ends('2025-01-01', '2026-01-01')).unit).toBe('week');
		const chart = entryChart([...ends('2025-01-01', '2026-01-02'), { occurredAt: '2025-01-20', precision: 'day' }]);
		expect(chart.unit).toBe('month');
		expect(chart.buckets[0]).toEqual({ date: '2025-01-01', count: 2 });
		expect(chart.buckets[1]).toEqual({ date: '2025-02-01', count: 0 });
		expect(chart.buckets[chart.buckets.length - 1]).toEqual({ date: '2026-01-01', count: 1 });
		expect(chart.buckets).toHaveLength(13);
	});

	it('titles the chart by its bars and labels the axis to match', () => {
		renderOpen(StoryRail, { props: { rail: empty, entries: ends('2025-01-01', '2026-01-02'), now: NOW } });
		expect(screen.getByRole('heading', { name: 'ENTRIES PER MONTH' })).toBeVisible();
		expect(screen.getByText('Jan 2025')).toBeVisible();
		expect(screen.getByText('Jan 2026')).toBeVisible();
		expect(screen.getByRole('img', { name: 'Entries per month from Jan 2025 to Jan 2026' })).toBeVisible();
		expect(document.querySelectorAll('[data-day]')).toHaveLength(13);
	});

	it('titles a weekly chart ENTRIES PER WEEK', () => {
		renderOpen(StoryRail, { props: { rail: empty, entries: ends('2026-01-01', '2026-03-03'), now: NOW } });
		expect(screen.getByRole('heading', { name: 'ENTRIES PER WEEK' })).toBeVisible();
		expect(screen.getByRole('img', { name: 'Entries per week from Dec 29, 2025 to Mar 2, 2026' })).toBeVisible();
	});
});

describe('seats total (NEWS-330)', () => {
	function seatsRail(total: number | null | undefined): Rail {
		const panel: Rail['seats'][number] = {
			title: 'Seats',
			segments: [
				{ name: 'Netanyahu bloc', value: 53 },
				{ name: 'Eisenkot bloc', value: 48 },
			],
			threshold: 61,
			note: null,
		};
		if (total !== undefined) panel.total = total;
		return { ...empty, seats: [panel] };
	}

	function markLeft(): string {
		const mark = document.querySelector('[data-threshold="true"]');
		if (!(mark instanceof HTMLElement)) throw new Error('no mark');
		return mark.style.left;
	}

	it('places the mark at the threshold share of the total, and leaves the rest of the bar empty', () => {
		renderOpen(StoryRail, { props: { rail: seatsRail(120), entries: [], now: NOW } });
		expect(markLeft()).toBe(`${(61 / 120) * 100}%`);
		const rest = document.querySelector('[data-rest="true"]');
		expect(rest).toBeInstanceOf(HTMLElement);
		expect((rest as HTMLElement).style.flex).toMatch(/^19\b/);
		expect(screen.getByRole('img', { name: /threshold 61, total 120/ })).toBeVisible();
	});

	it('without a total, the bar is the segments and the mark is at threshold over their sum', () => {
		renderOpen(StoryRail, { props: { rail: seatsRail(null), entries: [], now: NOW } });
		expect(markLeft()).toBe(`${(61 / 101) * 100}%`);
		expect(document.querySelector('[data-rest="true"]')).toBeNull();
	});

	it('reads a rail with and without the total field', () => {
		const base = { ok: true, ...empty };
		const seat = { title: 'S', segments: [{ name: 'A', value: 1 }], threshold: null, note: null };
		expect(isStoryRail({ ...base, seats: [seat] })).toBe(true);
		expect(isStoryRail({ ...base, seats: [{ ...seat, total: 5 }] })).toBe(true);
		expect(isStoryRail({ ...base, seats: [{ ...seat, total: null }] })).toBe(true);
		expect(isStoryRail({ ...base, seats: [{ ...seat, total: 'all' }] })).toBe(false);
	});
});

describe('Story rail panels', () => {
	it('draws seats, dates, the chart, sources, and related stories', () => {
		const rail: Rail = {
			seats: [
				{
					title: 'Seats - 26th Knesset',
					segments: [
						{ name: 'Coalition', value: 58 },
						{ name: 'Opposition', value: 52 },
					],
					threshold: 61,
					note: '61 to govern - neither bloc has it',
				},
				{
					title: 'Seats - earlier',
					segments: [{ name: 'Bloc', value: 10 }],
					threshold: null,
					note: null,
				},
			],
			dates: [{ startsOn: '2026-11-17', endsOn: '2026-11-18', label: 'Committee hearings on the bill' }],
			sources: {
				groups: [
					{
						label: 'Israeli outlets',
						outlets: [
							{ name: 'Times of Israel', count: 4, url: 'https://toi.example/1' },
							{ name: 'No link', count: 1, url: null },
						],
					},
				],
				note: 'Blocked on Nov 8 check: AP (Cloudflare). Not a refutation.',
			},
			related: [{ id: 'hub-1', title: 'Iran war', note: 'Hub. Netanyahu keeps war powers as caretaker' }],
		};
		renderOpen(StoryRail, {
			props: {
				rail,
				now: NOW,
				entries: [
					{ occurredAt: '2026-10-27', precision: 'day' },
					{ occurredAt: '2026-11-12', precision: 'day' },
				],
			},
		});

		expect(screen.getByRole('complementary', { name: 'Story details' })).toBeVisible();
		expect(screen.getByRole('heading', { name: 'Seats - 26th Knesset' })).toBeVisible();
		expect(screen.getByRole('heading', { name: 'Seats - earlier' })).toBeVisible();
		expect(screen.getByText('Coalition 58')).toBeVisible();
		expect(screen.getByText('Opposition 52')).toBeVisible();
		expect(screen.getByText('61 to govern - neither bloc has it')).toBeVisible();
		expect(document.querySelector('[data-threshold="true"]')).not.toBeNull();
		expect(screen.getByRole('img', { name: /Coalition 58, Opposition 52, threshold 61/ })).toBeVisible();

		expect(screen.getByText('Nov 17-18')).toBeVisible();
		expect(screen.getByText('Committee hearings on the bill')).toBeVisible();

		expect(document.querySelectorAll('[data-day]')).toHaveLength(17);
		expect(document.querySelector('[data-day="2026-11-12"]')).toHaveAttribute('data-latest', 'true');
		expect(screen.getByText('Oct 27')).toBeVisible();
		expect(screen.getByText('Nov 12')).toBeVisible();

		expect(screen.getByText('Israeli outlets')).toBeVisible();
		expect(screen.getByRole('link', { name: 'Times of Israel 4' })).toHaveAttribute('href', 'https://toi.example/1');
		expect(screen.getByText('No link 1')).toBeVisible();
		expect(screen.queryByRole('link', { name: 'No link 1' })).not.toBeInTheDocument();
		expect(screen.getByText('Blocked on Nov 8 check: AP (Cloudflare). Not a refutation.')).toBeVisible();

		expect(screen.getByRole('heading', { name: 'RELATED' })).toBeVisible();
		expect(screen.queryByRole('heading', { name: /ARTIFACTS/i })).not.toBeInTheDocument();
		const related = screen.getByRole('link', { name: 'Iran war' });
		expect(related).toHaveAttribute('href', '/shell/story/hub-1');
		expect(screen.getByText('Hub. Netanyahu keeps war powers as caretaker')).toBeVisible();
		expect(screen.getByText('Hub. Netanyahu keeps war powers as caretaker').closest('a')).toBeNull();
	});

	it('does not link a javascript citation url', () => {
		expect(httpCitation('javascript:alert(1)')).toBe(false);
		expect(httpCitation('https://toi.example/1')).toBe(true);
		renderOpen(StoryRail, {
			props: {
				rail: {
					...empty,
					sources: {
						groups: [{ label: 'Official', outlets: [{ name: 'Bad', count: 1, url: 'javascript:alert(1)' }] }],
						note: null,
					},
				},
				entries: [],
				now: NOW,
			},
		});
		expect(screen.getByText('Bad 1')).toBeVisible();
		expect(screen.queryByRole('link', { name: 'Bad 1' })).not.toBeInTheDocument();
	});

	it('hides an empty rail, a note with no sources, and a story with no entries', () => {
		const { container } = renderOpen(StoryRail, {
			props: {
				rail: { ...empty, sources: { groups: [], note: 'Only a note' } },
				entries: [],
				now: NOW,
			},
		});
		expect(container.querySelector('.story-rail')).toBeNull();
		expect(screen.queryByText('Only a note')).not.toBeInTheDocument();
		expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
	});
});

describe('the rail in cards (NEWS-571)', () => {
	const full: Rail = {
		...empty,
		seats: [{ title: 'Seats', segments: [{ name: 'Bloc', value: 10 }], threshold: null, note: null }],
		modules: [{ id: 'w', kind: 'watch', title: 'What to watch · Gulf', items: ['One'] }],
		dates: [
			{ startsOn: '2026-11-30', endsOn: null, label: 'Speaker vote' },
			{ startsOn: '2026-12-09', endsOn: '2026-12-11', label: 'Summit' },
		],
		breaking: [{ id: 'b', occurredAt: '2026-11-18T10:00:00Z', headline: 'B', label: 'on_record', storyId: null, entryId: null }],
		cfp: [{ id: 'c', roundupAt: '2026-11-18T10:00:00Z', title: 'C', url: null, sourceName: null }],
		artifacts: [{ id: 'a', type: 'Filing', title: 'F', issuer: 'I', url: 'https://x.example', date: null, reference: null }],
		sources: { groups: [{ label: null, outlets: [{ name: 'AP', count: 2, url: null }, { name: 'BBC', count: 1, url: null }] }], note: null },
		related: [{ id: 's2', title: 'Two', note: '' }],
		alsoIn: [{ tag: { slug: 't', name: 'T' }, stories: [{ id: 's2', title: 'Two' }, { id: 's3', title: 'Three' }] }],
	};
	const entries = [{ occurredAt: '2026-11-12', precision: 'day' as const }];
	const cards = () => [...document.querySelectorAll('.story-rail details')];

	it('puts every panel in five closed cards, each saying what is inside', () => {
		render(StoryRail, { props: { rail: full, entries, now: NOW, storyId: 's' } });
		expect(cards().map((card) => card.querySelector('summary')?.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			'Key details Seats · What to watch',
			'Next dates Mon Nov 30 · Speaker vote · 1 more',
			'In the news 1 breaking · 1 CFP item',
			'Sources and records 1 record · 2 outlets · Entries per day',
			'Related stories 2 stories',
		]);
		for (const card of cards()) expect(card).not.toHaveAttribute('open');
		expect(screen.getByText('Speaker vote')).not.toBeVisible();
	});

	it('leaves out a card with nothing in it', () => {
		render(StoryRail, { props: { rail: { ...empty, dates: full.dates }, entries: [], now: NOW } });
		expect(cards()).toHaveLength(1);
		expect(screen.getByRole('region', { name: 'Next dates' })).toBeVisible();
	});

	it('keeps an opened card open on a new read, and closes it on another story', async () => {
		const view = render(StoryRail, { props: { rail: full, entries, now: NOW, storyId: 's' } });
		openCards();
		await view.rerender({ rail: { ...full, dates: [...full.dates] }, storyId: 's' });
		expect(cards().every((card) => card.hasAttribute('open'))).toBe(true);
		await view.rerender({ rail: full, storyId: 'other' });
		expect(cards().some((card) => card.hasAttribute('open'))).toBe(false);
	});
});

describe('seats drawn as a chamber (NEWS-456)', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	/** A screen this many pixels wide: answers min-width and max-width queries as a browser would. */
	function screenWidth(px: number): void {
		vi.stubGlobal('matchMedia', (query: string) => {
			const min = /min-width:\s*(\d+)px/.exec(query);
			const max = /max-width:\s*([\d.]+)rem/.exec(query);
			const matches = min !== null ? px >= Number(min[1]) : max !== null ? px <= Number(max[1]) * 16 : false;
			return { matches, media: query };
		});
	}

	function knesset(total: number | null = 120): Rail {
		return {
			...empty,
			seats: [
				{
					title: '26th Knesset',
					segments: [
						{ name: 'Coalition', value: 58 },
						{ name: 'Opposition', value: 52 },
					],
					threshold: 61,
					total,
					note: '61 to govern: neither bloc has it.',
				},
			],
		};
	}

	it('draws one seat per seat, coalition from the left, unheld in the middle, with the threshold label', async () => {
		screenWidth(1280);
		renderOpen(StoryRail, { props: { rail: knesset(), entries: [], now: NOW } });
		await vi.waitFor(() => expect(document.querySelector('[data-seats="chamber"]')).not.toBeNull());
		const seats = [...document.querySelectorAll('[data-seat]')].map((seat) => seat.getAttribute('data-seat'));
		expect(seats).toHaveLength(120);
		expect(seats.slice(0, 58).every((value) => value === '0')).toBe(true);
		expect(seats.slice(58, 68).every((value) => value === 'unheld')).toBe(true);
		expect(seats.slice(68).every((value) => value === '1')).toBe(true);
		expect(document.querySelector('[data-threshold-label="true"]')).toHaveTextContent('61');
		expect(screen.getByText('to govern')).toBeInTheDocument();
		expect(screen.getByRole('img', { name: /Coalition 58, Opposition 52, threshold 61, total 120/ })).toBeVisible();
		expect(document.querySelector('[data-unheld="true"]')).toHaveTextContent('Unheld 10');
		expect(screen.getByText('61 to govern: neither bloc has it.')).toBeVisible();
		expect(document.querySelector('[data-seats="bar"]')).toBeNull();
	});

	it('draws a chamber on a 390px phone', async () => {
		screenWidth(390);
		renderOpen(StoryRail, { props: { rail: knesset(), entries: [], now: NOW } });
		await vi.waitFor(() => expect(document.querySelector('[data-seats="chamber"]')).not.toBeNull());
	});

	it('draws the bar on a phone under 360px', async () => {
		screenWidth(320);
		renderOpen(StoryRail, { props: { rail: knesset(), entries: [], now: NOW } });
		await vi.waitFor(() => expect(document.querySelector('[data-seats="bar"]')).not.toBeNull());
		expect(document.querySelector('[data-seats="chamber"]')).toBeNull();
	});

	it('draws the bar for a chamber over 650 seats', async () => {
		screenWidth(1280);
		const rail = knesset(651);
		renderOpen(StoryRail, { props: { rail, entries: [], now: NOW } });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(document.querySelector('[data-seats="bar"]')).not.toBeNull();
		expect(document.querySelector('[data-seats="chamber"]')).toBeNull();
	});

	it('draws the bar when a seat count is not a whole number', async () => {
		screenWidth(1280);
		const rail = knesset(120);
		const panel = rail.seats[0];
		if (panel !== undefined) panel.segments = [{ name: 'Coalition', value: 60.5 }, { name: 'Opposition', value: 49.5 }];
		renderOpen(StoryRail, { props: { rail, entries: [], now: NOW } });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(document.querySelector('[data-seats="bar"]')).not.toBeNull();
		expect(document.querySelector('[data-seats="chamber"]')).toBeNull();
	});

	it('draws exactly 650 seats as a chamber', async () => {
		screenWidth(1280);
		renderOpen(StoryRail, { props: { rail: knesset(650), entries: [], now: NOW } });
		await vi.waitFor(() => expect(document.querySelectorAll('[data-seat]')).toHaveLength(650));
	});

	it('leaves out the threshold label when no threshold was sent', async () => {
		screenWidth(1280);
		const rail = knesset();
		const panel = rail.seats[0];
		if (panel !== undefined) panel.threshold = null;
		renderOpen(StoryRail, { props: { rail, entries: [], now: NOW } });
		await vi.waitFor(() => expect(document.querySelector('[data-seats="chamber"]')).not.toBeNull());
		expect(document.querySelector('[data-threshold-label="true"]')).toBeNull();
	});
});
