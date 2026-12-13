/**
 * The Topics heatmap on Home (NEWS-386): one tile per desired topic the reader has not
 * hidden, followed first, shaded by how many items it showed in the Brief's two-day window.
 * The counts and "why shown" come from My topics (`myTopics.ts`), unchanged.
 */
import { orderMyTopics, type TopicState, type TopicSummary } from './myTopics';

/**
 * Tile backgrounds by step: index 0 is the panel colour (0 shown, no tint), then five blue
 * steps on it, from the Round 4 drawing.
 */
export const HEAT_STEPS = ['#111113', '#131824', '#151c2d', '#172036', '#1a2440', '#1d2a47'] as const;

export type HeatStep = 0 | 1 | 2 | 3 | 4 | 5;

/** Text on a tile. The counts grey is lighter than the page's dim grey so it stays AA on the darkest step. */
export const HEAT_TEXT = { name: '#ededed', counts: '#9a9aa2' } as const;

/** The open tile's border (and keyboard focus), at least 3:1 on every step. */
export const HEAT_SELECTED_BORDER = '#8fb3ff';

/**
 * Fixed steps by items shown, so a shade means the same count from day to day:
 * 0 none, 1–2, 3–4, 5–6, 7–8, then 9 or more.
 */
export function heatStep(shown: number): HeatStep {
	if (!Number.isFinite(shown) || shown < 1) return 0;
	if (shown >= 9) return 5;
	return Math.ceil(shown / 2) as HeatStep;
}

/** The tiles in order: followed first, then the Brief's order; hidden topics never appear. */
export function heatmapTopics(
	summaries: readonly TopicSummary[],
	states: ReadonlyMap<string, TopicState>,
): TopicSummary[] {
	return orderMyTopics(summaries, states).visible;
}

/** Nothing to shade: no visible topic showed an item in the window (or there are none). */
export function heatmapIsQuiet(visible: readonly Pick<TopicSummary, 'shown'>[]): boolean {
	return visible.every((topic) => heatStep(topic.shown) === 0);
}

export function tileCounts(topic: Pick<TopicSummary, 'shown' | 'filteredOut'>): string {
	return `${topic.shown} shown · ${topic.filteredOut} out`;
}

function channel(hex: string, at: number): number {
	const value = parseInt(hex.slice(at, at + 2), 16) / 255;
	return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
	return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

/** WCAG 2 contrast ratio of two `#rrggbb` colours. */
export function contrastRatio(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (hi + 0.05) / (lo + 0.05);
}
