// Claude's reply to a due check, checked against INGEST and turned into a story post plus entries.
import { nextCheckAt } from './cadence.mjs';
import { EXIT } from '../lib/run.mjs';
import { etDate, etIso, etParts } from '../lib/time.mjs';
import { isDate, isId, isText, isZonedTime } from '../lib/checks.mjs';
import { LABELS } from './labels.mjs';
import { linkKey } from './parts.mjs';

export const STATUSES = ['developing', 'active', 'stalled', 'waiting'];
export const MAX_ENTRIES = 5;
const ENTRY_KEYS = ['headline', 'label', 'precision', 'occurredAt', 'changes', 'sources', 'body', 'tags', 'artifacts'];
const REPLY_KEYS = ['entries', 'line', 'nowSummary', 'status', 'links', 'artifacts', 'panels'];
const STORY_FIELDS = ['nowSummary', 'nowUpdatedAt', 'cadence', 'unchangedNote', 'earlierSummary', 'sourcesNote', 'threadUrl', 'ownerUserId'];
const FUTURE_SLACK_MS = 2 * 60_000;

/** The last fenced ```json block, or else the outermost {...}, parsed. */
function extractJson(text) {
	const fences = [...String(text).matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)];
	const candidates = fences.length ? [fences.at(-1)[1]] : [];
	const s = String(text);
	const a = s.indexOf('{');
	const b = s.lastIndexOf('}');
	if (a !== -1 && b > a) candidates.push(s.slice(a, b + 1));
	for (const c of candidates) {
		try {
			return JSON.parse(c);
		} catch {
			/* try the next */
		}
	}
	return undefined;
}

function checkEntry(e, i, now) {
	const at = `entries[${i}]`;
	if (!e || typeof e !== 'object' || Array.isArray(e)) return `${at} must be an object`;
	const extra = Object.keys(e).find((k) => !ENTRY_KEYS.includes(k));
	if (extra) return `${at} has an unknown field ${extra}`;
	if (!isText(e.headline, 200)) return `${at}.headline must be 1 to 200 characters`;
	if (!LABELS.includes(e.label)) return `${at}.label must be one of the evidence labels`;
	if (e.precision === 'time') {
		if (!isZonedTime(e.occurredAt)) return `${at}.occurredAt must be a time with its zone`;
		if (Date.parse(e.occurredAt) > now.getTime() + FUTURE_SLACK_MS) return `${at}.occurredAt is after now`;
	} else if (e.precision === 'day') {
		if (!isDate(e.occurredAt)) return `${at}.occurredAt must be YYYY-MM-DD for a day`;
		if (e.occurredAt > etDate(now)) return `${at}.occurredAt is after now`;
	} else return `${at}.precision must be time or day`;
	if (e.changes !== undefined) {
		if (!Array.isArray(e.changes) || e.changes.length > 10 || !e.changes.every((c) => isText(c, 280))) return `${at}.changes must be up to 10 bullets of 1 to 280 characters`;
	}
	if (e.sources !== undefined && (!Array.isArray(e.sources) || e.sources.length > 5)) return `${at} takes at most 5 sources`;
	if (!e.sources?.length && !(Array.isArray(e.artifacts) && e.artifacts.length)) return `${at} needs a source or an artifact`;
	for (const s of e.sources ?? []) {
		if (!s || typeof s !== 'object' || Object.keys(s).some((k) => k !== 'url' && k !== 'label')) return `${at} has a source with unknown fields`;
		if (typeof s.url !== 'string' || !/^https?:\/\/\S+$/.test(s.url) || s.url.length > 500) return `${at} has a source without an http(s) link`;
		if (!isText(s.label, 80)) return `${at} has a source without a label`;
	}
	if (e.body !== undefined && !isText(e.body, 2000)) return `${at}.body must be 1 to 2,000 characters`;
	return null;
}

/**
 * Parse and check Claude's reply. Its tags, links, artifacts, panels and line are only let through here: parts.mjs
 * and line.mjs check them, because a bad one is dropped instead of refusing the reply. Returns { ok: true, reply } or { ok: false, error }.
 */
export function parseReply(text, now) {
	const reply = extractJson(text);
	if (reply === undefined) return { ok: false, error: 'the reply has no JSON object' };
	if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return { ok: false, error: 'the reply is not a JSON object' };
	const extra = Object.keys(reply).find((k) => !REPLY_KEYS.includes(k));
	if (extra) return { ok: false, error: `the reply has an unknown field ${extra}` };
	if (!Array.isArray(reply.entries)) return { ok: false, error: 'entries must be a list' };
	if (reply.entries.length > MAX_ENTRIES) return { ok: false, error: `at most ${MAX_ENTRIES} entries per check` };
	for (const [i, e] of reply.entries.entries()) {
		const problem = checkEntry(e, i, now);
		if (problem) return { ok: false, error: problem };
	}
	if (reply.nowSummary !== undefined) {
		if (!reply.entries.length) return { ok: false, error: 'nowSummary is only sent with new entries' };
		if (!isText(reply.nowSummary, 1000)) return { ok: false, error: 'nowSummary must be 1 to 1,000 characters' };
	}
	if (reply.status !== undefined && !STATUSES.includes(reply.status)) return { ok: false, error: `status must be one of ${STATUSES.join(', ')}` };
	return { ok: true, reply };
}

/**
 * Ids for `n` new entries, in the story's existing pattern: after the latest numbered entry id
 * (`…:<n>`), the next numbers; otherwise the story id with `:story:` as `:entry:` (or `<story id>:entry`)
 * plus the ET minute and a count.
 */
export function nextEntryIds(story, recent, n, now, skip = 0) {
	const gen = entryIdCandidates(story, recent, now);
	for (let i = 0; i < skip; i += 1) gen.next();
	return Array.from({ length: n }, () => gen.next().value);
}

/** Candidate ids, in order, without end. A caller skips any that the site already holds. */
export function* entryIdCandidates(story, recent, now) {
	const numbered = (recent ?? []).map((e) => /^(.*:)(\d{1,9})$/.exec(e?.id ?? '')).filter(Boolean);
	if (numbered.length) {
		const prefix = numbered[0][1];
		const same = numbered.filter((m) => m[1] === prefix);
		const width = Math.max(...same.map((m) => m[2].length));
		let n = Math.max(...same.map((m) => Number(m[2])));
		for (let k = 0; k < 1000; k += 1) {
			n += 1;
			const id = `${prefix}${String(n).padStart(width, '0')}`;
			if (isId(id)) yield id;
		}
	}
	const base = story.id.includes(':story:') ? story.id.replace(':story:', ':entry:') : `${story.id}:entry`;
	const p = etParts(now);
	const stamp = `${p.year}${String(p.month).padStart(2, '0')}${String(p.day).padStart(2, '0')}${String(p.hour).padStart(2, '0')}${String(p.minute).padStart(2, '0')}`;
	for (let k = 1; ; k += 1) {
		const id = `${base}:${stamp}-${k}`;
		if (!isId(id)) throw new Error(`no valid entry id for ${story.id} (the story id is too long)`);
		yield id;
	}
}

/** `n` ids the site doesn't hold yet: `exists(id)` is asked for each candidate. */
export async function allocateEntryIds(story, recent, n, now, exists) {
	const ids = [];
	const gen = entryIdCandidates(story, recent, now);
	let tries = 0;
	while (ids.length < n) {
		const { value } = gen.next();
		if (++tries > n + 50) throw new Error(`could not find free entry ids for ${story.id}`);
		if (!(await exists(value))) ids.push(value);
	}
	return ids;
}

/** Every entry must cite something. Refuses the whole reply when one is left with neither a source nor an artifact. */
export function requireCited(reply, entryArtifacts) {
	const bare = reply.entries.findIndex((e, i) => !e.sources?.length && !entryArtifacts?.[i]?.length);
	if (bare === -1) return;
	const err = new Error(`Claude's reply was refused: entries[${bare}] is left with no source or artifact`);
	err.exit = EXIT.INVALID;
	throw err;
}

/**
 * The story re-post (its own fields from the read-back, plus the check) and the new entries. `parts` holds
 * the tags, links, artifacts and panels to add, from parts.mjs.
 */
export function buildPosts({ story, recent, reply, now, ids, parts = {} }) {
	requireCited(reply, parts.entryArtifacts);
	const nowIso = etIso(now);
	const post = { kind: 'story', id: story.id, role: story.role };
	if (story.role === 'branch' && story.hubId) post.hubId = story.hubId;
	post.title = story.title;
	post.status = reply.status ?? story.status;
	// A re-post replaces the story's own fields, so every one it has is sent again.
	for (const key of STORY_FIELDS) if (story[key] !== null && story[key] !== undefined) post[key] = story[key];
	if (reply.entries.length && reply.nowSummary) {
		post.nowSummary = reply.nowSummary;
		post.nowUpdatedAt = nowIso;
	}
	post.lastCheckedAt = nowIso;
	post.nextCheckAt = nextCheckAt(story.cadence, now, story.nextCheckAt);

	if (parts.links?.length) post.links = parts.links;
	if (parts.storyArtifacts?.length) post.artifactIds = parts.storyArtifacts.map((a) => a.id);
	if (parts.panels?.length) post.panels = parts.panels;

	ids ??= nextEntryIds(story, recent, reply.entries.length, now);
	const entries = reply.entries.map((e, i) => {
		const entry = { kind: 'entry', id: ids[i], storyId: story.id, precision: e.precision, occurredAt: e.occurredAt, headline: e.headline.trim(), label: e.label };
		if (e.changes?.length) entry.changes = e.changes.map((c) => c.trim());
		const artifacts = parts.entryArtifacts?.[i] ?? [];
		// A record listed as an artifact is not a source too: the site refuses the repeat.
		const records = new Set(artifacts.map((a) => a.key));
		const sources = (e.sources ?? []).filter((s) => !records.has(linkKey(s.url)));
		if (sources.length) entry.sources = sources.map((s) => ({ url: s.url, label: s.label.trim() }));
		if (artifacts.length) entry.artifactIds = artifacts.map((a) => a.id);
		if (parts.tags?.[i]?.length) entry.tags = parts.tags[i];
		if (e.body) entry.body = e.body.trim();
		return entry;
	});
	return { story: post, entries };
}
