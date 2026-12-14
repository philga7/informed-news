// The Claude runner's due story checks (NEWS-417, docs/STORY_DESK.md).
import { EXIT } from '../lib/run.mjs';
import { postItems } from '../lib/ingest.mjs';
import { etIso } from '../lib/time.mjs';
import { askClaude, costUsd, pricesFrom } from './claude.mjs';
import { buildPrompt } from './prompt.mjs';
import { parseReply, buildPosts } from './reply.mjs';
import { siteClient } from './site.mjs';
import { addSpend, capReached, spentToday, takeCapNotice } from './spend.mjs';
import { runJob, exitFor } from './job.mjs';

const RECENT_KEEP = 10;

function sameInstant(a, b) {
	return a != null && b != null && Date.parse(a) === Date.parse(b);
}

/** One due check. Returns the posts made (or that a dry run would make). Throws on any failure. */
async function checkStory(due, job, site) {
	const { env, d, state, save, dryRun } = job;
	const now = d.now();
	const story = await site.story(due.id);
	if (!story) throw new Error(`${due.id} could not be read back`);

	state.recent ??= {};
	const mine = state.recent[due.id] ?? [];
	const latest = await site.latestEntry(due.id);
	const recent = [...mine];
	if (latest && !recent.some((e) => e.id === latest.id)) recent.push(latest);
	recent.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));

	const prompt = buildPrompt({ story, recent, now });
	const prices = pricesFrom(env);
	const { text } = await askClaude({
		...prompt,
		env,
		fetch: d.fetch,
		sleep: d.sleep,
		onUsage: async (usage) => {
			addSpend(state, costUsd(usage, prices), now);
			await save();
		}
	});

	const parsed = parseReply(text, now);
	if (!parsed.ok) {
		const err = new Error(`Claude's reply was refused: ${parsed.error}`);
		err.exit = EXIT.INVALID;
		throw err;
	}
	const { story: storyPost, entries } = buildPosts({ story, recent, reply: parsed.reply, now });
	if (dryRun) return { storyPost, entries };

	await postItems([storyPost, ...entries], { baseUrl: env.INGEST_BASE_URL, token: job.token, fetch: d.fetch, sleep: d.sleep });

	// Read back: the check landed, and so did each entry.
	const back = await site.story(storyPost.id);
	if (!back || !sameInstant(back.lastCheckedAt, storyPost.lastCheckedAt) || !sameInstant(back.nextCheckAt, storyPost.nextCheckAt)) {
		throw new Error('the read-back does not show the new check');
	}
	for (const e of entries) if (!(await site.entryExists(e.id))) throw new Error(`the read-back does not show entry ${e.id}`);

	state.recent[due.id] = [
		...entries.map((e) => ({ id: e.id, headline: e.headline, occurredAt: e.occurredAt, label: e.label })),
		...mine
	].slice(0, RECENT_KEEP);
	return { storyPost, entries };
}

/** Check every due story (up to RUNNER_MAX_STORIES a run). Resolves to the exit code. */
export function runChecks(deps = {}) {
	return runJob(
		'runner',
		'RUNNER_TOKEN',
		async (job) => {
			const { env, d, state, log, notify, dryRun } = job;
			const site = siteClient({ baseUrl: env.INGEST_BASE_URL, token: job.token, fetch: d.fetch, sleep: d.sleep });
			const cap = Number(env.RUNNER_DAILY_CAP_USD);
			const max = Math.max(1, Math.min(20, Number(env.RUNNER_MAX_STORIES) || 4));

			const due = await site.due(max);
			if (!due.length) {
				log('nothing is due');
				return EXIT.OK;
			}

			const failures = [];
			let done = 0;
			for (const [i, item] of due.entries()) {
				if (capReached(state, cap, d.now())) {
					const waiting = due.length - i;
					log(`daily spend cap reached; ${waiting} due ${waiting === 1 ? 'story waits' : 'stories wait'}`);
					if (!dryRun && takeCapNotice(state, d.now())) {
						await notify(`informed-news runner: the daily spend cap is reached ($${spentToday(state, d.now()).toFixed(2)} of $${cap.toFixed(2)}); ${waiting} due ${waiting === 1 ? 'story waits' : 'stories wait'} until tomorrow (ET)`);
					}
					break;
				}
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
				await notify(`informed-news runner failed: ${failures.length} of ${failures.length + done} due checks failed at ${etIso(d.now())}: ${detail}`);
				return failures[0].exit;
			}
			return EXIT.OK;
		},
		deps
	);
}
