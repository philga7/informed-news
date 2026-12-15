// The next check from a story's cadence text (docs/STORY_DESK.md, "The next check").
import { etParts, etIso, etOffsetMinutes } from '../lib/time.mjs';

const HOUR = 3600_000;
const DAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** The instant at ET wall clock y-m-d h:mi. */
function etInstant(y, m, d, h, mi) {
	const wall = Date.UTC(y, m - 1, d, h, mi);
	let inst = wall - etOffsetMinutes(new Date(wall)) * 60_000;
	inst = wall - etOffsetMinutes(new Date(inst)) * 60_000;
	return inst;
}

/** Times named in the text, as [hour, minute] in 24-hour form: "9 AM", "9:30 pm", "noon", "midnight". */
function namedTimes(text) {
	const out = [];
	for (const m of text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?\b/g)) {
		let h = Number(m[1]) % 12;
		if (m[3] === 'p') h += 12;
		const mi = m[2] ? Number(m[2]) : 0;
		if (h < 24 && mi < 60) out.push([h, mi]);
	}
	if (/\bnoon\b/.test(text)) out.push([12, 0]);
	if (/\bmidnight\b/.test(text)) out.push([0, 0]);
	return out;
}

function namedDays(text) {
	const out = new Set();
	// Whole day words only ("mon", "monday", "mondays"), so "monthly" or "saturation" don't count.
	for (const m of text.matchAll(/\b(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|urday|sday|rsday)?s?\b/g)) out.add(DAYS[m[1].slice(0, 3)]);
	return out;
}

/**
 * The next check after `now` (a Date), as an ISO time with the ET offset. Without named times, the
 * interval steps on from `previous` (the story's last nextCheckAt) when there is one, so a daily check
 * keeps its time of day instead of drifting later with each run.
 */
export function nextCheckAt(cadence, now, previous = null) {
	const text = String(cadence ?? '').toLowerCase();
	const weekly = /\bweek(ly)?\b/.test(text);
	const times = namedTimes(text);
	if (times.length) {
		const p = etParts(now);
		const days = namedDays(text);
		if (weekly && !days.size) {
			// The weekly day is the one it was scheduled for, so a late check doesn't move it.
			const prev = previous ? new Date(previous) : null;
			const base = prev && !Number.isNaN(prev.getTime()) ? etParts(prev) : p;
			days.add(new Date(Date.UTC(base.year, base.month - 1, base.day)).getUTCDay());
		}
		let best = null;
		for (let k = 0; k <= 8; k += 1) {
			const date = new Date(Date.UTC(p.year, p.month - 1, p.day + k));
			if (days.size && !days.has(date.getUTCDay())) continue;
			for (const [h, mi] of times) {
				const t = etInstant(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), h, mi);
				if (t > now.getTime() && (best === null || t < best)) best = t;
			}
			if (best !== null) break;
		}
		if (best !== null) return etIso(new Date(best));
	}
	let hours = 24;
	const every = /\bevery\s+(\d{1,3})\s*(?:h|hr|hrs|hour|hours)\b/.exec(text);
	if (every && Number(every[1]) > 0) hours = Number(every[1]);
	else if (/\bhourly\b|\bevery hour\b/.test(text)) hours = 1;
	else if (weekly) hours = 24 * 7;
	else if (/\btwice\b/.test(text)) hours = 12;
	const step = hours * HOUR;
	const prev = previous ? Date.parse(previous) : NaN;
	// Step on from the last scheduled check, but never to less than half an interval from now.
	if (Number.isFinite(prev) && prev <= now.getTime() && now.getTime() - prev < 7 * 24 * HOUR) {
		let t = prev + step;
		while (t - now.getTime() < step / 2) t += step;
		return etIso(new Date(t));
	}
	return etIso(new Date(now.getTime() + step));
}
