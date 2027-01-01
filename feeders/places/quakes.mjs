// Places feeder (NEWS-556): USGS's own earthquakes inside a story's area, as the story's Earthquakes card.
// No AI. See docs/feeders/places.md.
import { isDeepStrictEqual } from 'node:util';
import { ConfigError } from '../lib/env.mjs';
import { DataError, fetchSource } from '../lib/http.mjs';
import { isId, isText } from '../lib/checks.mjs';
import { storyWithPanel } from '../lib/official.mjs';
import { etDate } from '../lib/time.mjs';
import { EXIT } from '../lib/run.mjs';
import { siteClient } from '../runner/site.mjs';
import { AREAS } from './areas.mjs';

/** Every earthquake of magnitude 4.5 or more in the last 30 days, worldwide. */
export const SOURCE_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_month.geojson';
const EVENT_PAGE = 'https://earthquake.usgs.gov/earthquakes/eventpage/';
const MIN_MAGNITUDE = 4.5;
const DAYS = 30;
/** The world has about 490 a month. Far fewer means the answer was cut. */
const AT_LEAST = 200;
/** USGS rebuilds the file every few minutes. One this old is a stuck copy, not a fresh check. */
const MAX_AGE_MS = 3600_000;
/** The most rows a card holds: a great earthquake's aftershocks can pass it, and `total` still counts them. */
const MAX_ROWS = 100;

/** USGS's whole list, checked. Anything unexpected is a DataError: an odd answer is a failure, never a quiet month. */
export function readQuakes(answer, now) {
	if (!Array.isArray(answer?.features)) throw new DataError("USGS's answer holds no list of earthquakes");
	const { generated, count } = answer.metadata ?? {};
	if (!Number.isFinite(generated) || Math.abs(now - generated) > MAX_AGE_MS) throw new DataError("USGS's list is not fresh, or does not say when it was made");
	if (count !== answer.features.length) throw new DataError(`USGS's list says it has ${count} earthquakes and holds ${answer.features.length}`);
	const quakes = answer.features.map((feature) => {
		const { id, properties: p, geometry } = feature ?? {};
		const [lon, lat] = geometry?.coordinates ?? [];
		if (!isText(id) || ![p?.mag, p?.time, lon, lat].every(Number.isFinite) || !isText(p.type) || !isText(p.status) || !String(p.url).startsWith(EVENT_PAGE)) {
			throw new DataError(`USGS's record of the earthquake ${id ?? 'with no id'} has changed shape`);
		}
		return { id, lon, lat, ...p };
	});
	if (quakes.length < AT_LEAST) throw new DataError(`the source gave ${quakes.length} rows, and at least ${AT_LEAST} are expected`);
	return quakes;
}

/** One card row. The main id can change as another network takes the quake over; `ids` lists them all (",us7000abcd,ak0123,"). */
const rowOf = ({ id, ids, mag, place, time, url, type, status }) => ({
	ids: [...new Set([id, ...String(ids ?? '').split(',').filter(Boolean)])],
	magnitude: Number(mag.toFixed(1)),
	place: isText(place) ? place.trim() : 'Place not named by USGS',
	at: new Date(time).toISOString(),
	url,
	reviewed: status === 'reviewed',
	...(type === 'earthquake' ? {} : { type })
});

/** The card for one area: its quakes, newest first. */
export function panelFor(area, quakes) {
	const inside = quakes
		.filter((q) => q.mag >= MIN_MAGNITUDE && q.status !== 'deleted' && q.lat >= area.south && q.lat <= area.north && q.lon >= area.west && q.lon <= area.east)
		.sort((a, b) => b.time - a.time || (a.id < b.id ? -1 : 1));
	return {
		id: `${area.storyId}:p-quakes`,
		kind: 'quakes',
		title: `Earthquakes · ${area.name}`,
		payload: { minMagnitude: MIN_MAGNITUDE, days: DAYS, total: inside.length, rows: inside.slice(0, MAX_ROWS).map(rowOf) },
		sort: 4
	};
}

const storedPanel = (story, { id }) => story?.panels?.find((p) => p.id === id);
const shows = (story, panel) => {
	const stored = storedPanel(story, panel);
	return stored?.title === panel.title && isDeepStrictEqual(stored.payload, panel.payload);
};

/**
 * Why the run fails when stories were set aside (NEWS-562): one line that names them all.
 * `aside` is [{ id, code, why }].
 */
const problemFor = (aside) => ({
	code: aside.some((a) => a.code === EXIT.CONFIG) ? EXIT.CONFIG : EXIT.ERROR,
	// The ids come first: the run report cuts a long reason at its end.
	reason: `left out ${aside.map((a) => a.id).join(', ')} (${aside.map((a) => a.why).join('; ')})`
});

export function placesFeeder(areas) {
	const site = ({ env, fetch, sleep }) => siteClient({ baseUrl: env.INGEST_BASE_URL, token: env.PLACES_FEEDER_TOKEN, fetch, sleep });
	return {
		name: 'places',
		tokenKey: 'PLACES_FEEDER_TOKEN',
		reports: true,
		oneFailureLine: true,

		async build(ctx) {
			// The stories are read on a dry run too, so these are needed there as well.
			for (const key of ['INGEST_BASE_URL', 'PLACES_FEEDER_TOKEN']) if (!ctx.env[key]) throw new ConfigError(`${key} is not set in the env file`);
			const quakes = readQuakes(await fetchSource('USGS earthquakes', SOURCE_URL, ctx), ctx.now().getTime());
			const newest = Math.max(...quakes.map((q) => q.time));
			// A page says "Checked with USGS at" from this report, so it lists only the stories whose page holds the list.
			// When none does there is no reading, unless nothing was set aside (no areas at all).
			const holding = [];
			const aside = [];
			ctx.checked = () => {
				if (holding.length || !aside.length) ctx.good({ rows: quakes.length, atLeast: AT_LEAST, coversTo: etDate(new Date(newest)), stories: holding });
			};
			/** One story the run goes on without. */
			ctx.setAside = (id, code, why) => {
				aside.push({ id, code, why });
				ctx.problem = problemFor(aside);
			};
			ctx.holds = (id) => holding.push(id);

			const items = [];
			for (const area of areas) {
				const panel = panelFor(area, quakes);
				// Read just before the post, which sends the story's fields back.
				const story = await site(ctx).story(area.storyId);
				if (!story || story.removedAt) {
					ctx.setAside(area.storyId, EXIT.CONFIG, `${area.storyId} in feeders/places/areas.mjs is no story this agent can post to`);
					continue;
				}
				// A closed story's card isn't shown, but it is kept up: were the story to reopen, an old list would read as just checked.
				if (shows(story, panel)) ctx.holds(area.storyId);
				else items.push(storyWithPanel(story, panel));
			}
			if (items.length) return { items };
			ctx.checked();
			// A skip would report a good run: with a story set aside, the empty list lets the run fail.
			return aside.length ? { items } : { skip: 'every card already shows what USGS lists' };
		},

		validate(item) {
			const [panel] = item.panels;
			if (!isId(panel.id)) return 'the story id is too long for a panel id';
			if (!panel.payload.rows.every((r) => isText(r.place, 500) && isText(r.url, 500) && r.ids.length <= 20)) return 'a row is too long';
			return Buffer.byteLength(JSON.stringify(panel.payload)) > 32 * 1024 ? 'the list is over 32 KB' : null;
		},

		async onPosted(results, ctx) {
			for (const { id, status, error } of results) {
				if (status === 409) ctx.setAside(id, EXIT.ERROR, `the site refused ${id}: ${error ?? 'conflict'}`);
				else ctx.holds(id);
			}
			ctx.checked();
		}
	};
}

export const placesSpec = placesFeeder(AREAS);
