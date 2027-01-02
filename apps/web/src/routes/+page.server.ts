import { error } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { database } from '$lib/server/database';
import { listStories } from '$lib/server/stories';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	try {
		return { stories: await listStories(database(env)) };
	} catch (cause) {
		console.error('stories could not be read:', cause instanceof Error ? cause.message : 'unknown error');
		error(503, 'The stories can’t be read right now. Try again in a minute.');
	}
};
