// Typed by hand: inferring a type from these large files slows the type check down.
declare module 'world-atlas/countries-10m.json' {
	import type { GeometryCollection, Topology } from 'topojson-specification';
	const world: Topology<{ countries: GeometryCollection<{ name: string }> }>;
	export default world;
}

declare module 'world-atlas/countries-50m.json' {
	import type { GeometryCollection, Topology } from 'topojson-specification';
	const world: Topology<{ countries: GeometryCollection<{ name: string }> }>;
	export default world;
}
