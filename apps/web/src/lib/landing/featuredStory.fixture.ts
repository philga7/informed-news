import type { FeaturedStory } from './featuredStory';

/** A featured story as GET /api/public/featured answers (NEWS-486), for the shell tests. */
export const FEATURED: FeaturedStory = {
	id: 's-spacex',
	title: "SpaceX's nationwide cell network",
	status: 'developing',
	cadence: 'daily',
	entryCount: 14,
	firstEntryAt: '2026-11-02T00:00:00.000Z',
	firstEntryPrecision: 'day',
	nowSummary: 'The FCC granted the waiver; carriers have not said when service starts.',
	latestEntryAt: '2026-12-20T13:00:00.000Z',
	latestEntryPrecision: 'time',
	entries: [
		{
			headline: 'FCC grants the spectrum waiver',
			label: 'official',
			occurredAt: '2026-12-20T13:00:00.000Z',
			precision: 'time',
			sources: [{ outlet: 'FCC', url: 'https://www.fcc.gov/document/waiver' }],
		},
		{
			headline: 'A carrier is said to be close to a deal',
			label: 'single_outlet',
			occurredAt: '2026-12-19T22:30:00.000Z',
			precision: 'time',
			sources: [{ outlet: 'The Information', url: null }],
		},
	],
};
