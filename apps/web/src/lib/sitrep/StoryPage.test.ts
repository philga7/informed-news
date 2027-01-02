import { render } from 'svelte/server';
import { expect, it } from 'vitest';
import { drawMap } from '$lib/server/map';
import { leadKeys } from './read-story';
import { LEADS, sampleStory } from './sample';
import StoryPage from './StoryPage.svelte';

it.each(LEADS.map((lead) => [lead.kind, lead] as const))('shows every entry with its label and source, led by %s', (_kind, lead) => {
	const story = { ...sampleStory(lead), nextCheckAt: '2026-06-04T13:00:00.000Z' };
	const { body } = render(StoryPage, {
		props: { story, map: lead.kind === 'map' ? drawMap(lead) : null, others: [], now: '2026-06-05T00:00:00.000Z' },
	});
	expect(body.match(/aria-pressed="false"/g)?.length).toBeGreaterThanOrEqual(leadKeys(lead).length);
	expect(body).toContain('&lt;b>Bold&lt;/b> claim');
	expect(body).not.toContain('<b>Bold</b>');
	expect(body).toContain('Claim · no evidence shown');
	expect(body).toContain('No source link for this entry');
	expect(body).toContain('href="https://example.com/a?b=1&amp;c=2"');
	expect(body).toContain('Written by AI from the entries');
	expect(body).toContain('Checked Jun 3, 9:05 AM ET');
	expect(body).toContain('Late, next check was due Jun 4, 9:00 AM ET');
	// Every row starts closed.
	expect(body).not.toMatch(/<details[^>]* open/);
});

it('drops a coming date once its last day has passed in New York', () => {
	const story = sampleStory(LEADS[1]);
	const at = (now: string) => render(StoryPage, { props: { story, map: null, others: [], now } }).body;
	expect(at('2026-07-03T03:00:00.000Z')).toContain('Next vote');
	expect(at('2026-07-03T05:00:00.000Z')).not.toContain('Next vote');
});
