import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { LEADS, sampleStory } from '$lib/sitrep/sample';
import { findStory, listStories, saveStory } from './stories';

// CI sets this on the throwaway Postgres. The tests make a database of their own there, and drop only that one.
const url = process.env.INFORMED_NEWS_TEST_DATABASE_URL;

describe.skipIf(!url)('stories in a real Postgres', () => {
	const own = `informed_news_stories_${process.pid}`;
	const server = new pg.Client({ connectionString: url });
	const at = new URL(url ?? 'postgres://localhost/x');
	at.pathname = own;
	const pool = new pg.Pool({ connectionString: at.href });
	beforeAll(async () => {
		await server.connect();
		await server.query(`create database ${own}`);
	});
	afterAll(async () => {
		await pool.end();
		await server.query(`drop database ${own}`);
		await server.end();
	});

	it('is an empty site before any story was loaded', async () => {
		expect(await listStories(pool)).toEqual([]);
		expect(await findStory(pool, 'harbor')).toBeNull();
	});

	it('gives back exactly what was stored, entries in order', async () => {
		for (const lead of LEADS) {
			const story = sampleStory(lead, lead.kind);
			await saveStory(pool, story);
			expect(await findStory(pool, lead.kind)).toEqual(story);
		}
	});

	it('stores two stories that use the same entry ids', async () => {
		const other = { ...sampleStory(LEADS[0], 'map'), slug: 'same-ids' };
		await saveStory(pool, other);
		expect(await findStory(pool, 'same-ids')).toEqual(other);
		expect((await findStory(pool, 'map'))?.entries).toEqual(other.entries);
	});

	it('puts a new copy in place of the old one', async () => {
		const story = sampleStory(LEADS[0], 'map');
		story.title = 'Renamed';
		story.entries.pop();
		await saveStory(pool, story);
		expect(await findStory(pool, 'map')).toEqual(story);
	});

	it('changes nothing when an entry is refused', async () => {
		const before = await findStory(pool, 'map');
		const story = sampleStory(LEADS[0], 'map');
		story.title = 'Half stored';
		story.entries[2]!.label = 'Verified' as never;
		await expect(saveStory(pool, story)).rejects.toThrow(/check constraint/);
		expect(await findStory(pool, 'map')).toEqual(before);
	});

	it('lists each story with its newest entry, the newest story first', async () => {
		const later = sampleStory(LEADS[0], 'later');
		later.entries[0]!.day = '2026-06-09';
		await saveStory(pool, later);
		const cards = await listStories(pool);
		expect(cards).toHaveLength(LEADS.length + 2);
		expect(cards[0]).toEqual({
			slug: 'later',
			title: 'The harbor',
			status: 'developing',
			checkedAt: later.checkedAt,
			latest: { day: '2026-06-09', label: 'Claim · no evidence shown', headline: '<b>Bold</b> claim' },
		});
	});
});
