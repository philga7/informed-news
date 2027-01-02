import { afterAll, describe, expect, it } from 'vitest';
import { database, databaseAnswers } from './database';

// CI sets this on the throwaway Postgres. Without it, only the "down" case runs.
const url = process.env.INFORMED_NEWS_TEST_DATABASE_URL;

describe('databaseAnswers', () => {
	it('is false, not an error, when the settings are missing', async () => {
		expect(await databaseAnswers({})).toBe(false);
	});

	describe.skipIf(!url)('with a real Postgres', () => {
		const { hostname, port, password } = new URL(url ?? 'postgres://x:x@localhost:1/x');
		const env = { POSTGRES_HOST: hostname, POSTGRES_PORT: port, POSTGRES_PASSWORD: password };
		afterAll(() => database(env).end());

		it('is true when the database answers', async () => {
			expect(await databaseAnswers(env)).toBe(true);
		});
	});
});
