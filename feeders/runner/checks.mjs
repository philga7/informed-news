// The Claude runner's due story checks (NEWS-417, docs/STORY_DESK.md).
import { EXIT } from '../lib/run.mjs';
import { IngestError, postItems } from '../lib/ingest.mjs';
import { etIso } from '../lib/time.mjs';
import { askClaude, costUsd, pricesFrom } from './claude.mjs';
import { buildPrompt } from './prompt.mjs';
import { buildContext, checkPointers, planParts, storeArtifacts } from './parts.mjs';
import { parseReply, buildPosts, allocateEntryIds, requireCited } from './reply.mjs';
import { checkPanel, lineShown } from './line.mjs';
import { siteClient } from './site.mjs';
import { runJob, exitFor, defaults } from './job.mjs';

const RECENT_KEEP = 10;
/** Room for a full reply: five entries, links, artifacts and changed panels. */
const MAX_TOKENS = 12_000;
/** No new story is started this long after the run began, so a slow run ends well inside the lock. */
const RUN_BUDGET_MS = 20 * 60_000;
/** One story's Claude call, searches and continuations included, ends within this. */
const CLAUDE_BUDGET_MS = 12 * 60_000;

function sameInstant(a, b) {
	return a != null && b != null && Date.parse(a) === Date.parse(b);
}

/** What a check added besides entries and its own record, for the log: ", 1 link, 2 panels". */
function partsText(storyPost, artifacts) {
	const counts = [
		[storyPost.links?.length, 'link'],
		[artifacts.length, 'new artifact'],
		[storyPost.panels?.filter((p) => p.kind !== 'check').length, 'panel']
	];
	const record = storyPost.panels?.find((p) => p.kind === 'check');
	return counts.map(([n, what]) => (n ? `, ${n} ${what}${n === 1 ? '' : 's'}` : '')).join('') + (record?.payload.line ? '' : ', no state line');
}

/** `fn` over `items`, a few at a time, in order. */
async function mapFew(items, fn, size = 5) {
	const out = [];
	for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
	return out;
}

/**
 * The stories a check may link to and take tags from: every one that is shared and not removed, read once
 * a run. A private story is left out, because its title or tags could end up in a shared one. Null when
 * the site could not give them; the check then goes on without them.
 */
function storyDirectory(site, job) {
	let read;
	return () =>
		(read ??= (async () => {
			try {
				const listed = (await site.stories()).filter((s) => !s.removed);
				const full = await mapFew(listed, async (s) => {
					await job.touch(); // a long list on a slow site must not let the lock go stale
					return site.story(s.id);
				});
				return full
					.filter((s) => s && s.ownerUserId === null && !s.removedAt)
					.map(({ id, role, hubId, title, status, tags }) => ({ id, role, hubId, title, status, tags: tags ?? [] }));
			} catch (err) {
				job.log(`the story list could not be read (${err?.message ?? 'error'}); no new links this run`);
				return null;
			}
		})());
}

/** The recent entries with their tags and artifact ids, and the records on them and on the story itself. */
async function withRecords(story, recent, site) {
	const entries = await mapFew(recent, async (e) => {
		const { tags, artifactIds } = (await site.entry(e.id)) ?? {};
		return { ...e, tags, artifactIds };
	});
	const ids = new Set([...entries.flatMap((e) => e.artifactIds ?? []), ...(story.artifactIds ?? [])]);
	const artifacts = await mapFew([...ids].slice(0, 60), (id) => site.artifact(id));
	return { entries, artifacts: artifacts.filter(Boolean) };
}

const PART_FIELDS = ['links', 'artifactIds', 'panels'];

/**
 * Post the story. Its links, artifacts and panels were checked, but one can still be refused (a story
 * removed a moment ago): then the check is posted without them, so it is never left half done.
 * Returns the post that landed.
 */
async function postStory(storyPost, post, onDropped) {
	const bare = Object.fromEntries(Object.entries(storyPost).filter(([k]) => !PART_FIELDS.includes(k)));
	const hasParts = Object.keys(bare).length < Object.keys(storyPost).length;
	let why;
	try {
		const [result] = await post([storyPost]);
		if (result.status !== 409 || !hasParts) return storyPost;
		why = result.error ?? 'refused (409)';
	} catch (err) {
		if (!hasParts || !(err instanceof IngestError) || err.kind !== 'invalid') throw err;
		why = err.message;
	}
	// Refused again: the trouble is the story itself (such as one taken by another agent), not its parts.
	const [again] = await post([bare]);
	if (again.status === 409) throw new Error(`the site refused the story (409): ${again.error ?? why}`);
	onDropped(`the links, artifacts and panels on the story: ${why}`);
	return bare;
}

/** What the read-back lacks of the links, artifacts and panels posted, as a text, or null. */
function missingParts(back, storyPost) {
	const has = {
		links: (l) => (back.links ?? []).some((x) => x.toStoryId === l.toStoryId),
		artifactIds: (id) => (back.artifactIds ?? []).includes(id),
		// The record of the check has one id for good, so it is known by its time.
		panels: (p) => (back.panels ?? []).some((x) => x.id === p.id && (p.kind !== 'check' || sameInstant(x.payload?.checkedAt, p.payload.checkedAt)))
	};
	return PART_FIELDS.find((k) => !(storyPost[k] ?? []).every(has[k])) ?? null;
}

/** One due check. Returns the posts made (or that a dry run would make). Throws on any failure. */
async function checkStory(due, job, site, directory) {
	const { env, d, state, dryRun, spend } = job;
	const now = d.now();
	let story = await site.story(due.id);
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

	const shown = await withRecords(story, recent.slice(0, RECENT_KEEP), site);
	const context = buildContext({ story, directory: await directory(), artifacts: shown.artifacts });
	context.line = await lineShown(story, site, now);
	const prompt = buildPrompt({ story, recent: shown.entries, now, context });
	const prices = pricesFrom(env);
	let cost = 0;
	let text;
	let usage;
	let sites;
	try {
		({ text, usage, sites } = await askClaude({
			...prompt,
			env,
			fetch: d.fetch,
			sleep: d.sleep,
			deadline: Date.now() + CLAUDE_BUDGET_MS,
			maxTokens: MAX_TOKENS,
			onUsage: async (step) => {
				const usd = costUsd(step, prices);
				cost += usd;
				await spend.add(usd, d.now());
				await job.touch();
			}
		}));
	} finally {
		// A call that fails partway has spent too.
		if (cost) job.log(`${due.id}: Claude cost $${cost.toFixed(4)}`);
	}

	const parsed = parseReply(text, now);
	if (!parsed.ok) {
		const err = new Error(`Claude's reply was refused: ${parsed.error}`);
		err.exit = EXIT.INVALID;
		throw err;
	}
	// Read the story again: the Claude call can take minutes, and a panel is posted whole, so building on
	// the first read could undo what another agent posted meanwhile.
	story = await site.story(due.id);
	if (!story) throw new Error(`${due.id} could not be read back`);
	// New ids in the story's pattern, skipping any the site already holds.
	// Our own posts count for the next id too, so a backfill by another writer can't hide our numbers.
	const known = [...recent, ...mine.filter((m) => !recent.some((e) => e.id === m.id))];
	const ids = await allocateEntryIds(story, known, parsed.reply.entries.length, now, (id) => site.entryExists(id));
	const post = (items) => postItems(items, { baseUrl: env.INGEST_BASE_URL, token: job.token, fetch: d.fetch, sleep: d.sleep });
	const plan = planParts({ story, reply: parsed.reply, context, ids, now });
	const logDropped = () => {
		for (const line of plan.dropped.splice(0)) job.log(`${due.id}: dropped ${line}`);
	};
	let storyPost;
	let entries;
	let artifacts;
	try {
		requireCited(parsed.reply, plan.entryArtifacts); // before anything is posted
		await checkPointers(plan, { story, site, newIds: ids });
		const record = await checkPanel({ story, reply: parsed.reply, ids, now, searches: usage.server_tool_use.web_search_requests, sites, site, dropped: plan.dropped });
		if (record) plan.panels.push(record);
		// Artifacts first: an entry or story can only name a stored one. One left unattached by a later
		// failure shows nowhere, and the next check finds it again by its link.
		const { posts, ...stored } = await storeArtifacts(plan, { site, post, dryRun });
		artifacts = posts;
		({ story: storyPost, entries } = buildPosts({ story, recent, reply: parsed.reply, now, ids, parts: { ...plan, ...stored } }));
	} finally {
		logDropped();
	}
	if (dryRun) return { storyPost, artifacts, entries };

	// Then entries: the story's new check is posted only once every entry has landed, so a failed
	// entry leaves the story due and its developments are looked for again.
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
	storyPost = await postStory(storyPost, post, (line) => job.log(`${due.id}: dropped ${line}`));

	// Read back: the check landed, and so did each entry.
	const back = await site.story(storyPost.id);
	// The admin can set a story to no checks (NEWS-522): the site then leaves the next one empty.
	const unscheduled = back && !back.cadence && !back.nextCheckAt;
	if (!back || !sameInstant(back.lastCheckedAt, storyPost.lastCheckedAt) || !(unscheduled || sameInstant(back.nextCheckAt, storyPost.nextCheckAt))) {
		throw new Error('the read-back does not show the new check');
	}
	const missing = missingParts(back, storyPost);
	if (missing) throw new Error(`the read-back does not show the new ${missing}`);
	for (const e of entries) if (!(await site.entryExists(e.id))) throw new Error(`the read-back does not show entry ${e.id}`);

	return { storyPost, artifacts, entries };
}

/**
 * The story ids named with `--story <id>` or `--story=<id>`, in order and once each (NEWS-510).
 * Returns { ids } or { error }. Only a dry run may name stories: it can check a story another agent
 * owns, and a real check would post to it.
 */
export function namedStories(argv) {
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
			const directory = storyDirectory(site, job);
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
					const { storyPost, artifacts, entries } = await checkStory(item, job, site, directory);
					done += 1;
					if (dryRun) {
						log(`dry run for ${item.id}, nothing posted`);
						d.stdout(JSON.stringify([storyPost, ...artifacts, ...entries], null, 2));
					} else {
						log(`${item.id}: checked, ${entries.length ? `${entries.length} new ${entries.length === 1 ? 'entry' : 'entries'}` : 'nothing new'}${partsText(storyPost, artifacts)}; next check ${storyPost.nextCheckAt}`);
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
