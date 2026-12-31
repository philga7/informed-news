// What the briefs and the due checks' state line both ask of an entry (NEWS-482, NEWS-523): whether it still
// stands on the timeline, and whether it backs the numbers in a text that cites it.
import { etDate } from '../lib/time.mjs';

/** The day an entry is dated: its own, or the ET day of its time. */
export const day = (entry) => (entry.precision === 'day' ? entry.occurredAt.slice(0, 10) : etDate(new Date(entry.occurredAt)));

/** True when a read-back entry is off the timeline. A correction counts only from its own time, as on the page. */
export async function gone(entry, site, now) {
	if (!entry || entry.removedAt) return true;
	if (!entry.correctedBy) return false;
	const correction = await site.entry(entry.correctedBy);
	return !correction || Date.parse(correction.occurredAt) <= now.getTime();
}

const SCALES = { hundred: 1e2, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12, k: 1e3, m: 1e6, b: 1e9, bn: 1e9, t: 1e12, tn: 1e12 };
const WORDS = new Map(
	['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'].map((w, i) => [w, i])
);
['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].forEach((w, i) => WORDS.set(w, 20 + 10 * i));
const TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const NUMBER = new RegExp(
	// "47", "1,200", "1.5", then "47B" or "47 billion"; or "three", "twenty-one", then "three million".
	String.raw`(\d[\d,]*(?:\.\d+)?)(?:(k|m|bn|b|tn|t)\b|[\s-]?(hundred|thousand|million|billion|trillion)\b)?` +
		String.raw`|\b(?:(${TENS})-(one|two|three|four|five|six|seven|eight|nine)|(${[...WORDS.keys()].join('|')}))\b(?:[\s-](hundred|thousand|million|billion|trillion)\b)?`,
	'gi'
);

/** Every number in `text` as its value, so "1.2 million", "1.2M" and "1,200,000" are one. "One" alone is rarely a count. */
export function numbersIn(text) {
	const out = new Set();
	for (const [, digits, letter, word, tens, unit, single, wordScale] of String(text).matchAll(NUMBER)) {
		const scale = SCALES[(letter ?? word ?? wordScale)?.toLowerCase()] ?? 1;
		if (single && scale === 1 && single.toLowerCase() === 'one') continue;
		const value = digits ? Number(digits.replace(/,/g, '')) : tens ? WORDS.get(tens.toLowerCase()) + WORDS.get(unit.toLowerCase()) : WORDS.get(single.toLowerCase());
		out.add(Number((value * scale).toPrecision(12)));
	}
	return out;
}

/** The numbers an entry supports: those it states, the year and day of its date, and how many sources it has ("two outlets"). */
function supported(entry) {
	const said = [entry.headline, entry.body, ...(entry.changes ?? []), ...(entry.records ?? [])].filter(Boolean).join('\n');
	const [year, , dayOfMonth] = entry.date.split('-').map(Number);
	return [...numbersIn(said), year, dayOfMonth, entry.sources?.length ?? 0];
}

/** The first number in `text` that none of the entries it cites supports, or undefined. */
export function looseNumber(text, cited) {
	const known = new Set(cited.flatMap(supported));
	return [...numbersIn(text)].find((n) => !known.has(n));
}

/** A link in a text that must have none. */
export const LINK = /https?:\/\/|\bwww\.|\]\(/i;
