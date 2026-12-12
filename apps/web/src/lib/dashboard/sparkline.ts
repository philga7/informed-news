/**
 * The Market sparklines (NEWS-385): the series read's answer, checked, and the path a quote's
 * values draw. No chart library. A line is about 66 by 18, with no axes.
 */

export const SPARK_WIDTH = 66;
export const SPARK_HEIGHT = 18;
/** Room so the stroke is not clipped at the box edge. */
const PAD = 2;

export const SPARK_LABELS = ['S&P', 'Nasdaq', 'VIX'] as const;
export type SparkLabel = (typeof SPARK_LABELS)[number];

export type MarketSeriesView = {
	/** The posted Market days, oldest first (YYYY-MM-DD, New York). */
	days: string[];
	/** Each card quote's value on those days; null where that day's post lacks it. */
	quotes: Partial<Record<SparkLabel, Array<number | null>>>;
};

const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLabel(value: unknown): value is SparkLabel {
	return (SPARK_LABELS as readonly unknown[]).includes(value);
}

/** The body of `GET /api/morning/market/series`, or null when it is not that read. */
export function parseMarketSeries(body: unknown): MarketSeriesView | null {
	if (!isRecord(body) || body.ok !== true) return null;
	const days = body.days;
	if (!Array.isArray(days) || !days.every((day) => typeof day === 'string' && DAY_SHAPE.test(day))) return null;
	if (!Array.isArray(body.quotes)) return null;
	const quotes: MarketSeriesView['quotes'] = {};
	for (const raw of body.quotes) {
		if (!isRecord(raw)) return null;
		const values = raw.values;
		if (!Array.isArray(values) || values.length !== days.length) return null;
		if (!values.every((value) => value === null || (typeof value === 'number' && Number.isFinite(value)))) return null;
		if (isLabel(raw.label)) quotes[raw.label] = values as Array<number | null>;
	}
	return { days: days as string[], quotes };
}

export type SparkGeometry = {
	/** Joins between neighbouring posted days: the line. */
	solid: string[];
	/** Joins across a day with no post, or a missing value: a dashed grey join. */
	dashed: string[];
};

function dayNumber(day: string): number {
	return Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}

function round(value: number): number {
	return Math.round(value * 10) / 10;
}

/**
 * The paths for one quote. Points sit by calendar day, so a gap keeps its width. Two points
 * on neighbouring days with nothing missing between are joined solid; any other join is dashed.
 * Null with fewer than 2 values: there is no line to draw.
 */
export function sparkGeometry(days: string[], values: Array<number | null>): SparkGeometry | null {
	const points: Array<{ index: number; day: number; value: number }> = [];
	values.forEach((value, index) => {
		const day = days[index];
		if (value === null || day === undefined) return;
		const n = dayNumber(day);
		if (Number.isFinite(n)) points.push({ index, day: n, value });
	});
	if (points.length < 2) return null;

	const first = points[0]!;
	const last = points[points.length - 1]!;
	const span = last.day - first.day;
	const low = Math.min(...points.map((p) => p.value));
	const high = Math.max(...points.map((p) => p.value));
	const x = (day: number) => (span === 0 ? SPARK_WIDTH / 2 : PAD + ((day - first.day) / span) * (SPARK_WIDTH - 2 * PAD));
	const y = (value: number) =>
		high === low ? SPARK_HEIGHT / 2 : PAD + (1 - (value - low) / (high - low)) * (SPARK_HEIGHT - 2 * PAD);
	const at = (p: { day: number; value: number }) => `${round(x(p.day))} ${round(y(p.value))}`;

	const solid: string[] = [];
	const dashed: string[] = [];
	let run: string | null = null;
	for (let i = 1; i < points.length; i += 1) {
		const from = points[i - 1]!;
		const to = points[i]!;
		const joined = to.index === from.index + 1 && to.day - from.day === 1;
		if (joined) {
			run = run === null ? `M${at(from)} L${at(to)}` : `${run} L${at(to)}`;
		} else {
			if (run !== null) solid.push(run);
			run = null;
			dashed.push(`M${at(from)} L${at(to)}`);
		}
	}
	if (run !== null) solid.push(run);
	return { solid, dashed };
}
