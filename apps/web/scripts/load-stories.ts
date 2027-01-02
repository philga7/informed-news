// Stores story files in the site's own tables: bun run load <story.json> [more.json]
import { readFile } from 'node:fs/promises';
import { database } from '../src/lib/server/database';
import { drawMap } from '../src/lib/server/map';
import { saveStory } from '../src/lib/server/stories';
import { readStory } from '../src/lib/sitrep/read-story';

const files = process.argv.slice(2);
if (files.length === 0) throw new Error('Name at least one story file');

// Every file is checked before anything is stored.
const stories = await Promise.all(
	files.map(async (file) => {
		try {
			const story = readStory(JSON.parse(await readFile(file, 'utf8')));
			if (story.lead.kind === 'map') drawMap(story.lead);
			return story;
		} catch (error) {
			throw new Error(`${file}: ${error instanceof Error ? error.message : 'could not be read'}`);
		}
	}),
);
const pool = database(process.env);
for (const story of stories) {
	await saveStory(pool, story);
	console.log(`Stored ${story.slug}: ${story.entries.length} entries`);
}
await pool.end();
