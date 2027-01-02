import { describe, expect, it } from 'vitest';
import { readStory } from './read-story';
import { LEADS, sampleStory } from './sample';

/** A sample story, as JSON, with one thing changed. */
function changed(change: (story: any) => void, lead = LEADS[0]) {
	const story = structuredClone(sampleStory(lead));
	change(story);
	return story;
}

describe('readStory', () => {
	it.each(LEADS.map((lead) => [lead.kind, lead] as const))('accepts a story that leads with %s', (_kind, lead) => {
		const story = sampleStory(lead);
		expect(readStory(JSON.parse(JSON.stringify(story)))).toEqual(story);
	});

	it.each<[string, (story: any) => void, RegExp]>([
		['a label that does not exist', (s) => (s.entries[0].label = 'Verified'), /entries\[0\]\.label/],
		['a link that runs a script', (s) => (s.entries[1].sources[0].url = 'javascript:alert(1)'), /entries\[1\]\.sources\[0\]\.url/],
		['a record link that runs a script', (s) => (s.records[0].url = 'javascript:alert(1)'), /records\[0\]\.url/],
		['a day that does not exist', (s) => (s.entries[0].day = '2026-02-30'), /entries\[0\]\.day/],
		['a check time with no zone', (s) => (s.checkedAt = '2026-06-03T13:05:00'), /checkedAt/],
		['entries out of order', (s) => s.entries.reverse(), /newest first/],
		['the same entry twice', (s) => s.entries.push(s.entries[2]), /different id/],
		['no entries', (s) => (s.entries = []), /at least one entry/],
		['an entry for a part that is not in the visual', (s) => (s.entries[0].parts = ['z']), /parts\[0\]/],
		['a part with no entry behind it', (s) => (s.entries[1].parts = ['a']), /an entry for "b"/],
		['a point that rests on a missing entry', (s) => (s.standing.points[0].entries = ['gone']), /points\[0\]\.entries/],
		['a place off the map', (s) => (s.lead.places[0].lon = 30), /inside the view/],
		['an entry that ends before it starts', (s) => (s.entries[0].until = '2020-01-01'), /entries\[0\]\.until/],
		['a visual with nothing to tap', (s) => ((s.lead.places = []), s.entries.forEach((e: any) => (e.parts = []))), /at least one part/],
		['an address with spaces', (s) => (s.slug = 'the harbor'), /slug/],
	])('refuses %s', (_name, change, message) => {
		expect(() => readStory(changed(change))).toThrow(message);
	});

	it('refuses a connection to nobody', () => {
		expect(() => readStory(changed((s) => (s.lead.links[1].to = 'z'), LEADS[1]))).toThrow(/links\[1\]\.to/);
	});
});
