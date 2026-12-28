// EIA official figure feeder (NEWS-34, slice 1): US commercial crude oil stocks from EIA's own weekly
// survey, as one row in the Official figures panel of one story. See docs/feeders/eia.md.
import { isDeepStrictEqual } from 'node:util';
import { DataError, fetchSource } from '../lib/http.mjs';
import { ConfigError } from '../lib/env.mjs';
import { isId, isRealDate, isText } from '../lib/checks.mjs';
import { officialPanelId } from '../lib/panels.mjs';
import { etDate } from '../lib/time.mjs';
import { siteClient } from '../runner/site.mjs';

/** Table 0 of the Weekly Petroleum Status Report: commercial crude stocks (excluding SPR), about 6 years by week. */
export const SOURCE_URL = 'https://ir.eia.gov/wpsr/psw00.csv';
/** The report's own page, for a reader to open. */
const REPORT_URL = 'https://www.eia.gov/petroleum/supply/weekly/';
/** The next week is out 12 days after a week ends, a day or two later around most holidays. Past this the row is stale. */
const STALE_AFTER_DAYS = 14;
const HEADER = 'Release_Date,Date,Region,Sourcekey,Value,Suppression_Flag';
const SERIES = 'WCESTUS1';
/** The file holds about 314 US weeks. Fewer than a year of them means it was cut or changed. */
const MIN_WEEKS = 52;
/** A report covers a week ending 5 days before it, so the newest week is at most 12 days old, or 17 around a holiday. */
const MAX_AGE_DAYS = 17;
/** Thousand barrels. Stocks have stayed between about 250 and 550 million; outside this the unit has changed. */
const PLAUSIBLE = [100_000, 1_000_000];
const DAY_MS = 86_400_000;

const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const longDate = (ymd) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });

/**
 * The latest US week in EIA's file, and its change from the week before, in thousand barrels. Anything
 * unexpected is a DataError: an empty or odd file is a failure, never a quiet week.
 */
export function readStocks(csv, now) {
	const [header, ...lines] = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
	if (header.trim() !== HEADER) throw new DataError("EIA's weekly crude stocks file is empty or its columns changed");
	const rows = lines
		.map((line) => line.split(',').map((cell) => cell.trim()))
		.filter((cells) => cells[3] === SERIES)
		.map(([releasedOn, week, , , value, flag]) => ({ releasedOn, week, value, flag }))
		.sort((a, b) => (a.week < b.week ? -1 : 1));
	if (rows.length < MIN_WEEKS) throw new DataError(`EIA's file has ${rows.length} US weeks, and at least ${MIN_WEEKS} are expected`);
	const [before, latest] = rows.slice(-2);
	for (const row of [before, latest]) {
		const barrels = Number(row.value);
		if (!isRealDate(row.week) || !isRealDate(row.releasedOn)) throw new DataError("a date in EIA's file is not a real date");
		if (row.flag || row.value === '' || !(barrels >= PLAUSIBLE[0] && barrels <= PLAUSIBLE[1])) {
			throw new DataError(`EIA's file has no usable value for the week ending ${longDate(row.week)}`);
		}
	}
	if (daysBetween(before.week, latest.week) !== 7) throw new DataError(`EIA's file lacks the week before ${longDate(latest.week)}`);
	const age = daysBetween(latest.week, etDate(now));
	if (age < 0 || age > MAX_AGE_DAYS) throw new DataError(`EIA's newest week ends ${longDate(latest.week)}, so the report has stopped updating or its dates are wrong`);
	return { releasedOn: latest.releasedOn, week: latest.week, barrels: Number(latest.value), change: Number(latest.value) - Number(before.value), rows: rows.length };
}

/** The panel row. EIA asks to be named with the publication date. */
export function buildRow({ releasedOn, week, barrels, change }) {
	const millions = (thousands) => (Math.abs(thousands) / 1000).toFixed(1);
	const moved = millions(change) === '0.0' ? 'little changed' : `${change > 0 ? 'up' : 'down'} ${millions(change)}M`;
	return { row: 'US commercial crude oil stocks', value: `${millions(barrels)}M barrels, ${moved} on the week`, source: `EIA, published ${longDate(releasedOn)}`, asOf: week, url: REPORT_URL, staleAfterDays: STALE_AFTER_DAYS };
}

/** A post replaces the story's own fields, so every one it has is sent again as it was read. */
const STORY_FIELDS = ['id', 'role', 'hubId', 'title', 'status', 'nowSummary', 'nowUpdatedAt', 'cadence', 'lastCheckedAt', 'nextCheckAt', 'unchangedNote', 'earlierSummary', 'sourcesNote', 'threadUrl', 'ownerUserId'];

const site = ({ env, fetch, sleep }) => siteClient({ baseUrl: env.INGEST_BASE_URL, token: env.EIA_FEEDER_TOKEN, fetch, sleep });

export const eiaSpec = {
	name: 'eia',
	tokenKey: 'EIA_FEEDER_TOKEN',

	async build(ctx) {
		const { env, now, fetch, sleep, state } = ctx;
		// The story is read on a dry run too, so these are needed there as well.
		for (const key of ['INGEST_BASE_URL', 'EIA_FEEDER_TOKEN', 'EIA_STORY_ID']) if (!env[key]) throw new ConfigError(`${key} is not set in the env file`);
		const stocks = readStocks(await fetchSource("EIA's weekly crude stocks", SOURCE_URL, { fetch, sleep, as: 'text' }), now());
		state.data.lastGood = stocks;
		const row = buildRow(stocks);

		// Read last, so as little time as possible passes before the post sends the story's fields back.
		const story = await site(ctx).story(env.EIA_STORY_ID);
		if (!story || story.removedAt) throw new ConfigError('EIA_STORY_ID names no story this agent can post to');
		if (story.status === 'closed') return { skip: 'the story is closed' };
		const id = officialPanelId(story.id);
		const stored = story.panels?.find((p) => p.id === id)?.payload?.rows?.[0];
		if (isDeepStrictEqual(stored, row)) return { skip: `the story already shows the week ending ${stocks.week}` };
		if (stored?.asOf > row.asOf) return { skip: `the story shows a later week (${stored.asOf})` };

		const post = { kind: 'story' };
		for (const key of STORY_FIELDS) if (story[key] !== null && story[key] !== undefined) post[key] = story[key];
		return { ...post, panels: [{ id, kind: 'figures', title: 'Official figures', payload: { rows: [row] }, sort: 4 }] };
	},

	validate(item) {
		const [panel] = item.panels;
		if (!isId(panel.id)) return 'the story id is too long for a panel id';
		const { staleAfterDays, ...texts } = panel.payload.rows[0];
		return Object.values(texts).every((v) => isText(v, 500)) ? null : 'every text of the row must be 1 to 500 characters';
	},

	async onPosted([result], ctx) {
		if (result.status === 409) throw new Error(`the site refused the story: ${result.error ?? 'conflict'}`);
		const story = await site(ctx).story(ctx.env.EIA_STORY_ID);
		const row = story?.panels?.find((p) => p.id === officialPanelId(story.id))?.payload?.rows?.[0];
		if (!isDeepStrictEqual(row, buildRow(ctx.state.data.lastGood))) throw new Error('the read-back does not show the new figure');
	}
};
