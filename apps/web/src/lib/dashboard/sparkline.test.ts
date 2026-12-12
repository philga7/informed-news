import { describe, expect, it } from 'vitest';
import { parseMarketSeries, sparkGeometry, SPARK_HEIGHT, SPARK_WIDTH } from './sparkline';

/** The Market sparkline (NEWS-385): parse the series read, then draw its path. */

describe('parseMarketSeries', () => {
	const good = {
		ok: true,
		limit: 7,
		days: ['2026-11-10', '2026-11-11'],
		quotes: [
			{ label: 'S&P', values: [5000, 5100] },
			{ label: 'Nasdaq', values: [null, 18100] },
			{ label: 'VIX', values: [15, 16] },
		],
		enough: true,
	};

	it('keeps the days and each quote by label', () => {
		const series = parseMarketSeries(good);
		expect(series?.days).toEqual(['2026-11-10', '2026-11-11']);
		expect(series?.quotes['S&P']).toEqual([5000, 5100]);
		expect(series?.quotes.Nasdaq).toEqual([null, 18100]);
	});

	it('is null for anything that is not the read: not ok, a wrong shape, mismatched lengths, bad days', () => {
		expect(parseMarketSeries(null)).toBeNull();
		expect(parseMarketSeries({ ...good, ok: false })).toBeNull();
		expect(parseMarketSeries({ ...good, days: 'x' })).toBeNull();
		expect(parseMarketSeries({ ...good, days: ['2026-11-10', 'nope'] })).toBeNull();
		expect(parseMarketSeries({ ...good, quotes: [{ label: 'S&P', values: [1] }] })).toBeNull();
		expect(parseMarketSeries({ ...good, quotes: [{ label: 'S&P', values: [1, 'x'] }] })).toBeNull();
		expect(parseMarketSeries({ ...good, quotes: 'x' })).toBeNull();
	});

	it('a quote the read does not carry is simply absent', () => {
		const series = parseMarketSeries({ ...good, quotes: [{ label: 'VIX', values: [1, 2] }] });
		expect(series?.quotes['S&P']).toBeUndefined();
	});
});

describe('sparkGeometry', () => {
	const days = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'];

	it('is null with fewer than 2 points, including when others are null', () => {
		expect(sparkGeometry(['2026-11-12'], [5000])).toBeNull();
		expect(sparkGeometry(days, [null, null, 5000, null])).toBeNull();
		expect(sparkGeometry([], [])).toBeNull();
	});

	it('draws one solid path across adjacent days, inside the box, high values near the top', () => {
		const geometry = sparkGeometry(days, [1, 2, 3, 4]);
		expect(geometry?.dashed).toEqual([]);
		expect(geometry?.solid).toHaveLength(1);
		const numbers = (geometry?.solid[0] ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
		expect(numbers).toHaveLength(8);
		const xs = numbers.filter((_, i) => i % 2 === 0);
		const ys = numbers.filter((_, i) => i % 2 === 1);
		expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
		expect(Math.max(...xs)).toBeLessThanOrEqual(SPARK_WIDTH);
		expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
		expect(Math.max(...ys)).toBeLessThanOrEqual(SPARK_HEIGHT);
		expect(xs).toEqual([...xs].sort((a, b) => a - b));
		// The lowest value is lowest on screen (largest y), the highest is at the top.
		expect(ys[0]).toBeGreaterThan(ys[3] as number);
	});

	it('a flat series is a level line in the middle', () => {
		const geometry = sparkGeometry(days, [7, 7, 7, 7]);
		const ys = ((geometry?.solid[0] ?? '').match(/-?\d+(\.\d+)?/g) ?? []).map(Number).filter((_, i) => i % 2 === 1);
		expect(new Set(ys).size).toBe(1);
		expect(ys[0]).toBeCloseTo(SPARK_HEIGHT / 2, 5);
	});

	it('a day with no post breaks the line: a dashed join across the gap, solid either side', () => {
		// Nov 6 (Fri) then Nov 9 (Mon): the weekend has no post.
		const gapped = ['2026-11-05', '2026-11-06', '2026-11-09', '2026-11-10'];
		const geometry = sparkGeometry(gapped, [1, 2, 3, 4]);
		expect(geometry?.solid).toHaveLength(2);
		expect(geometry?.dashed).toHaveLength(1);
	});

	it('spaces points by calendar day, so a gap is as wide as its days', () => {
		const geometry = sparkGeometry(['2026-11-06', '2026-11-09'], [1, 2]);
		expect(geometry?.solid).toEqual([]);
		expect(geometry?.dashed).toHaveLength(1);
	});

	it('a null value for a posted day breaks the line there too', () => {
		const geometry = sparkGeometry(days, [1, null, 3, 4]);
		expect(geometry?.solid).toHaveLength(1);
		expect(geometry?.dashed).toHaveLength(1);
	});
});
