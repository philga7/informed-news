// Two US agencies' own reports (NEWS-553): significant earthquakes, and named storms. No AI.
import { DataError, fetchSource } from '../lib/http.mjs';
import { isText } from '../lib/checks.mjs';
import { etIso } from '../lib/time.mjs';

export const QUAKES_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_week.geojson';
export const STORMS_URL = 'https://www.nhc.noaa.gov/CurrentStorms.json';
/** An older report is not breaking news, such as the week of quakes the first run reads. */
const FRESH_MS = 24 * 3600_000;

const BASINS = { al: 'the Atlantic', ep: 'the eastern Pacific', cp: 'the central Pacific' };
/** The storms worth an item, weakest first: a storm posts again only when it becomes a hurricane. */
const CLASSES = { TS: 'Tropical Storm', STS: 'Subtropical Storm', HU: 'Hurricane' };

const official = (id, at, headline, sourceName, url) => ({ kind: 'breaking', id, occurredAt: etIso(new Date(at)), headline, label: 'official', sourceName, url });
const fresh = (at, now) => at <= now && now - at <= FRESH_MS;

/** USGS's significant earthquakes of the last day as Breaking items, but for those in `seen` under any of their ids. */
export function quakeItems(answer, now, seen) {
	if (!Array.isArray(answer?.features)) throw new DataError("USGS's answer holds no list of earthquakes");
	return answer.features
		.filter(({ id, properties: p } = {}) => isText(id) && p?.type === 'earthquake' && p.status !== 'deleted' && Number.isFinite(p.mag) && isText(p.place) && fresh(p.time, now))
		// The main id can change as another network takes the quake over; `ids` lists them all (",us7000abcd,ak0123,").
		.filter(({ id, properties: p }) => ![id, ...String(p.ids ?? '').split(',')].some((any) => seen.has(`world:usgs:${any}`)))
		.map(({ id, properties: p }) => official(`world:usgs:${id}`, p.time, `Magnitude ${p.mag.toFixed(1)} earthquake, ${p.place}`, 'USGS', p.url));
}

/** The National Hurricane Center's named storms as Breaking items, but for those in `seen` at this strength or more. */
export function stormItems(answer, now, seen) {
	if (!Array.isArray(answer?.activeStorms)) throw new DataError("the National Hurricane Center's answer holds no list of storms");
	const items = [];
	for (const s of answer.activeStorms) {
		const at = Date.parse(s?.lastUpdate);
		const basin = BASINS[String(s?.id).slice(0, 2)];
		if (!CLASSES[s?.classification] || !basin || !isText(s.name) || !fresh(at, now)) continue;
		const hurricane = `world:nhc:${s.id}:hurricane`;
		const id = s.classification === 'HU' ? hurricane : `world:nhc:${s.id}:storm`;
		// A hurricane that weakens is not news of a new storm.
		if (seen.has(hurricane)) continue;
		items.push(official(id, at, `${CLASSES[s.classification]} ${s.name} is active in ${basin}`, 'National Hurricane Center', s.publicAdvisory?.url || 'https://www.nhc.noaa.gov/'));
	}
	return items;
}

/** Both agencies' new items. One that can't be read never holds back the other: { items, problems: [text] }. */
export async function readAgencies(ctx, seen) {
	const now = ctx.now().getTime();
	const answers = await Promise.allSettled([
		fetchSource('USGS earthquakes', QUAKES_URL, ctx).then((answer) => quakeItems(answer, now, seen)),
		fetchSource('National Hurricane Center storms', STORMS_URL, ctx).then((answer) => stormItems(answer, now, seen))
	]);
	return {
		items: answers.flatMap((a) => a.value ?? []).filter((item) => !seen.has(item.id)),
		problems: answers.filter((a) => a.reason).map((a) => a.reason.message)
	};
}
