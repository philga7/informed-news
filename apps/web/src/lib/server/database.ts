import pg from 'pg';
import { readConnection, type Env } from './connection';

let pool: pg.Pool | undefined;

/** One pool for the process, opened on first use. Throws when the settings are missing or refused. */
export function database(env: Env): pg.Pool {
	if (!pool) {
		pool = new pg.Pool({ ...readConnection(env), connectionTimeoutMillis: 3000, query_timeout: 3000 });
		// Without a listener, a dropped idle connection would stop the process.
		pool.on('error', (error) => console.error('database connection lost:', error.message));
	}
	return pool;
}

export async function databaseAnswers(env: Env): Promise<boolean> {
	try {
		await database(env).query('select 1');
		return true;
	} catch (error) {
		console.error('database check failed:', error instanceof Error ? error.message : 'unknown error');
		return false;
	}
}
