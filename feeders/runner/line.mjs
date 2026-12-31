// The record of a due check that the story page's top bar is drawn from (NEWS-523): what the check looked at,
// and the state line it wrote. Its panel goes out with every check. docs/INGEST.md (Panels) has the shape.
import { isId, isText } from '../lib/checks.mjs';
import { etIso } from '../lib/time.mjs';
import { LINK, day, gone, looseNumber } from './entries.mjs';
import { NEW_ENTRY } from './parts.mjs';

export const LINE_AIM = 200;
export const LINE_MAX = 240;
export const LINE_CITES_MAX = 5;
const COUNT_MAX = 100;
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export const checkPanelId = (storyId) => `${storyId}:p-check`;

/** The line on the page now, as { text, entries }: the last check's own. One written before a later check is not shown. */
function storedLine(story) {
	const record = (story.panels ?? []).find((p) => p.id === checkPanelId(story.id))?.payload;
	if (!record?.line || Date.parse(record.checkedAt) !== Date.parse(story.lastCheckedAt)) return null;
	return { text: record.line.text, entries: record.line.entryIds };
}

/**
 * Check a line as sent: { text, entries }, each entry an id of this story or `new:1` for the first of the
 * reply's `added` ones, whose ids are `ids`. Returns { line } as it is stored, or { problem }.
 */
async function checkLine(sent, { story, site, now, added = [], ids = [] }) {
	const refuse = (problem) => ({ problem });
	if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) return refuse('it is not an object');
	if (Object.keys(sent).some((k) => k !== 'text' && k !== 'entries')) return refuse('it has only text and entries');
	const text = typeof sent.text === 'string' ? sent.text.trim().replace(/\s+/g, ' ') : '';
	if (!isText(text, LINE_MAX)) return refuse(`its text must be 1 to ${LINE_MAX} characters, not ${text.length}`);
	// The site can't store these, and would refuse the whole story post for one.
	if (/\p{Cc}/u.test(text) || !text.isWellFormed()) return refuse('it has a character that is not text');
	if (LINK.test(text)) return refuse('it has a link');
	const refs = Array.isArray(sent.entries) ? [...new Set(sent.entries)] : [];
	if (refs.length < 1 || refs.length > LINE_CITES_MAX) return refuse(`it must rest on 1 to ${LINE_CITES_MAX} entries`);
	const cited = [];
	for (const ref of refs) {
		const n = NEW_ENTRY.exec(ref);
		const entry = n ? { ...added[Number(n[1]) - 1], id: ids[Number(n[1]) - 1] } : isId(ref) ? await site.entry(ref) : null;
		if (!entry?.id || (!n && (entry.storyId !== story.id || Date.parse(entry.occurredAt) > now.getTime() || (await gone(entry, site, now))))) {
			return refuse(`${JSON.stringify(String(ref).slice(0, 80))} is not an entry on this story's timeline`);
		}
		cited.push({ ...entry, date: day(entry) });
	}
	const loose = looseNumber(text, cited);
	if (loose !== undefined) return refuse(`it has the number ${loose}, which is not in the entries it rests on`);
	return { line: { text, entryIds: [...new Set(cited.map((e) => e.id))] } };
}

/** The line readers see now, for the prompt, or null when there is none to keep. */
export async function lineShown(story, site, now) {
	const stored = storedLine(story);
	return stored && !(await checkLine(stored, { story, site, now })).problem ? stored : null;
}

/**
 * The check's panel. The reply's line goes in it, or, on a check that found nothing and sent none, the line
 * already shown. A line that can't be used is left out with a note in `dropped`: the check itself still counts.
 */
export async function checkPanel({ story, reply, ids, now, searches, sites, site, dropped }) {
	const id = checkPanelId(story.id);
	if (!isId(id)) {
		dropped.push('the record of the check: the story id is too long for a panel id');
		return null;
	}
	const sent = reply.line ?? (reply.entries.length ? null : storedLine(story));
	const { line, problem } = sent ? await checkLine(sent, { story, site, now, added: reply.entries, ids }) : {};
	if (problem) dropped.push(`the state line: ${problem}`);
	const payload = {
		checkedAt: etIso(now),
		searches: Math.min(searches, COUNT_MAX),
		sites: sites.filter((s) => HOST_NAME.test(s)).slice(0, COUNT_MAX),
		entriesAdded: reply.entries.length,
		...(line ? { line } : {})
	};
	return { id, kind: 'check', title: 'Last check', payload, sort: 9 };
}
