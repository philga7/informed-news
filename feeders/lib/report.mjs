// Each run tells the site how it went (NEWS-551): POST /api/ingest/feed-report (docs/INGEST.md, Feed reports).
const REASON_MAX = 500;
const TIMEOUT_MS = 10_000;

/** The report's words: one line, at most 500 characters. */
export function reasonText(reason) {
	const line = String(reason).replace(/\s+/g, ' ').trim() || 'unknown';
	return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 1)}…` : line;
}

/**
 * Send one report, with one retry on a 5xx or network error: a daily feed whose only report was lost would
 * read as stopped. Resolves to null when the site took it, or has no such route yet (404); otherwise to a
 * few words on why not. Never throws, so a report can't change how a run ends.
 */
export async function sendReport(report, { baseUrl, token, fetch, sleep, retryDelayMs = 5000 }) {
	let last = '';
	for (let attempt = 0; attempt < 2; attempt += 1) {
		if (attempt > 0) await sleep(retryDelayMs);
		try {
			const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/ingest/feed-report`, {
				method: 'POST',
				headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
				body: JSON.stringify(report),
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
			await res.body?.cancel().catch(() => {});
			if (res.ok || res.status === 404) return null;
			last = `HTTP ${res.status}`;
			if (res.status < 500) return last;
		} catch {
			last = 'network error';
		}
	}
	return last;
}
