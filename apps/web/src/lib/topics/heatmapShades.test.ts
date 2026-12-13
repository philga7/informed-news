import { describe, expect, it } from 'vitest';
import type { TopicState, TopicSummary } from './myTopics';
import {
	contrastRatio,
	HEAT_STEPS,
	HEAT_TEXT,
	heatmapIsQuiet,
	heatmapTopics,
	heatStep,
	HEAT_SELECTED_BORDER,
	tileCounts,
} from './topicsHeatmap';

function summary(topicId: string, fields: Partial<TopicSummary> = {}): TopicSummary {
	return { topicId, name: topicId, level: 'core', shown: 0, filteredOut: 0, lastNewAt: null, keywords: [], ...fields };
}

describe('Topics heatmap shading (NEWS-386)', () => {
	it('has no tint at 0 shown and five blue steps above it', () => {
		expect(HEAT_STEPS).toHaveLength(6);
		expect(HEAT_STEPS[0]).toBe('#111113');
		expect(heatStep(0)).toBe(0);
		expect([1, 2].map(heatStep)).toEqual([1, 1]);
		expect([3, 4].map(heatStep)).toEqual([2, 2]);
		expect([5, 6].map(heatStep)).toEqual([3, 3]);
		expect([7, 8].map(heatStep)).toEqual([4, 4]);
		expect([9, 40].map(heatStep)).toEqual([5, 5]);
	});

	it('treats a bad count as 0 shown', () => {
		expect(heatStep(-1)).toBe(0);
		expect(heatStep(Number.NaN)).toBe(0);
	});

	it('gets lighter, a deeper blue, at each step', () => {
		const lum = HEAT_STEPS.map((bg) => contrastRatio(bg, '#000000'));
		for (let i = 1; i < lum.length; i += 1) expect(lum[i]).toBeGreaterThan(lum[i - 1] ?? 0);
	});

	it('keeps AA contrast for the tile text on every step, and 3:1 for the selected border', () => {
		for (const bg of HEAT_STEPS) {
			expect(contrastRatio(HEAT_TEXT.name, bg), `name on ${bg}`).toBeGreaterThanOrEqual(4.5);
			expect(contrastRatio(HEAT_TEXT.counts, bg), `counts on ${bg}`).toBeGreaterThanOrEqual(4.5);
			expect(contrastRatio(HEAT_SELECTED_BORDER, bg), `border on ${bg}`).toBeGreaterThanOrEqual(3);
		}
	});

	it('computes WCAG contrast', () => {
		expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
		expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
	});
});

describe('Topics heatmap tiles (NEWS-386)', () => {
	const summaries = [summary('israel', { shown: 6 }), summary('iran', { shown: 9 }), summary('fed'), summary('ukraine', { shown: 2 })];

	it('leaves hidden topics out and puts followed topics first, then the Brief order', () => {
		const states = new Map<string, TopicState>([
			['fed', 'follow'],
			['iran', 'hide'],
		]);
		expect(heatmapTopics(summaries, states).map((t) => t.topicId)).toEqual(['fed', 'israel', 'ukraine']);
	});

	it('keeps every visible topic (no cap)', () => {
		const many = Array.from({ length: 9 }, (_, i) => summary(`t${i}`, { shown: i }));
		expect(heatmapTopics(many, new Map())).toHaveLength(9);
	});

	it('labels a tile "N shown · M out"', () => {
		expect(tileCounts({ shown: 9, filteredOut: 63 })).toBe('9 shown · 63 out');
	});

	it('is quiet when no visible topic has shown an item, or there is none', () => {
		expect(heatmapIsQuiet([])).toBe(true);
		expect(heatmapIsQuiet([summary('fed', { filteredOut: 12 })])).toBe(true);
		expect(heatmapIsQuiet([summary('fed'), summary('iran', { shown: 1 })])).toBe(false);
		// The same rule as the shade: a bad count is no tint and does not count as news.
		expect(heatmapIsQuiet([summary('fed', { shown: Number.NaN }), summary('x', { shown: -1 })])).toBe(true);
	});
});
