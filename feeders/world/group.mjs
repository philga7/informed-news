// Which posts from different outlets may be about one event: by meaning, with the local model's vectors (NEWS-554), or by
// the telling words they share when that model is down (NEWS-553).
import { unpack } from './embed.mjs';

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

/** How many outlets the posts are from. */
export const outletCount = (posts) => new Set(posts.map((p) => p.outlet)).size;
const twoOutlets = (group) => outletCount(group) > 1;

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
	return [...groups.values()].filter(twoOutlets);
}

const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

/**
 * Groups of posts whose vectors are at least `alike` (cosine) on average, each with two outlets or more. The closest
 * pairs join first. Going by the average keeps a chain of near misses from joining one event to the next.
 */
export function groupByMeaning(posts, alike) {
	const vectors = posts.map((p) => unpack(p.vec));
	const near = vectors.map((v, i) => vectors.slice(0, i).map((w) => dot(v, w)));
	const between = (i, j) => near[Math.max(i, j)][Math.min(i, j)];
	const pairs = [];
	for (let i = 0; i < posts.length; i += 1) {
		for (let j = 0; j < i; j += 1) if (posts[i].outlet !== posts[j].outlet && near[i][j] >= alike) pairs.push([i, j]);
	}
	pairs.sort((a, b) => between(...b) - between(...a));
	const groupOf = posts.map((_, i) => [i]);
	for (const [i, j] of pairs) {
		const [a, b] = [groupOf[i], groupOf[j]];
		if (a === b) continue;
		const total = a.reduce((sum, x) => sum + b.reduce((part, y) => part + between(x, y), 0), 0);
		if (total / (a.length * b.length) < alike) continue;
		a.push(...b);
		for (const x of b) groupOf[x] = a;
	}
	return [...new Set(groupOf)].map((group) => group.map((i) => posts[i])).filter(twoOutlets);
}

/** The middle of the vectors of `group`, of length 1. */
export function middleOf(group) {
	const vectors = group.map((p) => unpack(p.vec));
	const sum = vectors[0].map((_, k) => vectors.reduce((total, v) => total + v[k], 0));
	const length = Math.hypot(...sum);
	return sum.map((x) => x / length);
}

/** Which of `events` (each with its `vec`) is closest to the middle of `group`, when it is at least `alike` close (cosine). */
export function closestEvent(group, events, alike) {
	const middle = middleOf(group);
	let best;
	let closest = alike;
	for (const event of events) {
		const near = dot(middle, unpack(event.vec));
		if (near >= closest) [best, closest] = [event, near];
	}
	return best;
}
