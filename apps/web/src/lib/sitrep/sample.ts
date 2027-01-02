import type { Entry, Lead, Story } from './types';

/** Made-up stories for tests, one for each kind of lead visual. */
export const LEADS: Lead[] = [
	{
		kind: 'map',
		view: [-10, 36, 4, 44],
		focus: ['Spain'],
		places: [
			{ key: 'a', name: 'Madrid', note: 'council vote', lon: -3.7, lat: 40.4, side: 'right', tone: 'red' },
			{ key: 'b', name: 'Lisbon', lon: -9.1, lat: 38.7, side: 'left', tone: 'amber' },
		],
	},
	{
		kind: 'connections',
		center: { name: 'The harbor', note: 'Owner' },
		nodes: [
			{ key: 'a', name: 'The council', note: 'Voted', tone: 'amber' },
			{ key: 'b', name: 'The builder', note: 'Left', tone: 'plain' },
		],
		links: [{ from: 'a', tone: 'amber', ended: false }, { from: 'b', to: 'a', tone: 'plain', ended: true }],
	},
	{
		kind: 'steps',
		starts: [{ key: 'a', name: 'First court', note: 'May 1', state: 'done' }],
		steps: [
			{ key: 'b', name: 'Appeal', note: 'Jun 1', state: 'done' },
			{ key: 'c', name: 'Ruling', note: 'No date set', state: 'open' },
		],
		beside: { key: 'd', name: 'Another case', note: 'Jul 1' },
	},
	{
		kind: 'number',
		value: '3%',
		name: 'Harbor fee',
		unit: '%',
		levels: [{ low: 2, high: 2 }, { low: 3, high: 3, key: 'a', date: 'Jun 1', note: 'Up 1' }],
		projected: { value: 4, note: 'projected' },
	},
];

const KEYS = { map: ['a', 'b'], connections: ['a', 'b'], steps: ['a', 'b', 'c', 'd'], number: ['a'] };

export function sampleStory(lead: Lead = LEADS[0]!, slug = 'harbor'): Story {
	const entry = (n: number, day: string, parts: string[], more: Partial<Entry> = {}): Entry => ({
		id: `${slug}-${n}`,
		day,
		until: null,
		label: 'Official',
		headline: `Headline ${n}`,
		body: `Body ${n}`,
		parts,
		sources: [{ name: 'Harbor office', url: 'https://example.com/a?b=1&c=2' }],
		...more,
	});
	return {
		slug,
		title: 'The harbor',
		status: 'developing',
		lead,
		standing: { byAi: '2026-06-02T12:00:00.000Z', points: [{ text: 'The council voted.', label: 'Official', entries: [`${slug}-2`] }] },
		checkedAt: '2026-06-03T13:05:00.000Z',
		nextCheckAt: null,
		figures: [{ value: '12', name: 'Ships', source: 'Harbor office', url: null, asOf: '2026-06-01' }],
		dates: [{ day: '2026-07-01', until: '2026-07-02', text: 'Next vote' }],
		records: [{ title: 'The order', issuer: 'The council', url: 'https://example.com/order', day: null }],
		entries: [
			entry(3, '2026-06-03', [], { label: 'Claim · no evidence shown', headline: '<b>Bold</b> claim', sources: [{ name: 'A post', url: null }] }),
			entry(2, '2026-06-02', KEYS[lead.kind], { until: '2026-06-03' }),
			entry(1, '2026-06-02', [], { body: null }),
		],
	};
}
