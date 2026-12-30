// One official figure on one story (NEWS-34): the part every figure feeder shares. A feeder brings its row; this
// reads the story, posts the row in the story's Official figures panel, and checks that it landed.
import { isDeepStrictEqual } from 'node:util';
import { ConfigError } from './env.mjs';
import { isId, isText } from './checks.mjs';
import { officialPanelId } from './panels.mjs';
import { siteClient } from '../runner/site.mjs';

/** A post replaces the story's own fields, so every one it has is sent again as it was read. */
const STORY_FIELDS = ['id', 'role', 'hubId', 'title', 'status', 'nowSummary', 'nowUpdatedAt', 'cadence', 'lastCheckedAt', 'nextCheckAt', 'unchangedNote', 'earlierSummary', 'sourcesNote', 'threadUrl', 'ownerUserId'];

/** A post of `story` (as just read) that adds or replaces one panel and changes nothing else. */
export function storyWithPanel(story, panel) {
	const post = { kind: 'story' };
	for (const key of STORY_FIELDS) if (story[key] !== null && story[key] !== undefined) post[key] = story[key];
	return { ...post, panels: [panel] };
}

const DAY_MS = 86_400_000;
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
export const longDate = (ymd) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });

const storedRow = (story) => story?.panels?.find((p) => p.id === officialPanelId(story.id))?.payload?.rows?.[0];

/**
 * A `runFeeder` spec for one figure.
 * read(ctx) → the reading, or throws DataError; it is kept as `lastGood` in the state file.
 * atLeast: the fewest rows a whole answer holds.   coversTo(reading) → the last date it covers, for the run report.
 * buildRow(reading) → the panel row.       period(reading) → what it covers, for the log.
 * sameRow?(stored, row) → true when the story already shows this row (default: equal in every field).
 */
export function officialFigureSpec({ name, tokenKey, storyKey, read, atLeast, coversTo, buildRow, period, sameRow = isDeepStrictEqual }) {
	const readStory = ({ env, fetch, sleep }) => siteClient({ baseUrl: env.INGEST_BASE_URL, token: env[tokenKey], fetch, sleep }).story(env[storyKey]);
	return {
		name,
		tokenKey,
		reports: true,

		async build(ctx) {
			const { env, state } = ctx;
			// The story is read on a dry run too, so these are needed there as well.
			for (const key of ['INGEST_BASE_URL', tokenKey, storyKey]) if (!env[key]) throw new ConfigError(`${key} is not set in the env file`);
			const reading = await read(ctx);
			ctx.good({ rows: reading.rows, atLeast, coversTo: coversTo(reading) });
			state.data.lastGood = reading;
			const row = buildRow(reading);

			// Read last, so as little time as possible passes before the post sends the story's fields back.
			const story = await readStory(ctx);
			if (!story || story.removedAt) throw new ConfigError(`${storyKey} names no story this agent can post to`);
			if (story.status === 'closed') return { skip: 'the story is closed' };
			const stored = storedRow(story);
			if (stored && sameRow(stored, row)) return { skip: `the story already shows ${period(reading)}` };
			if (stored?.asOf > row.asOf) return { skip: `the story shows a later figure (${stored.asOf})` };

			return storyWithPanel(story, { id: officialPanelId(story.id), kind: 'figures', title: 'Official figures', payload: { rows: [row] }, sort: 4 });
		},

		validate(item) {
			const [panel] = item.panels;
			if (!isId(panel.id)) return 'the story id is too long for a panel id';
			const { staleAfterDays, ...texts } = panel.payload.rows[0];
			return Object.values(texts).every((v) => isText(v, 500)) ? null : 'every text of the row must be 1 to 500 characters';
		},

		async onPosted([result], ctx) {
			if (result.status === 409) throw new Error(`the site refused the story: ${result.error ?? 'conflict'}`);
			const shown = storedRow(await readStory(ctx));
			if (!isDeepStrictEqual(shown, buildRow(ctx.state.data.lastGood))) throw new Error('the read-back does not show the new figure');
		}
	};
}
