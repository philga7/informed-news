// Each story's watch words: at least half of an event's posts must hold one of them. First drafts by Claude, to be judged
// from the watcher's list. They move to each story's Edit page when the watcher is switched on.
// A word matches whole, in any case and with or without accents; `*` at the end matches any ending.

const desk = (slug) => `storydesk:story:${slug}`;

/** Story id → its watch words. A story with none is left to its set check times. */
export const WATCH_WORDS = Object.freeze({
	[desk('ai-hacking')]: ['cyberattack*', 'cyber attack*', 'cyber emergenc*', 'hack', 'hacks', 'hacked', 'hacker*', 'hacking'],
	[desk('cuba')]: ['cuba', 'cuban*', 'havana', 'diaz-canel', 'guantanamo'],
	[desk('iran-us-israel-war')]: ['iran', 'iranian*', 'tehran', 'hormuz', 'houthi*'],
	[desk('nvidia-huang')]: ['nvidia', 'jensen huang', 'megaspeed', 'chip law', 'chip export*'],
	[desk('ilhan-omar-citizenship')]: ['ilhan omar', 'rep. omar'],
	[desk('gaza-isf')]: ['gaza', 'gazan*', 'hamas'],
	[desk('democrats-vs-musk')]: ['musk', 'starlink', 'spacex'],
	[desk('post-quantum-cryptography')]: ['quantum', 'post-quantum', 'encryption', 'cryptograph*'],
	[desk('us-greenland')]: ['greenland*', 'pituffik'],
	[desk('islam-in-america')]: ['mosque*', 'muslim*', 'cair', 'mamdani'],
	[desk('us-borders')]: ['border wall', 'border patrol', 'tohono'],
	[desk('white-house-democratic-oversight')]: ['subpoena*', 'epstein', 'raskin', 'jeffries'],
	[desk('fed-interest-rates')]: ['the fed', 'federal reserve', 'fomc', 'interest rate*', 'rate hike*', 'rate cut*'],
	[desk('scotus-ar15-ban')]: ['ar-15*', 'assault weapon*'],
	[desk('eo-14438')]: ['14438', 'federal contractor*'],
	[desk('tina-peters')]: ['tina peters'],
	[desk('fulton-county-fbi-probe')]: ['fulton county', 'dan bishop'],
	[desk('aoc-2028')]: ['ocasio-cortez', 'aoc'],
	[desk('comey-espionage-act-case')]: ['comey'],
	[desk('hegseth-impeachment')]: ['hegseth'],
	[desk('frontier-ai-google-cloud')]: ['google cloud'],
	[desk('npvic')]: ['popular vote'],
	[desk('operation-ghostbusters')]: ['ghostbusters', 'ghost student*'],
	[desk('state-separation')]: ['secession*', 'greater idaho', 'illinois separation'],
	[desk('spacex-cell-network')]: ['boost mobile', 'echostar', 'crown castle']
});

/** Lowercase, without accents, curly quotes or links. */
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[‘’]/g, "'").replace(/https?:\S+/g, ' ').toLowerCase();

/** A test for whether a text holds one of `words`, or null when there are none. */
export function wordTest(words) {
	if (!words?.length) return null;
	const parts = words.map((word) => {
		const ending = word.endsWith('*');
		const body = plain(ending ? word.slice(0, -1) : word).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
		return body + (ending ? '' : '(?![\\p{L}\\p{N}])');
	});
	const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})`, 'u');
	return (text) => pattern.test(plain(text));
}
