import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import StoryRail from './StoryRail.svelte';
import {
	entriesPerDay,
	formatStoryDate,
	formatStoryDateRange,
	httpCitation,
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
		render(StoryRail, {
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

		const related = screen.getByRole('link', { name: 'Iran war' });
		expect(related).toHaveAttribute('href', '/shell/story/hub-1');
		expect(screen.getByText('Hub. Netanyahu keeps war powers as caretaker')).toBeVisible();
		expect(screen.getByText('Hub. Netanyahu keeps war powers as caretaker').closest('a')).toBeNull();
	});

	it('does not link a javascript citation url', () => {
		expect(httpCitation('javascript:alert(1)')).toBe(false);
		expect(httpCitation('https://toi.example/1')).toBe(true);
		render(StoryRail, {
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
		const { container } = render(StoryRail, {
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
