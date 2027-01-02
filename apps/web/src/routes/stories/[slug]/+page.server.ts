import { error } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { database } from '$lib/server/database';
import { drawMap } from '$lib/server/map';
import { findStory, listStories } from '$lib/server/stories';
import { SLUG } from '$lib/sitrep/read-story';
import type { PageServerLoad } from './$types';

async function read(slug: string) {
	try {
		const pool = database(env);
		return await Promise.all([findStory(pool, slug), listStories(pool)]);
	} catch (cause) {
		console.error('a story could not be read:', cause instanceof Error ? cause.message : 'unknown error');
		error(503, 'This story can’t be read right now. Try again in a minute.');
	}
}

export const load: PageServerLoad = async ({ params }) => {
	const [story, stories] = SLUG.test(params.slug) ? await read(params.slug) : [null, []];
	if (!story) error(404, 'There is no story at this address.');
	return {
		story,
		map: story.lead.kind === 'map' ? drawMap(story.lead) : null,
		others: stories.filter((other) => other.slug !== story.slug),
		now: new Date().toISOString(),
	};
};
