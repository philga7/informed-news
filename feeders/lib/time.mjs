// Times in America/New_York. Card ids use the ET date; every time sent carries the ET offset.
export const ET = 'America/New_York';

const parts = new Intl.DateTimeFormat('en-US', {
	timeZone: ET,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	second: '2-digit',
	weekday: 'short',
	hourCycle: 'h23'
});

/** The wall-clock parts of `date` in ET. */
export function etParts(date) {
	const p = {};
	for (const { type, value } of parts.formatToParts(date)) p[type] = value;
	return {
		year: Number(p.year),
		month: Number(p.month),
		day: Number(p.day),
		hour: Number(p.hour),
		minute: Number(p.minute),
		second: Number(p.second),
		weekday: p.weekday // Mon, Tue, …
	};
}

const pad = (n) => String(n).padStart(2, '0');

/** `YYYY-MM-DD` of `date` in ET. */
export function etDate(date) {
	const p = etParts(date);
	return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Minutes ET is ahead of UTC at `date` (-300 in winter, -240 in summer). */
export function etOffsetMinutes(date) {
	const p = etParts(date);
	const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
	const exact = Math.floor(date.getTime() / 1000) * 1000;
	return Math.round((wall - exact) / 60000);
}

/** ISO time at seconds precision with the ET offset, e.g. `2026-12-14T06:30:00-05:00`. */
export function etIso(date) {
	const p = etParts(date);
	const off = etOffsetMinutes(date);
	const sign = off < 0 ? '-' : '+';
	const abs = Math.abs(off);
	return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** Day of week of a `YYYY-MM-DD` date: 0 Sunday … 6 Saturday. */
export function weekdayOf(ymd) {
	const [y, m, d] = ymd.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
