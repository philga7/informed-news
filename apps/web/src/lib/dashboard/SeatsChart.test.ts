import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import SeatsChart from './SeatsChart.svelte';
import type { RailSeat } from './storyRail';

afterEach(() => cleanup());

const panel: RailSeat = {
	title: '26th Knesset',
	segments: [
		{
			name: 'Coalition',
			value: 58,
			parties: [
				{ name: 'Party A', value: 32 },
				{ name: 'Party B', value: 11 },
				{ name: 'Party C', value: 8 },
				{ name: 'Party D', value: 7 },
			],
		},
		{
			name: 'Opposition',
			value: 52,
			parties: [
				{ name: 'Party E', value: 24 },
				{ name: 'Party F', value: 12 },
				{ name: 'Party G', value: 10 },
				{ name: 'Party H', value: 6 },
			],
		},
	],
	threshold: 61,
	total: 120,
	note: null,
} as RailSeat;

const fills = (container: HTMLElement) =>
	[...container.querySelectorAll('circle[data-seat]')].map((seat) => seat.getAttribute('fill'));

describe('SeatsChart parties (NEWS-443)', () => {
	it('draws a bloc whose party names and places run together (A1 at 1, A at 11) without a repeated key', () => {
		const names = ['P0', 'A1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'A'];
		const crowded = {
			...panel,
			segments: [{ name: 'Coalition', value: 12, parties: names.map((name) => ({ name, value: 1 })) }, { name: 'Opposition', value: 108 }],
		} as RailSeat;
		const { container } = render(SeatsChart, { panel: crowded, wide: true });
		expect(container.textContent).toContain('A1');
		expect(fills(container)).toHaveLength(120);
	});

	it('colours each party in its bloc as a shade of the bloc colour, in order', () => {
		const { container } = render(SeatsChart, { panel, wide: true });
		const colours = fills(container);
		expect(colours).toHaveLength(120);
		expect(colours.slice(0, 32).every((c) => c === 'hsl(222 100% 78%)')).toBe(true);
		expect(colours.slice(32, 43).every((c) => c === 'hsl(222 100% 90%)')).toBe(true);
		expect(colours.slice(43, 51).every((c) => c === 'hsl(222 100% 64%)')).toBe(true);
		expect(colours.slice(58, 68).every((c) => c === '#3f3f46')).toBe(true);
		expect(colours.slice(68, 92).every((c) => c === 'hsl(153 60% 53%)')).toBe(true);
		expect(colours.slice(92, 104).every((c) => c === 'hsl(153 60% 67%)')).toBe(true);
	});

	it('lists the parties under each bloc in the legend, with their numbers', () => {
		const { container } = render(SeatsChart, { panel, wide: true });
		const blocs = container.querySelectorAll('.chamber-legend > li.bloc');
		expect(blocs).toHaveLength(2);
		const first = blocs[0] as HTMLElement;
		expect(first.querySelector('.name')?.textContent).toBe('Coalition');
		const parties = [...first.querySelectorAll('ul.parties > li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
		expect(parties).toEqual(['Party A 32', 'Party B 11', 'Party C 8', 'Party D 7']);
		expect(first.querySelectorAll('.parties .swatch')).toHaveLength(4);
	});

	it('keeps the bar blocs only on a narrow phone and lists the parties in the legend', () => {
		const { container } = render(SeatsChart, { panel, wide: false });
		expect(container.querySelector('[data-seats="bar"]')).not.toBeNull();
		expect(container.querySelectorAll('.seat-fill .seg')).toHaveLength(3);
		expect(container.querySelectorAll('.legend ul.parties > li')).toHaveLength(8);
		// The bar has no party colours, so the legend shows no party swatches either.
		expect(container.querySelectorAll('.parties .swatch')).toHaveLength(0);
	});

	it('keeps the bar over 650 seats, blocs only, with the parties in the legend', () => {
		const big: RailSeat = {
			...panel,
			segments: [
				{ name: 'Left', value: 400, parties: [{ name: 'L1', value: 300 }, { name: 'L2', value: 100 }] },
				{ name: 'Right', value: 300 },
			],
			total: 700,
		};
		const { container } = render(SeatsChart, { panel: big, wide: true });
		expect(container.querySelector('[data-seats="bar"]')).not.toBeNull();
		expect(container.querySelectorAll('.seat-fill .seg')).toHaveLength(2);
		expect(container.querySelectorAll('.legend ul.parties > li')).toHaveLength(2);
	});

	it('leaves a bloc whose parties do not add up as one colour with no party rows', () => {
		const odd: RailSeat = {
			...panel,
			segments: [{ name: 'Coalition', value: 58, parties: [{ name: 'A', value: 1 }] }, { name: 'Opposition', value: 52 }],
		};
		const { container } = render(SeatsChart, { panel: odd, wide: true });
		expect(container.querySelectorAll('ul.parties')).toHaveLength(0);
		expect(new Set(fills(container).slice(0, 58))).toEqual(new Set(['#8fb0ff']));
	});

	it('draws a panel with no parties exactly as before', () => {
		const plain: RailSeat = {
			...panel,
			segments: [{ name: 'Coalition', value: 58 }, { name: 'Opposition', value: 52 }],
		};
		const { container } = render(SeatsChart, { panel: plain, wide: true });
		expect(container.querySelectorAll('ul.parties')).toHaveLength(0);
		expect(fills(container)[0]).toBe('#8fb0ff');
		expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('Coalition 58, Opposition 52, threshold 61, total 120');
	});

	it('names the parties in the chart label', () => {
		const { container } = render(SeatsChart, { panel, wide: true });
		expect(container.querySelector('svg')?.getAttribute('aria-label')).toContain('Coalition 58 (Party A 32, Party B 11, Party C 8, Party D 7)');
	});
});
