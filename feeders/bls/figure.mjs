// BLS official figure feeder (NEWS-541): the 12-month change in US consumer prices, from the Bureau of Labor
// Statistics, as one row in the Official figures panel of one story. See docs/feeders/bls.md.
import { isDeepStrictEqual } from 'node:util';
import { DataError, fetchSource } from '../lib/http.mjs';
import { daysBetween, longDate, officialFigureSpec } from '../lib/official.mjs';
import { etDate } from '../lib/time.mjs';

/** CPI-U, US city average, not seasonally adjusted: the indexes BLS's own 12-month changes come from. */
export const SERIES = { all: 'CUUR0000SA0', core: 'CUUR0000SA0L1E' };
/** One series, the last three years, with no key: 25 requests a day per address, and a run makes two. */
export const seriesUrl = (id) => `https://api.bls.gov/publicAPI/v1/timeseries/data/${id}`;
/** The report's own page, for a reader to open. */
const REPORT_URL = 'https://www.bls.gov/news.release/cpi.htm';
/** BLS's API terms ask for the retrieval date and this sentence. */
const NOTICE = 'BLS.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS.gov.';
/** The next month is out at most 45 days after a month ends (2027 schedule). Past this the row is stale, and a run fails. */
const MAX_AGE_DAYS = 50;
/** A 12-month change needs the newest month and the one a year before. An answer holds about 35. */
const MIN_MONTHS = 13;
/** Index points, 1982-84 = 100. Outside this BLS has changed the base. */
const PLAUSIBLE_INDEX = [250, 1000];
/** Percent over 12 months. Outside this an index is wrong. */
const PLAUSIBLE_CHANGE = [-5, 20];

const monthEnd = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
const longMonth = (month) => longDate(`${month}-01`).replace(' 1,', '');

/** One answer as Map(month → value text), months only (M13 is the year's average). */
function months(answer, id) {
	if (answer?.status !== 'REQUEST_SUCCEEDED') {
		const reason = [answer?.message].flat().filter((m) => typeof m === 'string').join(' ').slice(0, 200);
		throw new DataError(`BLS did not answer for ${id}${reason ? `: ${reason}` : ''}`);
	}
	const series = answer.Results?.series?.[0];
	if (series?.seriesID !== id || !Array.isArray(series.data)) throw new DataError(`BLS's answer does not hold ${id}`);
	return new Map(series.data.filter((p) => /^M(0[1-9]|1[0-2])$/.test(p?.period)).map((p) => [`${p.year}-${p.period.slice(1)}`, p.value]));
}

function level(values, month, id) {
	const value = Number(values.get(month) ?? NaN); // BLS writes a missing month as "-"
	if (!(value >= PLAUSIBLE_INDEX[0] && value <= PLAUSIBLE_INDEX[1])) throw new DataError(`BLS has no usable value of ${id} for ${longMonth(month)}`);
	return value;
}

/**
 * The newest month and its 12-month changes, in percent to one decimal, worked out as BLS does: from the
 * published indexes. Anything unexpected is a DataError: an empty or odd answer is a failure, never a quiet month.
 */
export function readInflation(answers, now) {
	const read = Object.fromEntries(Object.entries(SERIES).map(([key, id]) => [key, months(answers[key], id)]));
	const newest = (values) => [...values.keys()].sort().at(-1);
	const month = newest(read.all);
	if (!month) throw new DataError("BLS's answer holds no months");
	if (newest(read.core) !== month) throw new DataError('the two BLS series end in different months');
	const retrievedOn = etDate(now);
	const age = daysBetween(monthEnd(month), retrievedOn);
	if (age < 0 || age > MAX_AGE_DAYS) throw new DataError(`BLS's newest month is ${longMonth(month)}, so the report is overdue or its dates are wrong`);
	const yearBefore = `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;
	const change = (key) => {
		const percent = Math.round((level(read[key], month, SERIES[key]) / level(read[key], yearBefore, SERIES[key]) - 1) * 1000) / 10;
		if (percent < PLAUSIBLE_CHANGE[0] || percent > PLAUSIBLE_CHANGE[1]) throw new DataError(`the 12-month change in ${SERIES[key]} is not plausible (${percent}%)`);
		return percent;
	};
	return { month, all: change('all'), core: change('core'), retrievedOn, rows: read.all.size };
}

export function buildRow({ month, all, core, retrievedOn }) {
	const moved = (percent) => (percent === 0 ? 'unchanged' : `${percent > 0 ? 'up' : 'down'} ${Math.abs(percent).toFixed(1)}%`);
	return {
		row: 'US consumer prices (CPI)',
		value: `${moved(all)} in 12 months, core ${moved(core)}`,
		source: `BLS.gov, retrieved ${longDate(retrievedOn)}`,
		asOf: monthEnd(month),
		url: REPORT_URL,
		staleAfterDays: MAX_AGE_DAYS,
		note: `Core leaves out food and energy. ${NOTICE}`
	};
}

/** The retrieval date moves every day, so on its own it is no reason to post. */
const undated = (row) => ({ ...row, source: String(row.source).replace(/retrieved \w+ \d+, \d{4}/, 'retrieved') });

export const blsSpec = officialFigureSpec({
	name: 'bls',
	tokenKey: 'BLS_FEEDER_TOKEN',
	storyKey: 'BLS_STORY_ID',
	async read({ now, fetch, sleep }) {
		const answers = {};
		for (const [key, id] of Object.entries(SERIES)) answers[key] = await fetchSource(`BLS's ${id}`, seriesUrl(id), { fetch, sleep });
		return readInflation(answers, now());
	},
	atLeast: MIN_MONTHS,
	coversTo: ({ month }) => monthEnd(month),
	buildRow,
	period: ({ month }) => longMonth(month),
	sameRow: (stored, row) => isDeepStrictEqual(undated(stored), undated(row))
});
