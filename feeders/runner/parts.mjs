// The tags, links, artifacts and panels of a reply (NEWS-516), checked against what the site holds.
// Phil's rule (docs/decisions/2026-12-26-runner-check-parts.md): a bad part is dropped and logged, and
// the rest of the check is posted.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { IngestError } from '../lib/ingest.mjs';
import { etDate } from '../lib/time.mjs';
import { isId, isRealDate, isText } from '../lib/checks.mjs';
import { isOfficialPanel } from '../lib/panels.mjs';
import { PANEL_KINDS, checkPanel, cleanPayload, mergePanel, rowKey } from './panels.mjs';

export const ARTIFACT_TYPES = ['filing', 'ruling', 'executive_order', 'statute', 'report', 'dataset', 'transcript', 'document'];
export const MAX_NEW_LINKS = 2;
export const MAX_ENTRY_TAGS = 5;
export const MAX_ARTIFACTS = 5; // on one entry, and on the story itself
const NOTE_MAX = 200;
const ARTIFACT_FIELDS = ['type', 'title', 'issuer', 'url', 'date', 'reference'];
/** The field of a row that points at a branch or an entry. */
const POINTERS = { fronts: 'branchId', claims: 'entryId' };
/** A claims row or the state line points at an entry of the same reply this way: `new:1` is the first. */
export const NEW_ENTRY = /^new:([1-9]\d?)$/;

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const quote = (x) => JSON.stringify(typeof x === 'string' ? x.slice(0, 80) : (x ?? null))?.slice(0, 82);

const TRACKING_PARAM = /^(utm_[^=]*|gclid|fbclid|mc_cid|mc_eid)(=|$)/i;

/** The form the site compares two links by (`artifactUrlKey` in artifactStore.ts), or null for no web link. */
export function linkKey(url) {
	if (typeof url !== 'string' || !/^https?:\/\//.test(url) || !URL.canParse(url)) return null;
	const u = new URL(url);
	const query = u.search
		.slice(1)
		.split('&')
		.filter((p) => p !== '' && !TRACKING_PARAM.test(p))
		.join('&');
	const route = /^#[/!]/.test(u.hash) ? u.hash : '';
	return `${u.host}${u.pathname.replace(/\/+$/, '')}${query === '' ? '' : `?${query}`}${route}`;
}

/** The runner's id for a record: made from its link alone, so it names no story and a retry finds it again. */
export function artifactId(url) {
	return `runner:artifact:${createHash('sha256').update(linkKey(url)).digest('hex').slice(0, 20)}`;
}

function checkArtifact(a) {
	const extra = Object.keys(a).find((k) => !ARTIFACT_FIELDS.includes(k));
	if (extra) return `unknown field ${extra}`;
	if (!ARTIFACT_TYPES.includes(a.type)) return `type must be one of ${ARTIFACT_TYPES.join(', ')}`;
	if (!isText(a.title, 300)) return 'title must be 1 to 300 characters';
	if (!isText(a.issuer, 120)) return 'issuer must be 1 to 120 characters';
	if (!isText(a.url, 1000) || /\s/.test(a.url) || linkKey(a.url) === null) return 'url must be an http(s) link of at most 1,000 characters';
	if (a.date != null && !isRealDate(a.date)) return 'date must be YYYY-MM-DD';
	if (a.reference != null && !isText(a.reference, 120)) return 'reference must be 1 to 120 characters';
	return null;
}

/** A list from the reply, or [] with a note when it is something else. */
function listOf(value, what, dropped) {
	if (value === undefined || value === null) return [];
	if (Array.isArray(value)) return value;
	dropped.push(`${what}: not a list`);
	return [];
}

/**
 * What the checker may use, read from the site: the other shared stories (for links and tags), and the
 * records this story already has. `directory` is null when the story list could not be read.
 */
export function buildContext({ story, directory, artifacts }) {
	const others = (directory ?? []).filter((s) => s.id !== story.id);
	const linked = new Set((story.links ?? []).map((l) => l.toStoryId));
	const branches = others.filter((s) => s.role === 'branch' && s.hubId === story.id);
	// The site already shows a hub with its branches, so those are never links.
	const linkable = others.filter((s) => s.id !== story.hubId && s.hubId !== story.id && !linked.has(s.id));
	const tags = new Map((story.tags ?? []).map((t) => [t.slug, t.name]));
	const uses = new Map();
	for (const s of others) for (const t of s.tags) uses.set(t.slug, { name: uses.get(t.slug)?.name ?? t.name, n: (uses.get(t.slug)?.n ?? 0) + 1 });
	const otherTags = [...uses].filter(([slug]) => !tags.has(slug)).sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1));
	const shared = new Set(others.map((s) => s.id));
	return {
		branches,
		// Only links to stories in the list: the site reads back links to private stories too.
		links: (story.links ?? []).filter((l) => shared.has(l.toStoryId)),
		linkable,
		ownTags: [...tags].map(([slug, name]) => ({ slug, name })),
		otherTags: otherTags.slice(0, 150).map(([slug, { name }]) => ({ slug, name })),
		artifacts: (artifacts ?? []).filter((a) => !a.removedAt),
		removedArtifacts: (artifacts ?? []).filter((a) => a.removedAt)
	};
}

function planTags(reply, context, dropped) {
	const allowed = new Map([...context.otherTags, ...context.ownTags].map((t) => [t.slug, t.name]));
	return reply.entries.map((e, i) => {
		const what = `a tag on entries[${i}]`;
		const out = new Map();
		for (const slug of listOf(e.tags, `the tags on entries[${i}]`, dropped)) {
			if (typeof slug !== 'string' || !allowed.has(slug)) dropped.push(`${what}: ${quote(slug)} is not a tag in use`);
			else if (out.size === MAX_ENTRY_TAGS && !out.has(slug)) dropped.push(`${what}: ${slug} is over the limit of ${MAX_ENTRY_TAGS}`);
			else out.set(slug, allowed.get(slug));
		}
		return [...out].map(([slug, name]) => ({ slug, name }));
	});
}

function planLinks(reply, story, context, dropped) {
	const stored = new Set((story.links ?? []).map((l) => l.toStoryId));
	const out = [];
	for (const l of listOf(reply.links, 'links', dropped)) {
		const refuse = (why) => dropped.push(`link to ${quote(l?.toStoryId)}: ${why}`);
		if (!isObject(l) || Object.keys(l).some((k) => k !== 'toStoryId' && k !== 'note')) refuse('it has only toStoryId and note');
		else if (!reply.entries.length) refuse('a new link needs a new entry in the same check');
		else if (!context.linkable.some((s) => s.id === l.toStoryId)) refuse('not a story it may link to');
		else if (stored.has(l.toStoryId)) refuse('already linked');
		else if (!isText(l.note, NOTE_MAX)) refuse(`the note must be 1 to ${NOTE_MAX} characters`);
		else if (out.some((x) => x.toStoryId === l.toStoryId)) refuse('named twice');
		else if (out.length === MAX_NEW_LINKS) refuse(`over the limit of ${MAX_NEW_LINKS} a check`);
		else out.push({ toStoryId: l.toStoryId, note: l.note.trim() });
	}
	return out;
}

/** The sent artifacts of one place, as { id } of a stored one or { item } to post. */
function planArtifacts(list, where, context, dropped) {
	const out = new Map();
	for (const a of listOf(list, `the artifacts on ${where}`, dropped)) {
		const refuse = (why) => dropped.push(`artifact ${quote(a?.title ?? a?.id)} on ${where}: ${why}`);
		if (!isObject(a)) {
			refuse('not an object');
			continue;
		}
		let stored;
		if (a.id !== undefined) {
			if (Object.keys(a).length > 1) refuse('a stored artifact is named by its id alone');
			else if (!(stored = context.artifacts.find((s) => s.id === a.id))) refuse('not an artifact of this story');
			if (!stored) continue;
		} else {
			const problem = checkArtifact(a);
			if (problem) {
				refuse(problem);
				continue;
			}
			const key = linkKey(a.url);
			stored = context.artifacts.find((s) => linkKey(s.url) === key);
			if (!stored && context.removedArtifacts.some((s) => linkKey(s.url) === key)) {
				refuse('this record was removed');
				continue;
			}
		}
		const url = stored?.url ?? a.url;
		const key = linkKey(url);
		if (out.has(key)) continue;
		if (out.size === MAX_ARTIFACTS) {
			refuse(`over the limit of ${MAX_ARTIFACTS}`);
			continue;
		}
		if (stored) {
			out.set(key, { key, id: stored.id });
			continue;
		}
		const item = { kind: 'artifact', id: artifactId(url), type: a.type, title: a.title.trim(), issuer: a.issuer.trim(), url };
		if (a.date != null) item.date = a.date;
		if (a.reference != null) item.reference = a.reference.trim();
		out.set(key, { key, item });
	}
	return [...out.values()];
}

/** The row with its pointer set to `id`, or without one when there is no `id`. */
function withPointer(row, field, id) {
	const { [field]: _old, ...rest } = row;
	return id === undefined ? rest : { ...rest, [field]: id };
}

/** Where the stored row of the same name points, if anywhere. */
function storedPointer(kind, payload, row) {
	const key = rowKey(kind, row);
	return payload?.rows?.find((r) => rowKey(kind, r) === key)?.[POINTERS[kind]] ?? undefined;
}

function planPanels(reply, { story, ids, now }, dropped) {
	// Official figures belong to their feeder (NEWS-34): a check neither changes them nor counts them as its own.
	const panels = (story.panels ?? []).filter((p) => !isOfficialPanel(p));
	let hasLead = panels.some((p) => p.lead === true);
	const out = [];
	for (const change of listOf(reply.panels, 'panels', dropped)) {
		const kind = change?.kind;
		const refuse = (why) => dropped.push(`panel ${quote(kind)}: ${why}`);
		if (!isObject(change) || typeof kind !== 'string' || !Object.hasOwn(PANEL_KINDS, kind)) {
			refuse(`kind must be one of ${Object.keys(PANEL_KINDS).join(', ')}`);
			continue;
		}
		if (isOfficialPanel(change)) {
			refuse('the Official figures panel belongs to its feeder');
			continue;
		}
		const ofKind = panels.filter((p) => p.kind === kind);
		const stored = change.id != null ? ofKind.find((p) => p.id === change.id) : ofKind[0];
		if (change.id != null && !stored) {
			refuse(`${quote(change.id)} is not a stored ${kind} panel`);
			continue;
		}
		if (change.id == null && ofKind.length > 1) {
			refuse('the story has more than one, so it needs the id');
			continue;
		}
		if (!stored && !reply.entries.length) {
			refuse('a new panel needs a new entry in the same check');
			continue;
		}
		const id = stored?.id ?? `${story.id}:p-${kind}`;
		if (!isId(id)) {
			refuse('no valid id for it (the story id is too long)');
			continue;
		}
		if (out.some((p) => p.id === id)) {
			refuse('sent twice');
			continue;
		}
		const before = stored && cleanPayload(kind, stored.payload);
		const merged = mergePanel(kind, before, change);
		const problem = merged.error ?? checkPanel(kind, merged.payload, etDate(now), merged.sent);
		if (problem) {
			refuse(problem);
			continue;
		}
		const { payload } = merged;
		if (kind === 'claims') {
			payload.rows = payload.rows.map((row) => {
				const n = NEW_ENTRY.exec(row.entryId ?? '');
				if (!n) return row;
				const target = ids[Number(n[1]) - 1];
				if (target) return { ...row, entryId: target };
				dropped.push(`panel "claims": the pointer ${row.entryId} names no entry of this reply`);
				return withPointer(row, 'entryId', storedPointer(kind, before, row));
			});
		}
		if (stored && isDeepStrictEqual(payload, before)) continue; // nothing to change
		const spec = PANEL_KINDS[kind];
		const post = { id, kind, title: stored?.title ?? spec.title, payload, sort: stored?.sort ?? spec.sort };
		// A panel sent without `lead` loses it, so a stored lead is always sent again.
		if (stored ? stored.lead === true : spec.lead && !hasLead) {
			post.lead = true;
			hasLead = true;
		}
		out.push(post);
	}
	return out;
}

/** Everything a reply's parts ask for that can be used, and a line in `dropped` for each part that can't. */
export function planParts({ story, reply, context, ids, now }) {
	const dropped = [];
	const tags = planTags(reply, context, dropped);
	const links = planLinks(reply, story, context, dropped);
	const entryArtifacts = reply.entries.map((e, i) => planArtifacts(e.artifacts, `entries[${i}]`, context, dropped));
	let storyArtifacts = planArtifacts(reply.artifacts, 'the story', context, dropped);
	if (storyArtifacts.length && !reply.entries.length) {
		dropped.push('the artifacts on the story: a new artifact needs a new entry in the same check');
		storyArtifacts = [];
	}
	// The story page already lists what is on its entries or on the story.
	const listed = new Set([...entryArtifacts.flat().map((a) => a.key), ...context.artifacts.map((a) => linkKey(a.url))]);
	storyArtifacts = storyArtifacts.filter((a) => !listed.has(a.key));
	const panels = planPanels(reply, { story, ids, now }, dropped);
	return { tags, links, entryArtifacts, storyArtifacts, panels, dropped };
}

/**
 * Give every planned artifact its stored id, posting the new ones (a dry run only looks). One whose link
 * the site holds under another id takes that id, and one the site refuses is dropped.
 * Returns { entryArtifacts, storyArtifacts, posts }, each list holding { key, id }.
 */
export async function storeArtifacts(plan, { site, post, dryRun }) {
	const done = new Map();
	const posts = [];
	async function store({ key, id, item }) {
		if (id) return { key, id };
		if (done.has(key)) return done.get(key);
		const drop = (why) => {
			plan.dropped.push(`artifact ${quote(item.title)}: ${why}`);
			return null;
		};
		let result;
		const mine = await site.artifact(item.id);
		if (mine) result = mine.removedAt ? drop('this record was removed') : { key, id: item.id };
		else if (dryRun) {
			posts.push(item);
			result = { key, id: item.id };
		} else {
			try {
				const [r] = await post([item]);
				if (r.status !== 409) {
					posts.push(item);
					result = { key, id: item.id };
				} else result = r.artifactId ? { key, id: r.artifactId } : drop(r.error ?? 'refused (409)');
			} catch (err) {
				if (!(err instanceof IngestError) || err.kind !== 'invalid') throw err;
				result = drop(err.message);
			}
		}
		done.set(key, result);
		return result;
	}
	const all = async (list) => {
		const out = [];
		for (const a of list) {
			const stored = await store(a);
			if (stored) out.push(stored);
		}
		return out;
	};
	const entryArtifacts = [];
	for (const list of plan.entryArtifacts) entryArtifacts.push(await all(list));
	return { entryArtifacts, storyArtifacts: await all(plan.storyArtifacts), posts };
}

/**
 * Take out a row's `branchId` or `entryId` that points at nothing: the site refuses the whole post for
 * one, and a stored row can point at an entry or branch removed since. The row itself stays, with the
 * pointer it had before when that one still holds. A stored pointer this agent can't read (404) is kept:
 * the target can be another agent's private story.
 */
export async function checkPointers(plan, { story, site, newIds }) {
	const live = new Map(newIds.map((id) => [id, true]));
	const ok = async (field, id, stored) => {
		if (!live.has(id)) {
			const found = !isId(id) ? null : field === 'branchId' ? await site.story(id) : await site.entry(id);
			const ours = field === 'branchId' ? found?.role === 'branch' && found.hubId === story.id : found?.storyId === story.id;
			live.set(id, found ? ours && !found.removedAt : null);
		}
		return live.get(id) ?? stored;
	};
	for (const panel of plan.panels) {
		const field = POINTERS[panel.kind];
		if (!field) continue;
		const before = (story.panels ?? []).find((p) => p.id === panel.id)?.payload;
		const rows = [];
		for (const row of panel.payload.rows) {
			const prior = storedPointer(panel.kind, before, row);
			if (row[field] === undefined || (await ok(field, row[field], row[field] === prior))) {
				rows.push(row);
				continue;
			}
			plan.dropped.push(`panel "${panel.kind}": the pointer ${field} ${quote(row[field])} is not a live ${field === 'branchId' ? 'branch' : 'entry'} of this story`);
			const back = prior !== undefined && prior !== row[field] && (await ok(field, prior, true));
			rows.push(withPointer(row, field, back ? prior : undefined));
		}
		panel.payload = { ...panel.payload, rows };
	}
}
