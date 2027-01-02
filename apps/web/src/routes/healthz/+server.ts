import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { databaseAnswers } from '$lib/server/database';
import type { RequestHandler } from './$types';

/** 200 only when the database answers, so a container without one never counts as healthy. */
export const GET: RequestHandler = async () => {
	const ok = await databaseAnswers(env);
	return json(
		{ ok, version: __APP_VERSION__, database: ok ? 'up' : 'down' },
		{ status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
	);
};
