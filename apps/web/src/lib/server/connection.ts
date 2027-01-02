export const LIVE_DATABASE = 'informed_news';
export const QA_DATABASE = 'informed_news_qa';
export const LIVE_ROLE = 'informed_news';

export type Env = Record<string, string | undefined>;

export type Connection = {
	host: string;
	port: number;
	user: string;
	password: string;
	database: string;
};

/**
 * Where the database is, from the environment. Live opens only the live database, and QA
 * only the QA one under its own role, so a QA site can never read or write live stories.
 */
export function readConnection(env: Env): Connection {
	const instance = env.INFORMED_NEWS_INSTANCE?.trim() || 'live';
	if (instance !== 'live' && instance !== 'qa') {
		throw new Error('INFORMED_NEWS_INSTANCE must be live or qa');
	}
	const own = instance === 'qa' ? QA_DATABASE : LIVE_DATABASE;
	const database = env.POSTGRES_DB?.trim() || own;
	if (database !== own) throw new Error(`${instance} refused database ${database}`);

	const user = env.POSTGRES_USER?.trim() || LIVE_ROLE;
	if (instance === 'qa' && user === LIVE_ROLE) throw new Error(`qa refused the live role ${LIVE_ROLE}`);

	const password = env.POSTGRES_PASSWORD ?? '';
	if (password.trim() === '') throw new Error('POSTGRES_PASSWORD is required');

	const port = Number(env.POSTGRES_PORT?.trim() || '5432');
	if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('POSTGRES_PORT must be a whole number from 1 to 65535');

	return { host: env.POSTGRES_HOST?.trim() || 'postgres', port, user, password, database };
}
