// A story panel as a due check may change it (NEWS-516): Claude sends the rows that changed, the runner
// merges them into the stored panel, and the result is checked as docs/INGEST.md (Panels) does.
import { isRealDate, isText } from '../lib/checks.mjs';
import { LABELS } from './labels.mjs';

const TEXT_MAX = 500;
const PARTY_NAME_MAX = 80;
const PAYLOAD_MAX_BYTES = 32 * 1024;

/**
 * The panel kinds a check may send. `list` is the payload's list, `key` the field that names a row (null
 * for `watch`, whose items are plain text), `title` and `sort` are for a new panel, and `lead` marks the
 * kinds that lead a story's page. `feederOnly` are the row fields only a feeder sets (NEWS-532, NEWS-541).
 */
export const PANEL_KINDS = {
	seats: { list: 'segments', key: 'name', fields: ['name', 'value', 'parties'], extras: ['threshold', 'total', 'note'], max: 20, title: 'Seats', sort: 0, lead: true },
	fronts: { list: 'rows', key: 'front', fields: ['front', 'summary', 'branchId', 'label'], max: 30, title: 'Where things stand', sort: 1, lead: true },
	watch: { list: 'items', key: null, max: 20, title: 'What to watch', sort: 2 },
	claims: { list: 'rows', key: 'claim', fields: ['claim', 'who', 'date', 'label', 'entryId'], max: 30, title: 'Claims to watch', sort: 3 },
	figures: { list: 'rows', key: 'row', fields: ['row', 'value', 'source', 'asOf', 'url', 'staleAfterDays', 'note'], feederOnly: ['url', 'staleAfterDays', 'note'], max: 30, title: 'Casualties and costs', sort: 4 },
	actors: { list: 'rows', key: 'group', fields: ['group', 'names'], max: 30, title: 'Key actors', sort: 5 }
};

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const sameKey = (x) => String(x).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const keyOf = (spec, row) => sameKey(spec.key === null ? row : row?.[spec.key]);
/** The name a row of a `kind` panel is matched by. */
export const rowKey = (kind, row) => keyOf(PANEL_KINDS[kind], row);
/** A row or panel without its null fields: null means "none" in a reply. */
const withoutNulls = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

/** A stored payload without its null fields, which the site keeps as sent and which mean the same as absent. */
export function cleanPayload(kind, payload) {
	const { list, key } = PANEL_KINDS[kind];
	const rows = payload?.[list];
	return withoutNulls({ ...payload, ...(Array.isArray(rows) && key !== null ? { [list]: rows.map(withoutNulls) } : {}) });
}

/** A row without the fields only a feeder sets: a check is neither shown them nor able to send them. */
const withoutFeederFields = (spec, row) => Object.fromEntries(Object.entries(row).filter(([k]) => !spec.feederOnly?.includes(k)));

/** Figure rows as a check is shown them. */
export const figuresShown = (rows) => rows.map((row) => withoutFeederFields(PANEL_KINDS.figures, row));

/** The stored row with the sent one laid over it. A figure that changed loses its link and note, which may no longer fit it. */
function mergeRow(stored, sent) {
	const row = withoutNulls({ ...stored, ...sent });
	if (['value', 'source', 'asOf'].some((k) => row[k] !== stored[k])) {
		delete row.url;
		delete row.note;
	}
	return row;
}

/**
 * The stored payload with `change` applied: a sent row replaces the stored row of the same name in place,
 * a new row is added (at the top for `watch`, which is ordered by importance), and only the rows named in
 * `drop` go. A field left out of a sent row keeps its stored value, and null clears it.
 * Returns { payload, sent } (`sent` holds the names of the rows sent) or { error }.
 */
export function mergePanel(kind, stored, change) {
	const spec = PANEL_KINDS[kind];
	const extra = Object.keys(change).find((k) => !['id', 'kind', 'drop', spec.list, ...(spec.extras ?? [])].includes(k));
	if (extra) return { error: `unknown field ${extra}` };
	const sent = change[spec.list] ?? [];
	const drop = change.drop ?? [];
	if (!Array.isArray(sent)) return { error: `${spec.list} must be a list` };
	if (!Array.isArray(drop) || !drop.every((d) => typeof d === 'string')) return { error: 'drop must be a list of row names' };
	if (sent.some((row) => (spec.key === null ? typeof row !== 'string' : !isObject(row) || typeof row[spec.key] !== 'string'))) {
		return { error: `each of its ${spec.list} must be ${spec.key === null ? 'text' : `an object with ${spec.key}`}` };
	}
	const names = [...sent.map((row) => keyOf(spec, row)), ...drop.map(sameKey)];
	const repeated = names.find((n, i) => names.indexOf(n) !== i);
	if (repeated !== undefined) return { error: `"${repeated}" is named twice` };

	const rows = [...(stored?.[spec.list] ?? [])];
	const matches = (name) => rows.flatMap((row, i) => (keyOf(spec, row) === name ? [i] : []));
	for (const name of names) if (matches(name).length > 1) return { error: `"${name}" matches more than one stored row` };
	for (const name of drop) {
		const [at] = matches(sameKey(name));
		if (at === undefined) return { error: `it drops "${name}", which is not stored` };
		rows.splice(at, 1);
	}
	const added = [];
	for (const item of sent) {
		const row = spec.key === null ? item : withoutFeederFields(spec, item);
		const [at] = matches(keyOf(spec, row));
		if (at === undefined) added.push(spec.key === null ? row.trim() : withoutNulls(row));
		else if (spec.key !== null) rows[at] = mergeRow(rows[at], row);
	}
	const payload = { ...(stored ?? {}), [spec.list]: spec.key === null ? [...added, ...rows] : [...rows, ...added] };
	for (const key of spec.extras ?? []) if (change[key] !== undefined) payload[key] = change[key];
	return { payload: withoutNulls(payload), sent: new Set(sent.map((row) => keyOf(spec, row))) };
}

function checkParties(parties, value) {
	if (!Array.isArray(parties) || parties.length < 1 || parties.length > 20) return 'parties must hold 1 to 20 parties';
	const names = new Set();
	let sum = 0;
	for (const p of parties) {
		if (!isObject(p) || Object.keys(p).some((k) => k !== 'name' && k !== 'value')) return 'a party has only a name and a value';
		if (!isText(p.name, PARTY_NAME_MAX)) return `a party's name must be 1 to ${PARTY_NAME_MAX} characters`;
		if (!Number.isInteger(p.value) || p.value < 0) return "a party's value must be a whole number";
		const key = p.name.normalize('NFC').trim().toLowerCase();
		if (names.has(key)) return `party ${p.name.trim()} is repeated`;
		names.add(key);
		sum += p.value;
	}
	return sum === value ? null : `the parties add up to ${sum}, not ${value}`;
}

const isCount = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;

const ROW_CHECKS = {
	seats(row) {
		if (!isText(row.name, TEXT_MAX) || !isCount(row.value)) return 'a segment needs a name and a value of 0 or more';
		return row.parties === undefined ? null : checkParties(row.parties, row.value);
	},
	fronts(row) {
		if (!isText(row.front, TEXT_MAX) || !isText(row.summary, TEXT_MAX)) return `front and summary must be 1 to ${TEXT_MAX} characters`;
		for (const k of ['branchId', 'label']) if (row[k] !== undefined && !isText(row[k], TEXT_MAX)) return `${k} must be text`;
		return null;
	},
	watch: (item) => (isText(item, TEXT_MAX) ? null : `an item must be 1 to ${TEXT_MAX} characters`),
	claims(row, today) {
		if (!isText(row.claim, TEXT_MAX) || !isText(row.who, TEXT_MAX)) return `claim and who must be 1 to ${TEXT_MAX} characters`;
		if (!isRealDate(row.date) || row.date > today) return 'date must be a real date, not after today';
		if (!LABELS.includes(row.label)) return 'label must be one of the evidence labels';
		return row.entryId === undefined || isText(row.entryId, TEXT_MAX) ? null : 'entryId must be text';
	},
	figures(row, today) {
		if (!['row', 'value', 'source'].every((k) => isText(row[k], TEXT_MAX))) return `row, value and source must be 1 to ${TEXT_MAX} characters`;
		return isRealDate(row.asOf) && row.asOf <= today ? null : 'asOf must be a real date, not after today';
	},
	actors(row) {
		if (!isText(row.group, TEXT_MAX)) return `group must be 1 to ${TEXT_MAX} characters`;
		return Array.isArray(row.names) && row.names.length >= 1 && row.names.length <= 30 && row.names.every((n) => isText(n, TEXT_MAX)) ? null : 'names must hold 1 to 30 texts';
	}
};

/**
 * Check a merged payload as the site does. `today` is the ET date: a row may not be dated after it, which
 * is the runner's own rule, so it holds only for the rows named in `sent` (all of them when left out).
 * Returns an error text or null.
 */
export function checkPanel(kind, payload, today, sent) {
	const spec = PANEL_KINDS[kind];
	const rows = payload[spec.list];
	if (rows.length < 1 || rows.length > spec.max) return `it would hold ${rows.length} ${spec.list}, and 1 to ${spec.max} are allowed`;
	for (const row of rows) {
		const extra = spec.key === null ? undefined : Object.keys(row).find((k) => !spec.fields.includes(k));
		if (extra) return `a row has an unknown field ${extra}`;
		const problem = ROW_CHECKS[kind](row, !sent || sent.has(keyOf(spec, row)) ? today : '9999-12-31');
		if (problem) return problem;
	}
	if (kind === 'seats') {
		const { threshold, total, note } = payload;
		if (threshold !== undefined && !isCount(threshold)) return 'threshold must be 0 or more';
		if (total !== undefined && !isCount(total)) return 'total must be 0 or more';
		if (note !== undefined && !isText(note, TEXT_MAX)) return `note must be 1 to ${TEXT_MAX} characters`;
		const sum = rows.reduce((n, s) => n + s.value, 0);
		if (total !== undefined && (total < sum || total < (threshold ?? 0))) return 'total must be at least the seats listed and the threshold';
	}
	// The site counts the lead flag too, so leave room for it.
	return Buffer.byteLength(JSON.stringify({ ...payload, lead: true }), 'utf8') > PAYLOAD_MAX_BYTES ? 'it is over 32 KB' : null;
}
