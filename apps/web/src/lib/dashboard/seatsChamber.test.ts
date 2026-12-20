import { describe, expect, it } from 'vitest';
import {
	CHAMBER_MAX_SEATS,
	CHAMBER_MIN_WIDTH_PX,
	chamberLayout,
	chamberRows,
	drawAsChamber,
	partyShade,
	seatOrder,
	seatSlots,
	segmentParties,
} from './seatsChamber';

describe('chamber rows (NEWS-456)', () => {
	it('draws 120 seats in 6 rows, as the election drawing does', () => {
		expect(chamberRows(120)).toHaveLength(6);
		expect(chamberRows(120).reduce((sum, row) => sum + row, 0)).toBe(120);
	});

	it('gives outer rows more seats than inner rows', () => {
		const rows = chamberRows(120);
		for (let index = 1; index < rows.length; index += 1) {
			expect(rows[index]).toBeGreaterThanOrEqual(rows[index - 1] ?? 0);
		}
	});

	it('places every seat for any total up to 650', () => {
		for (const total of [1, 2, 3, 7, 50, 99, 120, 300, 435, 650]) {
			const seats = chamberLayout(total).seats;
			expect(seats).toHaveLength(total);
			for (const seat of seats) {
				expect(Number.isFinite(seat.x)).toBe(true);
				expect(Number.isFinite(seat.y)).toBe(true);
			}
		}
	});

	it('orders seats from the left end of the arc to the right', () => {
		const seats = chamberLayout(120).seats;
		const first = seats[0];
		const last = seats[seats.length - 1];
		expect(first?.x).toBeLessThan(last?.x ?? 0);
		const angles = seats.map((seat) => seat.angle);
		expect([...angles].sort((a, b) => b - a)).toEqual(angles);
	});

	it('keeps seats from overlapping', () => {
		const { seats, seatRadius } = chamberLayout(650);
		const sample = seats.filter((_, index) => index % 7 === 0);
		for (const a of sample) {
			for (const b of seats) {
				if (a === b) continue;
				const distance = Math.hypot(a.x - b.x, a.y - b.y);
				expect(distance).toBeGreaterThanOrEqual(seatRadius * 2 - 1e-6);
			}
		}
	});

	it('draws nothing for zero seats', () => {
		expect(chamberLayout(0).seats).toEqual([]);
	});
});

describe('seat colouring order (NEWS-456)', () => {
	it('runs segments in order with unheld seats in the middle', () => {
		const order = seatOrder([58, 52], 120);
		expect(order).toHaveLength(120);
		expect(order.slice(0, 58).every((value) => value === 0)).toBe(true);
		expect(order.slice(58, 68).every((value) => value === null)).toBe(true);
		expect(order.slice(68).every((value) => value === 1)).toBe(true);
	});

	it('puts the unheld seats after the first half of the segments', () => {
		const order = seatOrder([10, 10, 10], 40);
		expect(order.slice(0, 10).every((value) => value === 0)).toBe(true);
		expect(order.slice(10, 20).every((value) => value === 1)).toBe(true);
		expect(order.slice(20, 30).every((value) => value === null)).toBe(true);
		expect(order.slice(30).every((value) => value === 2)).toBe(true);
	});

	it('has no unheld seats when the segments fill the total', () => {
		expect(seatOrder([3, 2], 5)).toEqual([0, 0, 0, 1, 1]);
	});

	it('skips a segment with no seats', () => {
		expect(seatOrder([2, 0, 1], 3)).toEqual([0, 0, 2]);
	});
});

describe('chamber or bar (NEWS-456)', () => {
	it('draws a chamber for 650 seats or fewer on a screen 360px wide or more', () => {
		expect(CHAMBER_MAX_SEATS).toBe(650);
		expect(CHAMBER_MIN_WIDTH_PX).toBe(360);
		expect(drawAsChamber(120, true)).toBe(true);
		expect(drawAsChamber(650, true)).toBe(true);
	});

	it('draws the bar above 650 seats, on a narrow phone, or with no seats', () => {
		expect(drawAsChamber(651, true)).toBe(false);
		expect(drawAsChamber(120, false)).toBe(false);
		expect(drawAsChamber(0, true)).toBe(false);
	});
});

describe('party rows (NEWS-443)', () => {
	const coalition = {
		name: 'Coalition',
		value: 58,
		parties: [
			{ name: 'Party A', value: 32 },
			{ name: 'Party B', value: 11 },
			{ name: 'Party C', value: 8 },
			{ name: 'Party D', value: 7 },
		],
	};

	it('takes a segment parties list only when it is whole numbers adding up to the segment', () => {
		expect(segmentParties(coalition)).toEqual(coalition.parties);
		expect(segmentParties({ name: 'Opposition', value: 52 })).toBeNull();
		expect(segmentParties({ ...coalition, parties: [] })).toBeNull();
		expect(segmentParties({ ...coalition, parties: coalition.parties.slice(0, 3) })).toBeNull();
		expect(segmentParties({ ...coalition, parties: 'many' })).toBeNull();
		expect(segmentParties({ ...coalition, parties: [{ name: 'A', value: 57.5 }, { name: 'B', value: 0.5 }] })).toBeNull();
		expect(segmentParties({ ...coalition, parties: [{ name: 'A', value: 60 }, { name: 'B', value: -2 }] })).toBeNull();
		expect(segmentParties({ ...coalition, parties: [{ name: 7, value: 58 }] })).toBeNull();
	});

	it('shades the bloc colour as the drawing does, never a new hue', () => {
		expect(partyShade('#8fb0ff', 0)).toBe('hsl(222 100% 78%)');
		expect(partyShade('#8fb0ff', 1)).toBe('hsl(222 100% 90%)');
		expect(partyShade('#8fb0ff', 2)).toBe('hsl(222 100% 64%)');
		// The drawing repeats 90% for the fourth party; a clamped shade that repeats takes the next try instead.
		expect(partyShade('#8fb0ff', 3)).toBe('hsl(222 100% 54%)');
		expect(partyShade('#f2a93b', 0)).toBe('hsl(36 88% 59%)');
		expect(partyShade('#f2a93b', 1)).toBe('hsl(36 88% 73%)');
		expect(partyShade('#f2a93b', 2)).toBe('hsl(36 88% 45%)');
		expect(partyShade('#f2a93b', 3)).toBe('hsl(36 88% 83%)');
		// Within the drawn steps (5 for this colour) the first shades do not move when the bloc has more parties; past them all shades are re-spread, so a story that adds a party can recolour earlier ones.
		expect(partyShade('#8fb0ff', 3, 5)).toBe('hsl(222 100% 54%)');
		for (const bloc of ['#8fb0ff', '#f2a93b', '#3ecf8e']) {
			const shades = Array.from({ length: 20 }, (_, index) => partyShade(bloc, index, 20));
			expect(new Set(shades).size).toBe(20);
		}
	});

	function lightnessOf(shade: string): number {
		return Number(/(\d+(?:\.\d+)?)%\)$/.exec(shade)?.[1]);
	}
	function minGap(values: number[]): number {
		const sorted = [...values].sort((a, b) => a - b);
		return Math.min(...sorted.slice(1).map((value, at) => value - (sorted[at] ?? 0)));
	}

	it('keeps every pair of parties in a bloc visibly apart', () => {
		for (const bloc of ['#8fb0ff', '#3ecf8e', '#f2a93b', '#e07a5f', '#c4b5fd', '#7fd1c7', '#f0d27a', '#f4a4c0']) {
			for (const count of [2, 3, 4, 5, 6, 7]) {
				const lights = Array.from({ length: count }, (_, index) => lightnessOf(partyShade(bloc, index, count)));
				// Seven shades across the 40-90 range, one of them the bloc colour, leave at least 7 points between any two.
				expect(minGap(lights), `${bloc} x${count}`).toBeGreaterThanOrEqual(7);
			}
			const lights = Array.from({ length: 20 }, (_, index) => lightnessOf(partyShade(bloc, index, 20)));
			// Twenty shades across 50 points cannot be closer than 2.6 apart; allow rounding.
			expect(minGap(lights), `${bloc} x20`).toBeGreaterThanOrEqual(2.5);
		}
	});

	it('never shades a party near the grey of unheld seats or near black or white', () => {
		for (const bloc of ['#8fb0ff', '#3ecf8e', '#f2a93b', '#e07a5f', '#c4b5fd', '#7fd1c7', '#f0d27a', '#f4a4c0']) {
			for (let index = 0; index < 20; index += 1) {
				const lightness = lightnessOf(partyShade(bloc, index, 20));
				expect(lightness).toBeGreaterThanOrEqual(40);
				expect(lightness).toBeLessThanOrEqual(90);
			}
		}
	});

	it('splits a bloc seats into its parties in order, with the unheld seats still in the middle', () => {
		const slots = seatSlots([coalition, { name: 'Opposition', value: 52 }], 120);
		expect(slots).toHaveLength(120);
		const run = (from: number, to: number) => slots.slice(from, to).map((slot) => `${slot.segment}.${slot.party}`);
		expect(new Set(run(0, 32))).toEqual(new Set(['0.0']));
		expect(new Set(run(32, 43))).toEqual(new Set(['0.1']));
		expect(new Set(run(43, 51))).toEqual(new Set(['0.2']));
		expect(new Set(run(51, 58))).toEqual(new Set(['0.3']));
		expect(new Set(run(58, 68))).toEqual(new Set(['null.null']));
		expect(new Set(run(68, 120))).toEqual(new Set(['1.null']));
	});

	it('leaves a segment with unusable parties as one block of seats', () => {
		const slots = seatSlots([{ ...coalition, parties: [{ name: 'A', value: 1 }] }], 58);
		expect(slots.every((slot) => slot.segment === 0 && slot.party === null)).toBe(true);
	});
});
