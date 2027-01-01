// Which posts from different outlets are about one event, by meaning, with the local model's vectors.
import { unpack } from './embed.mjs';

/** How many outlets the posts are from. */
export const outletCount = (posts) => new Set(posts.map((p) => p.outlet)).size;

/** How alike two vectors of length 1 are, up to 1. */
export const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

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
	return [...new Set(groupOf)].map((group) => group.map((i) => posts[i])).filter((group) => outletCount(group) > 1);
}

/** The middle of the vectors of `group`, of length 1. */
export function middleOf(group) {
	const vectors = group.map((p) => unpack(p.vec));
	const sum = vectors[0].map((_, k) => vectors.reduce((total, v) => total + v[k], 0));
	const length = Math.hypot(...sum);
	return sum.map((x) => x / length);
}
