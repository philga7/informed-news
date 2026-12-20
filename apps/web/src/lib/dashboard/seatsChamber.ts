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

export type SeatParty = { name: string; value: number };

/**
 * A segment's party rows (NEWS-443), or null when it has none worth drawing: a list of
 * whole seat counts that adds up exactly to the segment's value. The server holds posts
 * to that rule; the shell reads leniently and falls back to the one-colour bloc.
 */
export function segmentParties(segment: { name?: string; value: number; parties?: unknown }): SeatParty[] | null {
	const raw = segment.parties;
	if (!Array.isArray(raw) || raw.length === 0) return null;
	const parties: SeatParty[] = [];
	let sum = 0;
	for (const entry of raw as unknown[]) {
		if (typeof entry !== 'object' || entry === null) return null;
		const { name, value } = entry as { name?: unknown; value?: unknown };
		if (typeof name !== 'string' || typeof value !== 'number' || !Number.isInteger(value) || value < 0) return null;
		parties.push({ name, value });
		sum += value;
	}
	return sum === segment.value ? parties : null;
}

/** How far a try sits from the bloc's lightness: 0, +14, -14, +24, -24, +34 … */
function shadeOffset(attempt: number): number {
	if (attempt === 0) return 0;
	const step = 4 + 10 * Math.ceil(attempt / 2);
	return attempt % 2 === 1 ? step : -step;
}

/**
 * Lightness stays inside this range so a shade is never near white or near black, and
 * keeps seats at least 3:1 against the dark card and well clear of the unheld grey.
 */
const SHADE_MIN = 40;
const SHADE_MAX = 90;
/** Drawn shades closer than this to an earlier one are skipped. */
const SHADE_GAP = 8;

/** The shades the drawing steps through: the bloc's own, then lighter and darker by turns. */
function steppedLightness(base: number): number[] {
	const used: number[] = [];
	for (let attempt = 0; attempt < 12; attempt += 1) {
		const lightness = Math.min(SHADE_MAX, Math.max(SHADE_MIN, base + shadeOffset(attempt)));
		if (used.every((other) => Math.abs(other - lightness) >= SHADE_GAP)) used.push(lightness);
	}
	return used;
}

/** `count` lightnesses spread evenly over the range with the bloc's own kept as the first. */
function spreadLightness(base: number, count: number): number[] {
	const others = count - 1;
	let best = { lower: 0, gap: -1 };
	for (let lower = 0; lower <= others; lower += 1) {
		const upper = others - lower;
		const below = lower === 0 ? Infinity : (base - SHADE_MIN) / lower;
		const above = upper === 0 ? Infinity : (SHADE_MAX - base) / upper;
		const gap = Math.min(below, above);
		if (gap > best.gap) best = { lower, gap };
	}
	const spread: number[] = [];
	for (let step = 1; step <= best.lower; step += 1) spread.push(base - (step * (base - SHADE_MIN)) / best.lower);
	for (let step = 1; step <= others - best.lower; step += 1) spread.push(base + (step * (SHADE_MAX - base)) / (others - best.lower));
	spread.sort((a, b) => Math.abs(a - base) - Math.abs(b - base) || a - b);
	return [base, ...spread.map((lightness) => Math.round(lightness * 10) / 10)];
}

/**
 * The lightness for each of `count` parties of a bloc whose colour sits at `base`. Up to as
 * many parties as the drawn steps allow, those steps (the bloc's own, then lighter and darker
 * by turns, clamped, none within a few points of another). Past that, all of them are spread
 * evenly so no two parties sit close.
 */
function shadeLightness(base: number, count: number): number[] {
	const stepped = steppedLightness(Math.min(SHADE_MAX, Math.max(SHADE_MIN, base)));
	if (count <= stepped.length) return stepped.slice(0, count);
	return spreadLightness(Math.min(SHADE_MAX, Math.max(SHADE_MIN, base)), count);
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
	const value = hex.replace('#', '');
	const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(value.slice(at, at + 2), 16) / 255) as [number, number, number];
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const lightness = (max + min) / 2;
	if (max === min) return { h: 0, s: 0, l: Math.round(lightness * 100) };
	const delta = max - min;
	const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
	let hue: number;
	if (max === r) hue = (g - b) / delta + (g < b ? 6 : 0);
	else if (max === g) hue = (b - r) / delta + 2;
	else hue = (r - g) / delta + 4;
	return { h: Math.round(hue * 60), s: Math.round(saturation * 100), l: Math.round(lightness * 100) };
}

/** A party's colour: its bloc's hue and saturation, a lighter or darker shade by position among `partyCount`. */
export function partyShade(blocColor: string, partyIndex: number, partyCount = partyIndex + 1): string {
	const { h, s, l } = hexToHsl(blocColor);
	const lightness = shadeLightness(l, Math.max(partyCount, partyIndex + 1))[partyIndex] ?? l;
	return `hsl(${h} ${s}% ${lightness}%)`;
}

export type SeatSlot = { segment: number | null; party: number | null };

/**
 * Seat order with parties: each seat's segment (null: unheld) and, when the segment has
 * usable party rows, which party within it, in the order the agent sent them.
 */
export function seatSlots(segments: readonly { name?: string; value: number; parties?: unknown }[], total: number): SeatSlot[] {
	const order = seatOrder(
		segments.map((segment) => segment.value),
		total,
	);
	const seen = segments.map(() => 0);
	const partyRows = segments.map((segment) => segmentParties(segment));
	return order.map((segment) => {
		if (segment === null) return { segment: null, party: null };
		const spot = seen[segment] ?? 0;
		seen[segment] = spot + 1;
		const parties = partyRows[segment] ?? null;
		if (parties === null) return { segment, party: null };
		let upTo = 0;
		for (let party = 0; party < parties.length; party += 1) {
			upTo += parties[party]?.value ?? 0;
			if (spot < upTo) return { segment, party };
		}
		return { segment, party: null };
	});
}
