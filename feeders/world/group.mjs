// Which posts from different outlets may be about one event, by the telling words they share (NEWS-553). No AI.
const STOP = new Set(
	('about after again against amid among because been before being between could during every first from have here into just last like live make more most much news only over says said some than that their them then there these they this those through time today under until what when where which while will with would year your breaking president people report update wednesday tuesday thursday monday friday saturday sunday january february march april june july august september october november december also were according officials official').split(' ')
);
/** Posts sharing fewer words than this are never matched, however rare the words are. */
const SHARED_MIN = 3;
/** How much of the shorter post's weight the shared words must carry, and the least total weight. */
const SHARE = 0.2;
const WEIGHT_MIN = 12;

/** The telling words of a post: 4 letters or more, or a number of 3 digits or more, without links or accents. */
export function wordsOf({ text, title }) {
	const plain = `${text} ${title}`.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/https?:\S+|\S+\.\w+\/\S+/g, ' ').replace(/[’']s\b/g, '');
	return new Set((plain.match(/[a-z]{4,}|\d{3,}/g) ?? []).map((w) => w.replace(/s$/, '')).filter((w) => !STOP.has(w)));
}

/** Groups of posts linked by shared words, each with two outlets or more. A word counts for more the rarer it is in `posts`. */
export function groupPosts(posts) {
	const words = posts.map(wordsOf);
	const seen = new Map();
	for (const set of words) for (const w of set) seen.set(w, (seen.get(w) ?? 0) + 1);
	const weigh = (list) => list.reduce((sum, w) => sum + Math.log(posts.length / seen.get(w)), 0);
	const total = words.map((set) => weigh([...set]));
	const parent = posts.map((_, i) => i);
	const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
	for (let i = 0; i < posts.length; i += 1) {
		for (let j = i + 1; j < posts.length; j += 1) {
			if (posts[i].outlet === posts[j].outlet) continue;
			const shared = [...words[i]].filter((w) => words[j].has(w));
			if (shared.length < SHARED_MIN) continue;
			const weight = weigh(shared);
			if (weight >= WEIGHT_MIN && weight >= SHARE * Math.min(total[i], total[j])) parent[root(i)] = root(j);
		}
	}
	const groups = new Map();
	posts.forEach((post, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), post]));
	return [...groups.values()].filter((group) => new Set(group.map((p) => p.outlet)).size > 1);
}
