import type pg from 'pg';
import type { Entry, Story, StoryCard } from '$lib/sitrep/types';

/**
 * The new site's tables have a Postgres schema of their own. The old site's tables, in
 * `public`, are never touched here: until the switch they are live.
 */
const TABLES = `
create schema if not exists sitrep;
create table if not exists sitrep.stories (
	slug text primary key,
	title text not null,
	status text not null check (status in ('developing', 'active', 'stalled', 'waiting')),
	lead jsonb not null,
	standing jsonb not null,
	checked_at timestamptz not null,
	next_check_at timestamptz,
	figures jsonb not null,
	dates jsonb not null,
	records jsonb not null
);
create table if not exists sitrep.entries (
	id text not null,
	story text not null references sitrep.stories (slug),
	position integer not null,
	day date not null,
	until date check (until >= day),
	label text not null check (label in (
		'Official ruling', 'Official', 'On record', 'Reported', 'Working', 'Single outlet',
		'Claim · no new evidence', 'Claim · no evidence shown'
	)),
	headline text not null,
	body text,
	parts text[] not null,
	sources jsonb not null,
	primary key (story, id),
	unique (story, position)
);`;

/** Stores a story and its entries, in place of an earlier copy, or changes nothing. */
export async function saveStory(pool: pg.Pool, story: Story): Promise<void> {
	const client = await pool.connect();
	try {
		await client.query('begin');
		// Two loads at once would both try to create the tables.
		await client.query(`select pg_advisory_xact_lock(hashtext('sitrep'))`);
		await client.query(TABLES);
		await client.query(
			`insert into sitrep.stories
				(slug, title, status, lead, standing, checked_at, next_check_at, figures, dates, records)
			values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
			on conflict (slug) do update set
				title = excluded.title, status = excluded.status, lead = excluded.lead,
				standing = excluded.standing, checked_at = excluded.checked_at,
				next_check_at = excluded.next_check_at, figures = excluded.figures,
				dates = excluded.dates, records = excluded.records`,
			[
				story.slug,
				story.title,
				story.status,
				JSON.stringify(story.lead),
				JSON.stringify(story.standing),
				story.checkedAt,
				story.nextCheckAt,
				JSON.stringify(story.figures),
				JSON.stringify(story.dates),
				JSON.stringify(story.records),
			],
		);
		await client.query('delete from sitrep.entries where story = $1', [story.slug]);
		await client.query(
			`insert into sitrep.entries (id, story, position, day, until, label, headline, body, parts, sources)
			select e->>'id', $1, n, (e->>'day')::date, (e->>'until')::date, e->>'label', e->>'headline', e->>'body',
				array(select jsonb_array_elements_text(e->'parts')), e->'sources'
			from jsonb_array_elements($2::jsonb) with ordinality as rows (e, n)`,
			[story.slug, JSON.stringify(story.entries)],
		);
		await client.query('commit');
	} catch (error) {
		await client.query('rollback');
		throw error;
	} finally {
		client.release();
	}
}

/** A database where no story was ever loaded has no tables yet: that is an empty site, not a fault. */
async function rows<Row>(pool: pg.Pool, text: string, values: unknown[] = []): Promise<Row[]> {
	try {
		return (await pool.query(text, values)).rows as Row[];
	} catch (error) {
		const code = error instanceof Error && 'code' in error ? error.code : null;
		if (code === '42P01' || code === '3F000') return [];
		throw error;
	}
}

/** Every story with its newest entry, the newest story first. */
export async function listStories(pool: pg.Pool): Promise<StoryCard[]> {
	const found = await rows<Omit<StoryCard, 'checkedAt'> & { checkedAt: Date }>(
		pool,
		`select s.slug, s.title, s.status, s.checked_at as "checkedAt",
			jsonb_build_object('day', e.day, 'label', e.label, 'headline', e.headline) as latest
		from sitrep.stories s
		join sitrep.entries e on e.story = s.slug and e.position = 1
		order by e.day desc, s.checked_at desc, s.title`,
	);
	return found.map((row) => ({ ...row, checkedAt: row.checkedAt.toISOString() }));
}

export async function findStory(pool: pg.Pool, slug: string): Promise<Story | null> {
	type Row = Omit<Story, 'checkedAt' | 'nextCheckAt' | 'entries'> & { checkedAt: Date; nextCheckAt: Date | null; entries: Entry[] };
	// One statement, so a load that runs at the same moment can't mix two copies of a story.
	const [row] = await rows<Row>(
		pool,
		`select slug, title, status, lead, standing, checked_at as "checkedAt", next_check_at as "nextCheckAt",
			figures, dates, records,
			(select coalesce(jsonb_agg(jsonb_build_object(
				'id', id, 'day', day, 'until', until, 'label', label, 'headline', headline, 'body', body,
				'parts', to_jsonb(parts), 'sources', sources) order by position), '[]')
			from sitrep.entries where story = slug) as entries
		from sitrep.stories where slug = $1`,
		[slug],
	);
	if (!row) return null;
	return { ...row, checkedAt: row.checkedAt.toISOString(), nextCheckAt: row.nextCheckAt?.toISOString() ?? null };
}
