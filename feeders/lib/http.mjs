// Source fetches with one retry. A failure after the retry is a DataError, so the feeder doesn't post.
export class DataError extends Error {}

const TIMEOUT_MS = 20_000;

/**
 * GET `url` and parse it (`json` or `text`). A network error, timeout or non-2xx answer is retried once
 * after `retryDelayMs`; a second failure throws DataError naming `what` (never the URL's query).
 */
export async function fetchSource(what, url, { fetch, sleep, headers = {}, as = 'json', retryDelayMs = 5000, timeoutMs = TIMEOUT_MS }) {
	let last = '';
	for (let attempt = 0; attempt < 2; attempt += 1) {
		if (attempt > 0) await sleep(retryDelayMs);
		try {
			const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
			if (!res.ok) {
				last = `HTTP ${res.status}`;
				continue;
			}
			return as === 'text' ? await res.text() : await res.json();
		} catch (err) {
			last = err?.name === 'TimeoutError' ? 'timed out' : 'network error';
		}
	}
	throw new DataError(`${what} could not be fetched after one retry (${last})`);
}
