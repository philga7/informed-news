// The Claude runner's due story checks (NEWS-417, docs/STORY_DESK.md).
import { EXIT } from '../lib/run.mjs';
import { postItems } from '../lib/ingest.mjs';
import { etIso } from '../lib/time.mjs';
import { askClaude, costUsd, pricesFrom } from './claude.mjs';
import { buildPrompt } from './prompt.mjs';
import { parseReply, buildPosts, allocateEntryIds } from './reply.mjs';
import { siteClient } from './site.mjs';
import { runJob, exitFor, defaults } from './job.mjs';

const RECENT_KEEP = 10;
/** No new story is started this long after the run began, so a slow run ends well inside the lock. */
const RUN_BUDGET_MS = 20 * 60_000;
/** One story's Claude call, searches and continuations included, ends within this. */
const CLAUDE_BUDGET_MS = 12 * 60_000;

function sameInstant(a, b) {
	return a != null && b != null && Date.parse(a) === Date.parse(b);
}

/** One due check. Returns the posts made (or that a dry run would make). Throws on any failure. */
async function checkStory(due, job, site) {
	const { env, d, state, dryRun, spend } = job;
	const now = d.now();
	const story = await site.story(due.id);
	if (!story) throw new Error(`${due.id} could not be read back`);

	state.recent ??= {};
	const mine = state.recent[due.id] ?? [];
	// The story's own recent timeline (NEWS-420), Story Desk's entries included. If the site can't
	// give it (an older server, or the read failing), fall back to the latest entry plus our own posts.
	let recent = null;
	let readFailed = false;
	try {
		recent = await site.recentEntries(due.id, RECENT_KEEP);
	} catch (err) {
		readFailed = true;
		job.log(`${due.id}: the recent-entries read failed (${err?.message ?? 'error'}); using the fallback`);
	}
	if (recent === null) {
		if (!readFailed) job.log(`${due.id}: no recent-entries read (404); using the fallback`);
		const latest = await site.latestEntry(due.id);
		recent = [...mine];
		if (latest && !recent.some((e) => e.id === latest.id)) recent.push(latest);
	}
	recent.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || (String(b.id) > String(a.id) ? 1 : String(b.id) < String(a.id) ? -1 : 0));

	const prompt = buildPrompt({ story, recent, now });
	const prices = pricesFrom(env);
	const { text } = await askClaude({
		...prompt,
		env,
		fetch: d.fetch,
		sleep: d.sleep,
		deadline: Date.now() + CLAUDE_BUDGET_MS,
		onUsage: async (usage) => {
			await spend.add(costUsd(usage, prices), d.now());
			await job.touch();
		}
	});

	const parsed = parseReply(text, now);
	if (!parsed.ok) {
		const err = new Error(`Claude's reply was refused: ${parsed.error}`);
		err.exit = EXIT.INVALID;
		throw err;
	}
	// New ids in the story's pattern, skipping any the site already holds.
	// Our own posts count for the next id too, so a backfill by another writer can't hide our numbers.
	const known = [...recent, ...mine.filter((m) => !recent.some((e) => e.id === m.id))];
	const ids = await allocateEntryIds(story, known, parsed.reply.entries.length, now, (id) => site.entryExists(id));
	const { story: storyPost, entries } = buildPosts({ story, recent, reply: parsed.reply, now, ids });
	if (dryRun) return { storyPost, entries };

	// Entries first: the story's new check is posted only once every entry has landed, so a failed
	// entry leaves the story due and its developments are looked for again.
	const post = (items) => postItems(items, { baseUrl: env.INGEST_BASE_URL, token: job.token, fetch: d.fetch, sleep: d.sleep });
	// One at a time, so an entry that landed before a failure is remembered for the next check's prompt.
	const remember = (e) => {
		state.recent[due.id] = [{ id: e.id, headline: e.headline, occurredAt: e.occurredAt, label: e.label }, ...(state.recent[due.id] ?? [])].slice(0, RECENT_KEEP);
	};
	for (const e of entries) {
		const [result] = await post([e]);
		if (result.status === 409) {
			// Most likely our own retry after a 5xx that had stored it: remember it either way, so the next prompt shows it.
			remember(e);
			throw new Error(`entry ${e.id} is already taken (409); the story stays due`);
		}
		remember(e);
	}
	await post([storyPost]);

	// Read back: the check landed, and so did each entry.
	const back = await site.story(storyPost.id);
	if (!back || !sameInstant(back.lastCheckedAt, storyPost.lastCheckedAt) || !sameInstant(back.nextCheckAt, storyPost.nextCheckAt)) {
		throw new Error('the read-back does not show the new check');
	}
	for (const e of entries) if (!(await site.entryExists(e.id))) throw new Error(`the read-back does not show entry ${e.id}`);

	return { storyPost, entries };
}

/**
 * The story ids named with `--story <id>` or `--story=<id>`, in order and once each (NEWS-510).
 * Returns { ids } or { error }. Only a dry run may name stories: it can check a story another agent
 * owns, and a real check would post to it.
 */
function namedStories(argv) {
	const ids = [];
	for (let i = 0; i < argv.length; i += 1) {
		let value;
		if (argv[i] === '--story') {
			// The next argument is the id, unless it is another flag.
			if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) value = argv[(i += 1)];
		} else if (argv[i].startsWith('--story=')) value = argv[i].slice('--story='.length);
		else continue;
		const id = value?.trim();
		if (!id) return { error: '--story needs a story id' };
		if (!ids.includes(id)) ids.push(id);
	}
	if (ids.length && !argv.includes('--dry-run')) return { error: '--story only works with --dry-run, so a named story is never posted to' };
	return { ids };
}

/**
 * Check every due story (up to RUNNER_MAX_STORIES a run), or, on a dry run, the stories named with
 * `--story`. Resolves to the exit code.
 */
export async function runChecks(deps = {}) {
	const { argv, stderr } = defaults(deps);
	const named = namedStories(argv);
	if (named.error) {
		stderr(`runner: ${named.error}`);
		return EXIT.CONFIG;
	}
	const kind = named.ids.length ? 'named' : 'due';
	// Due stories wait for a later run; nothing picks a named one up again.
	const leftOver = (n) => (kind === 'named' ? `${n} named ${n === 1 ? 'story was' : 'stories were'} not checked` : `${n} due ${n === 1 ? 'story waits' : 'stories wait'}`);
	return runJob(
		'runner',
		'RUNNER_TOKEN',
		async (job) => {
			const { env, d, state, log, notify, dryRun } = job;
			const site = siteClient({ baseUrl: env.INGEST_BASE_URL, token: job.token, fetch: d.fetch, sleep: d.sleep });
			const cap = Number(env.RUNNER_DAILY_CAP_USD);
			const max = Math.max(1, Math.min(20, Number(env.RUNNER_MAX_STORIES) || 4));

			const due = named.ids.length ? named.ids.map((id) => ({ id })) : await site.due(max);
			if (!due.length) {
				log('nothing is due');
				return EXIT.OK;
			}

			const failures = [];
			let done = 0;
			const startedAt = d.now().getTime();
			for (const [i, item] of due.entries()) {
				if (d.now().getTime() - startedAt > RUN_BUDGET_MS) {
					log(`run time budget used; ${leftOver(due.length - i)}`);
					break;
				}
				if (await job.spend.capReached(cap, d.now())) {
					const waiting = due.length - i;
					log(`daily spend cap reached; ${leftOver(waiting)}`);
					if (!dryRun && (await job.spend.takeCapNotice(d.now()))) {
						await notify(`informed-news runner: the daily spend cap is reached ($${(await job.spend.spent(d.now())).toFixed(2)} of $${cap.toFixed(2)}); ${waiting} due ${waiting === 1 ? 'story waits' : 'stories wait'} until tomorrow (ET)`);
					}
					break;
				}
				await job.touch();
				try {
					const { storyPost, entries } = await checkStory(item, job, site);
					done += 1;
					if (dryRun) {
						log(`dry run for ${item.id}, nothing posted`);
						d.stdout(JSON.stringify([storyPost, ...entries], null, 2));
					} else {
						log(`${item.id}: checked, ${entries.length ? `${entries.length} new ${entries.length === 1 ? 'entry' : 'entries'}` : 'nothing new'}; next check ${storyPost.nextCheckAt}`);
					}
				} catch (err) {
					failures.push({ id: item.id, message: err?.message ?? 'unexpected error', exit: err?.exit ?? exitFor(err) });
				}
			}

			if (failures.length) {
				const detail = failures.map((f) => `${f.id}: ${f.message}`).join('; ');
				await notify(`informed-news runner failed: ${failures.length} of ${failures.length + done} ${kind} checks failed at ${etIso(d.now())}: ${detail}`);
				return failures[0].exit;
			}
			return EXIT.OK;
		},
		deps
	);
}
