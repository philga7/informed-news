// A story post replaces the story's own fields, so an agent that re-posts a story must send every one back.
// A field left out is cleared without an error (NEWS-530).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { eiaSpec } from '../eia/figure.mjs';
import { buildPosts } from '../runner/reply.mjs';

const SCHEMA = JSON.parse(readFileSync(new URL('../../docs/ingest.schema.json', import.meta.url), 'utf8'));
const CSV = readFileSync(new URL('../eia/fixtures/psw00.csv', import.meta.url), 'utf8');
const NOW = new Date('2026-12-28T18:00:00Z');

// The nested lists. A post that leaves one out keeps what is stored (docs/INGEST.md).
const KEPT_WHEN_LEFT_OUT = ['sources', 'tags', 'categoryIds', 'dates', 'panels', 'links', 'artifactIds'];
const CONTRACT = Object.keys(SCHEMA.$defs.story.properties);
const OWN_FIELDS = CONTRACT.filter((key) => !KEPT_WHEN_LEFT_OUT.includes(key));

// Fields whose value matters to the code under test. Any other field gets a marker value.
const VALUES = {
	id: 'desk:story:iran', role: 'branch', hubId: 'desk:story:hub', status: 'active', cadence: 'daily',
	nowUpdatedAt: '2026-12-27T12:00:00.000Z', lastCheckedAt: '2026-12-28T12:00:00.000Z', nextCheckAt: '2026-12-29T00:00:00.000Z'
};

/** A stored story, as the site reads it back, with every one of `fields` set. */
function storedStory(fields) {
	const own = Object.fromEntries(fields.filter((key) => key !== 'kind').map((key) => [key, VALUES[key] ?? `stored ${key}`]));
	return { ...own, ...Object.fromEntries(KEPT_WHEN_LEFT_OUT.map((key) => [key, []])), removedAt: null };
}

const REPOSTS = [
	{
		list: 'STORY_FIELDS in feeders/lib/official.mjs',
		sets: [],
		post: (story) => eiaSpec.build({
			env: { INGEST_BASE_URL: 'https://site.example', EIA_FEEDER_TOKEN: 'tok', EIA_STORY_ID: story.id },
			now: () => NOW,
			sleep: async () => {},
			state: { data: {} },
			good() {},
			fetch: async (url) => new Response(String(url).startsWith('https://site.example') ? JSON.stringify({ kind: 'story', item: story }) : CSV)
		})
	},
	{
		list: 'STORY_FIELDS and buildPosts in feeders/runner/reply.mjs',
		sets: ['lastCheckedAt', 'nextCheckAt'], // the check itself moves these on
		post: async (story) => buildPosts({ story, recent: [], reply: { entries: [] }, now: NOW }).story
	}
];

/** What the re-post drops or changes, one line per field, naming the list to fix. */
async function problems({ list, sets, post }, fields) {
	const story = storedStory(fields);
	const sent = await post(story);
	return fields.flatMap((key) => {
		if (sent[key] === undefined) return [`${key} is not sent back: add it to ${list}`];
		if (key === 'kind' || sets.includes(key) || sent[key] === story[key]) return [];
		return [`${key} is sent back changed: see ${list}`];
	});
}

test('the nested lists named here are still in the ingest contract', () => {
	assert.deepEqual(KEPT_WHEN_LEFT_OUT.filter((key) => !CONTRACT.includes(key)), []);
});

for (const repost of REPOSTS) {
	test(`a re-post sends back every story field in docs/ingest.schema.json: ${repost.list}`, async () => {
		assert.deepEqual(await problems(repost, OWN_FIELDS), []);
	});

	test(`a field added to the contract only is reported by name: ${repost.list}`, async () => {
		assert.deepEqual(await problems(repost, [...OWN_FIELDS, 'newField']), [`newField is not sent back: add it to ${repost.list}`]);
	});
}
