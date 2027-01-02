import { describe, expect, it } from 'vitest';
import { readConnection } from './connection';

const password = { POSTGRES_PASSWORD: 'x' };
const qa = { ...password, INFORMED_NEWS_INSTANCE: 'qa', POSTGRES_USER: 'informed_news_qa' };

describe('readConnection', () => {
	it('opens the live database by default', () => {
		expect(readConnection(password)).toEqual({
			host: 'postgres',
			port: 5432,
			user: 'informed_news',
			password: 'x',
			database: 'informed_news',
		});
	});

	it('opens the QA database for QA', () => {
		expect(readConnection(qa).database).toBe('informed_news_qa');
	});

	it.each([
		['QA on the live database', { ...qa, POSTGRES_DB: 'informed_news' }, /qa refused database/],
		['QA under the live role', { ...qa, POSTGRES_USER: 'informed_news' }, /live role/],
		['QA with no role set', { ...qa, POSTGRES_USER: '' }, /live role/],
		['live on the QA database', { ...password, POSTGRES_DB: 'informed_news_qa' }, /live refused database/],
		['an unknown instance', { ...password, INFORMED_NEWS_INSTANCE: 'test' }, /must be live or qa/],
		['a missing password', {}, /POSTGRES_PASSWORD/],
		['a bad port', { ...password, POSTGRES_PORT: 'abc' }, /POSTGRES_PORT/],
		['a port past the last one', { ...password, POSTGRES_PORT: '65536' }, /POSTGRES_PORT/],
	])('refuses %s', (_name, env, message) => {
		expect(() => readConnection(env)).toThrow(message);
	});
});
