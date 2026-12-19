/**
 * The seats panel drawn as a chamber (NEWS-456, drawings SDPElection and PhoneSDP).
 * A half circle of seats, outer rows holding more, coloured from the left end of the
 * arc to the right in segment order, with the seats no segment holds in the middle.
 * No DOM: the component draws what this works out.
 */

/** Above this many seats the chamber is too dense to read: draw the bar. */
export const CHAMBER_MAX_SEATS = 650;
/** Below this screen width (the 320px phone) the chamber is too small: draw the bar. */
export const CHAMBER_MIN_WIDTH_PX = 360;

/** Units of the SVG: the outer radius, and the inner radius left open for the threshold label. */
const OUTER = 100;
const INNER = 40;
/** A seat's radius as a share of the row pitch, so neighbours never touch. */
const SEAT_SHARE = 0.4;
/** A small chamber keeps seats a readable size instead of growing them. */
const SEAT_MAX = 10;

export type ChamberSeat = { x: number; y: number; angle: number; row: number };

export type Chamber = {
	seats: ChamberSeat[];
	seatRadius: number;
	width: number;
	height: number;
	/** Where the threshold label sits: the middle of the open inner circle. */
	centerX: number;
	centerY: number;
};

function rowRadius(row: number, rows: number): number {
	const pitch = (OUTER - INNER) / rows;
	return INNER + pitch * (row + 0.5);
}

/** The most seats a row holds with neighbours at least one row pitch apart along the arc. */
function rowCapacity(row: number, rows: number): number {
	const pitch = (OUTER - INNER) / rows;
	return Math.floor((Math.PI * rowRadius(row, rows)) / pitch) + 1;
}

/**
 * Seats per row, innermost first: the fewest rows that hold `total`, with seats shared
 * out in proportion to each row's radius (largest remainder), never past a row's room.
 */
export function chamberRows(total: number): number[] {
	if (!Number.isFinite(total) || total <= 0) return [];
	const seats = Math.floor(total);
	let rows = 1;
	const capacityOf = (count: number): number[] =>
		Array.from({ length: count }, (_, row) => rowCapacity(row, count));
	while (capacityOf(rows).reduce((sum, value) => sum + value, 0) < seats) rows += 1;

	const capacity = capacityOf(rows);
	const radii = capacity.map((_, row) => rowRadius(row, rows));
	const radiusSum = radii.reduce((sum, value) => sum + value, 0);
	const exact = radii.map((radius) => (seats * radius) / radiusSum);
	const counts = exact.map((value, row) => Math.min(Math.floor(value), capacity[row] ?? 0));
	let left = seats - counts.reduce((sum, value) => sum + value, 0);
	const byRemainder = exact
		.map((value, row) => ({ row, remainder: value - Math.floor(value) }))
		.sort((a, b) => b.remainder - a.remainder || b.row - a.row);
	while (left > 0) {
		let placed = false;
		for (const { row } of byRemainder) {
			if (left === 0) break;
			if ((counts[row] ?? 0) < (capacity[row] ?? 0)) {
				counts[row] = (counts[row] ?? 0) + 1;
				left -= 1;
				placed = true;
			}
		}
		if (!placed) break;
	}
	return counts;
}

/** Every seat's place, ordered from the left end of the arc to the right. */
export function chamberLayout(total: number): Chamber {
	const rows = chamberRows(total);
	const pitch = rows.length > 0 ? (OUTER - INNER) / rows.length : OUTER - INNER;
	const seatRadius = Math.min(pitch * SEAT_SHARE, SEAT_MAX);
	const pad = seatRadius + 2;
	const centerX = OUTER + pad;
	const centerY = OUTER + pad;
	const seats: ChamberSeat[] = [];
	rows.forEach((count, row) => {
		const radius = rowRadius(row, rows.length);
		for (let index = 0; index < count; index += 1) {
			const angle = count === 1 ? Math.PI / 2 : Math.PI - (index * Math.PI) / (count - 1);
			seats.push({
				x: centerX + radius * Math.cos(angle),
				y: centerY - radius * Math.sin(angle),
				angle,
				row,
			});
		}
	});
	seats.sort((a, b) => b.angle - a.angle || a.row - b.row);
	return { seats, seatRadius, width: centerX * 2, height: centerY + pad, centerX, centerY };
}

/**
 * Which segment each seat goes to, in seat order: segments in order, with the seats no
 * segment holds (null) after the first half of the segments, so they sit in the middle.
 */
export function seatOrder(values: readonly number[], total: number): (number | null)[] {
	const held = values.map((value) => Math.max(0, Math.floor(value)));
	const sum = held.reduce((acc, value) => acc + value, 0);
	const unheld = Math.max(0, Math.floor(total) - sum);
	const split = Math.ceil(held.length / 2);
	const order: (number | null)[] = [];
	held.forEach((value, index) => {
		if (index === split) for (let seat = 0; seat < unheld; seat += 1) order.push(null);
		for (let seat = 0; seat < value; seat += 1) order.push(index);
	});
	if (split >= held.length) for (let seat = 0; seat < unheld; seat += 1) order.push(null);
	return order;
}

/** A chamber for 650 seats or fewer on a screen 360px wide or more; otherwise the bar. */
export function drawAsChamber(size: number, wideEnough: boolean): boolean {
	return wideEnough && size > 0 && size <= CHAMBER_MAX_SEATS;
}
