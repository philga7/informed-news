// Vectors from the VPS's own model server (NEWS-554), the one the site's search and story matching use
// (mvp/server/src/embed/embedClient.ts, RUNBOOK "Embed worker"). Nothing leaves the VPS and nothing is paid.

/** The name the server gives its model. The thresholds in events.mjs hold for this model only. */
export const MODEL = 'embeddinggemma-2-q8_0';
const FULL_DIMS = 768;
/** The model's vectors may be cut to this length and normalised again. */
const DIMS = 256;
const BATCH = 16;
const CALL_MS = 30_000;

/** The model can't be used now; the message says why. */
export class EmbedError extends Error {}

/** The model's prompt for telling whether two texts say the same thing. */
const promptFor = (text) => `task: sentence similarity | query: ${text}`;
/** What a post says: its link's title, then its own text without links. */
export function postText({ title, text }) {
	const plain = text.replace(/https?:\S+|\S+\.\w+\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
	return [title, plain].filter(Boolean).join('. ') || 'none';
}

/** One byte a value, as text, so the state file stays small. */
export function pack(vector) {
	const top = Math.max(...vector.map(Math.abs));
	return Buffer.from(Int8Array.from(vector, (x) => Math.round((x / top) * 127)).buffer).toString('base64');
}

/** The vector of a packed string, of length 1. */
export function unpack(packed) {
	const vector = Float64Array.from(new Int8Array(Buffer.from(packed, 'base64')));
	const norm = Math.hypot(...vector);
	return vector.map((x) => x / norm);
}

async function call(url, { fetch, deadline, body }) {
	const left = Math.min(CALL_MS, deadline - Date.now());
	if (left <= 0) throw new EmbedError('it is too slow');
	let res;
	try {
		res = await fetch(url, {
			...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
			redirect: 'error',
			signal: AbortSignal.timeout(left)
		});
		if (res.ok) return await res.json();
	} catch (err) {
		throw new EmbedError(err?.name === 'TimeoutError' ? 'it took too long' : 'it does not answer');
	}
	throw new EmbedError(`it answered HTTP ${res.status}`);
}

const isVector = (v) => Array.isArray(v) && v.length === FULL_DIMS && v.every(Number.isFinite) && v.slice(0, DIMS).some(Boolean);

/**
 * Give each of `items` without one its `vec`, reading what to embed with `textOf`. Those done before a failure keep
 * theirs, so a slow first run carries on at the next. Throws EmbedError.
 */
export async function addVectors(items, textOf, { url, fetch, deadline }) {
	if (!url) throw new EmbedError('EMBED_URL is not set');
	const todo = items.filter((item) => !item.vec);
	if (!todo.length) return;
	const models = await call(`${url}/v1/models`, { fetch, deadline });
	if (!models?.data?.some?.((m) => m?.id === MODEL)) throw new EmbedError(`it does not serve ${MODEL}`);
	for (let i = 0; i < todo.length; i += BATCH) {
		const batch = todo.slice(i, i + BATCH);
		const answer = await call(`${url}/v1/embeddings`, { fetch, deadline, body: { input: batch.map((item) => promptFor(textOf(item))) } });
		const rows = Array.isArray(answer?.data) ? answer.data : [];
		const vectors = batch.map((_, index) => rows.find((row) => row?.index === index)?.embedding);
		if (!vectors.every(isVector)) throw new EmbedError('it sent no usable vectors');
		batch.forEach((item, index) => {
			item.vec = pack(vectors[index].slice(0, DIMS));
		});
	}
}
