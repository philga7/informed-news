import { geoArea, geoMercator, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import fine from 'world-atlas/countries-10m.json';
import coarse from 'world-atlas/countries-50m.json';
import type { DrawnMap, MapLead } from '$lib/sitrep/types';

const WIDTH = 760;
const HEIGHT = 430;
const EDGE = 20;

/** West, south, east and north of an outline. */
function box(outline: number[][]): [number, number, number, number] {
	const lons = outline.map(([lon = 0]) => lon);
	const lats = outline.map(([, lat = 0]) => lat);
	return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

/**
 * Every country as separate shapes. A few islets in the file have collapsed to a line, which
 * reads as the whole globe less that islet and would paint the sea as land, so they are left out.
 */
const separate = (world: typeof fine) => feature(world, world.objects.countries).features.flatMap(({ geometry, properties }) => {
	const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
	return polygons
		.map((coordinates) => ({ country: properties.name, shape: { type: 'Polygon' as const, coordinates } }))
		.filter(({ shape }) => geoArea(shape) < 2 * Math.PI)
		.map((one) => ({ ...one, box: box(one.shape.coordinates[0] ?? []) }));
});

const outlines = { fine: separate(fine), coarse: separate(coarse) };
/** Degrees across. Wider than this, the fine outlines only add weight to the page. */
const WIDE = 20;

/** Draws a map lead from Natural Earth outlines, so any place in the world needs only its coordinates. */
export function drawMap(lead: MapLead): DrawnMap {
	const [west, south, east, north] = lead.view;
	const projection = geoMercator()
		.fitExtent(
			[
				[0, 0],
				[WIDTH, HEIGHT],
			],
			{
				type: 'MultiPoint',
				coordinates: [
					[west, south],
					[east, north],
				],
			},
		)
		// Outlines are cut just outside the box, so the cut edge is never seen.
		.clipExtent([
			[-EDGE, -EDGE],
			[WIDTH + EDGE, HEIGHT + EDGE],
		]);
	const shapes = east - west > WIDE ? outlines.coarse : outlines.fine;
	for (const name of lead.focus) {
		if (!shapes.some(({ country }) => country === name)) throw new Error(`lead.focus: the map has no country called "${name}"`);
	}
	const path = geoPath(projection).digits(1);
	// Drawing the whole world for a small area takes a fifth of a second, so the rest is left out first.
	// The edges can lie past the date line, where projection.invert would wrap round.
	const lon = (x: number) => ((x - projection.translate()[0]) / projection.scale()) * (180 / Math.PI);
	const lat = (y: number) => projection.invert?.([WIDTH / 2, y])?.[1] ?? 0;
	const [left, right, top, bottom] = [lon(-EDGE), lon(WIDTH + EDGE), lat(-EDGE), lat(HEIGHT + EDGE)];
	const near = shapes.filter(({ box: [w, s, e, n] }) => w <= right && e >= left && s <= top && n >= bottom);
	const draw = (focus: boolean) =>
		near
			.filter(({ country }) => lead.focus.includes(country) === focus)
			.map(({ shape }) => path(shape) ?? '')
			.join('');

	return {
		land: draw(false),
		focus: draw(true),
		places: lead.places.map((place) => {
			const [x, y] = projection([place.lon, place.lat]) ?? [0, 0];
			return { key: place.key, x: (x / WIDTH) * 100, y: (y / HEIGHT) * 100 };
		}),
	};
}
