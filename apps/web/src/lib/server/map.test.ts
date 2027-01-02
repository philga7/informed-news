import { expect, it } from 'vitest';
import type { MapLead } from '$lib/sitrep/types';
import { drawMap } from './map';

const base: Pick<MapLead, 'kind' | 'places'> = { kind: 'map', places: [] };
const maps: [string, MapLead][] = [
	['a small area', { ...base, view: [-85.6, 18.9, -73.4, 25.4], focus: ['Cuba'] }],
	['a wide area', { ...base, view: [31.5, 12.2, 63.5, 38.5], focus: ['Iran'] }],
];

it.each(maps)('draws %s with its country bright and the sea left empty', (_name, lead) => {
	const { land, focus } = drawMap(lead);
	expect(focus).toMatch(/^M/);
	expect(land).toMatch(/^M/);
	// A shape that covers the whole box would paint the sea as land.
	const corners = ['-20,-20', '780,-20', '780,450', '-20,450'];
	for (const shape of `${land}${focus}`.split('Z')) {
		expect(corners.every((corner) => shape.includes(corner))).toBe(false);
	}
});

it('refuses a country it cannot find', () => {
	expect(() => drawMap({ ...base, view: [-85.6, 18.9, -73.4, 25.4], focus: ['Cubaa'] })).toThrow(/Cubaa/);
});

it('puts a place where it is', () => {
	const place = { name: 'x', side: 'left', tone: 'red' } as const;
	const { places } = drawMap({
		...base,
		focus: [],
		view: [-10, -5, 10, 5],
		places: [
			{ ...place, key: 'middle', lon: 0, lat: 0 },
			{ ...place, key: 'north-west', lon: -5, lat: 2 },
		],
	});
	expect(places[0]?.x).toBeCloseTo(50);
	expect(places[0]?.y).toBeCloseTo(50);
	expect(places[1]?.x).toBeCloseTo(25);
	expect(places[1]?.y).toBeLessThan(50);
});
