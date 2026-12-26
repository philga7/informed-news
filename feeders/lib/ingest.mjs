// POST /api/ingest as the bots do (docs/INGEST.md). Items go in batches of up to 100.
export const BATCH = 100;

export class IngestError extends Error {
	constructor(kind, message) {
		super(message);
		this.kind = kind; // 'auth' | 'invalid' | 'unavailable' | 'error'
	}
}

async function postOnce(items, { baseUrl, token, fetch }) {
	let res;
	try {
		res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/ingest`, {
			method: 'POST',
			headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
			body: JSON.stringify({ items }),
			signal: AbortSignal.timeout(30_000)
		});
	} catch {
		return { retry: true, reason: 'network error' };
	}
	if (res.status === 401) throw new IngestError('auth', 'the site refused the token (401)');
	if (res.status >= 500) return { retry: true, reason: `HTTP ${res.status}` };
	let body = null;
	try {
		body = await res.json();
	} catch {
		body = null;
	}
	if (res.status === 422) throw new IngestError('invalid', `the site refused the batch (422)${body?.error ? `: ${body.error}` : ''}`);
	if (res.status !== 200 || !Array.isArray(body?.results)) {
		throw new IngestError('error', `the site answered HTTP ${res.status}${body?.error ? `: ${body.error}` : ''}`);
	}
	return { results: body.results };
}

/**
 * Post `items`. Each batch whose request fails with 5xx or a network error, and each item that answers
 * 5xx, is retried once. A 422 item is passed to `fix` once (when given); `fix` returns a new item or null.
 * Resolves to one `{ id, status, outcome, error, artifactId? }` per item; throws IngestError for 401, a 422 left after
 * the fix, and 5xx after the retry.
 */
export async function postItems(items, { baseUrl, token, fetch, sleep, fix, retryDelayMs = 10_000 }) {
	const out = [];
	for (let start = 0; start < items.length; start += BATCH) {
		let pending = items.slice(start, start + BATCH).map((item) => ({ item, retried: false, fixed: false }));
		// A whole-request failure (5xx or network) has its own one retry per batch, apart from each item's.
		let requestRetried = false;
		while (pending.length) {
			const answer = await postOnce(pending.map((p) => p.item), { baseUrl, token, fetch });
			if (answer.retry) {
				if (requestRetried) throw new IngestError('unavailable', `the site is unavailable after one retry (${answer.reason})`);
				requestRetried = true;
				await sleep(retryDelayMs);
				continue;
			}
			const next = [];
			let waitBeforeNext = false;
			const byIndex = new Map(answer.results.map((r) => [r?.index, r]));
			if (answer.results.length !== pending.length || !pending.every((_, i) => byIndex.has(i))) {
				throw new IngestError('error', `the site answered ${answer.results.length} results for ${pending.length} items`);
			}
			pending.forEach((p, i) => {
				const r = byIndex.get(i);
				const id = p.item.id ?? p.item.day;
				if (r.status === 201 || r.status === 200 || r.status === 409) {
					out.push({
						id,
						status: r.status,
						outcome: r.outcome,
						error: r.error,
						// A 409 for an artifact whose link is stored names the stored one (NEWS-515).
						...(r.artifactId ? { artifactId: r.artifactId } : {})
					});
				} else if (r.status === 422) {
					const fixedItem = !p.fixed && fix ? fix(p.item, r.error ?? '') : null;
					if (!fixedItem) throw new IngestError('invalid', `the site refused ${id} (422): ${r.error ?? 'invalid'}`);
					next.push({ item: fixedItem, retried: p.retried, fixed: true });
				} else if (r.status >= 500) {
					if (p.retried) throw new IngestError('unavailable', `the site could not store ${id} after one retry (${r.status})`);
					next.push({ ...p, retried: true });
					waitBeforeNext = true;
				} else {
					throw new IngestError('error', `the site answered ${r.status} for ${id}: ${r.error ?? r.outcome ?? ''}`);
				}
			});
			if (waitBeforeNext) await sleep(retryDelayMs);
			pending = next;
		}
	}
	return out;
}
