import { describe, expect, it } from 'vitest';
import {
	CHAMBER_MAX_SEATS,
	CHAMBER_MIN_WIDTH_PX,
	chamberLayout,
	chamberRows,
	drawAsChamber,
	seatOrder,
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
