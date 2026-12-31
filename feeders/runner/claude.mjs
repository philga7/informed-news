// One Claude call with the web search tool only (NEWS-417). The key comes from the feeders env file.
import { redact } from '../lib/env.mjs';

export class ClaudeError extends Error {}

const API = 'https://api.anthropic.com/v1/messages';
const VERSION = '2023-06-01';
const RETRY = new Set([429, 500, 502, 503, 504, 529]);
const MAX_CONTINUES = 3; // a long search can stop with `pause_turn`; it is continued at most this often

/** Cache writes (5-minute) cost 1.25 times the input price. The runner sets no cache, so this is rare. */
const CACHE_WRITE_FACTOR = 1.25;

/**
 * Dollars for one call's usage. Prices come from the env file (RUNNER_PRICE_*): input, output, cache hits
 * (read), and web searches, which are counted too.
 */
export function costUsd(usage, prices) {
	const input = usage?.input_tokens ?? 0;
	const cacheWrite = usage?.cache_creation_input_tokens ?? 0;
	const cacheRead = usage?.cache_read_input_tokens ?? 0;
	const output = usage?.output_tokens ?? 0;
	const searches = usage?.server_tool_use?.web_search_requests ?? 0;
	return (
		(input * prices.inputPerMTok) / 1e6 +
		(cacheWrite * prices.inputPerMTok * CACHE_WRITE_FACTOR) / 1e6 +
		(cacheRead * prices.cacheReadPerMTok) / 1e6 +
		(output * prices.outputPerMTok) / 1e6 +
		(searches * prices.searchPer1k) / 1000
	);
}

/** The prices of RUNNER_MODEL. A job on another model brings its own (brief.mjs). */
export function pricesFrom(env) {
	return {
		inputPerMTok: Number(env.RUNNER_PRICE_INPUT_PER_MTOK),
		cacheReadPerMTok: Number(env.RUNNER_PRICE_CACHE_READ_PER_MTOK),
		outputPerMTok: Number(env.RUNNER_PRICE_OUTPUT_PER_MTOK),
		searchPer1k: Number(env.RUNNER_PRICE_SEARCH_PER_1K)
	};
}

const ERROR_DETAIL_MAX = 200;

/**
 * Anthropic's `error.message`, made safe for a log or Telegram line (NEWS-470): whitespace collapsed, any
 * secret env value replaced by [redacted] (before cutting, so no partial secret survives), then cut to 200
 * characters with a trailing "…". Empty when there is nothing to say.
 */
function errorDetail(message, env) {
	const text = redact(message.replace(/\s+/g, ' ').trim(), env);
	const chars = [...text];
	return chars.length > ERROR_DETAIL_MAX ? `${chars.slice(0, ERROR_DETAIL_MAX - 1).join('')}…` : text;
}

async function callOnce(body, { env, fetch, timeoutMs = 300_000 }) {
	try {
		const res = await fetch(API, {
			method: 'POST',
			headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': VERSION, 'content-type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(Math.max(1000, Math.min(300_000, timeoutMs)))
		});
		if (res.ok) return { data: await res.json() };
		let type = '';
		let message = '';
		try {
			const error = (await res.json())?.error;
			if (typeof error?.type === 'string') type = error.type;
			if (typeof error?.message === 'string') message = errorDetail(error.message, env);
		} catch {
			/* no body, or not JSON: keep the status (and type) alone */
		}
		const reason = `HTTP ${res.status}${type ? ` ${type}` : ''}${message ? `: ${message}` : ''}`;
		return { status: res.status, retry: RETRY.has(res.status), reason };
	} catch (err) {
		return { retry: true, reason: err?.name === 'TimeoutError' ? 'timed out' : 'network error' };
	}
}

/** The sites a turn's web search results came from: host names only, never a link or the words searched for. */
function resultSites(blocks) {
	const results = blocks.flatMap((b) => (b?.type === 'web_search_tool_result' && Array.isArray(b.content) ? b.content : []));
	return results.flatMap((r) => (typeof r?.url === 'string' && URL.canParse(r.url) ? [new URL(r.url).hostname.replace(/^www\./, '')] : []));
}

/**
 * Ask Claude, with the web search tool unless `webSearch` is false. Returns { text, usage, stopReason, sites },
 * usage summed over continuations and `sites` the ones its search results came from, each once. `model` defaults to RUNNER_MODEL, and `outputConfig` is the request's
 * `output_config` (effort, format) when given. `onUsage(usage)` is called after each answer, so spend is recorded even when a later
 * step fails. `allowedDomains` limits web search to those sites. `deadline` (a Date.now() time) bounds the
 * whole call, retries and continuations included. Throws ClaudeError.
 */
export async function askClaude({ system, user, env, model = env.RUNNER_MODEL, outputConfig, fetch, sleep, webSearch = true, maxSearches = 8, allowedDomains = null, maxTokens = 4096, onUsage = () => {}, deadline = Infinity }) {
	const messages = [{ role: 'user', content: user }];
	const usage = { input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 0 } };
	let text = '';
	const sites = new Set();
	for (let turn = 0; turn <= MAX_CONTINUES; turn += 1) {
		const body = { model, max_tokens: maxTokens, system, messages, ...(outputConfig ? { output_config: outputConfig } : {}) };
		if (webSearch) {
			body.tools = [
				{
					type: 'web_search_20250305',
					name: 'web_search',
					max_uses: maxSearches,
					// Bare domains with an optional path, no scheme; results come only from these.
					...(allowedDomains?.length ? { allowed_domains: allowedDomains } : {})
				}
			];
		}
		const left = () => deadline - Date.now();
		if (left() <= 0) throw new ClaudeError('the Claude call ran out of time');
		let answer = await callOnce(body, { env, fetch, timeoutMs: left() });
		if (!answer.data && answer.retry) {
			await sleep(15_000);
			if (left() <= 0) throw new ClaudeError('the Claude call ran out of time');
			answer = await callOnce(body, { env, fetch, timeoutMs: left() });
			if (!answer.data) throw new ClaudeError(`the Claude call failed after one retry (${answer.reason})`);
		} else if (!answer.data) {
			throw new ClaudeError(`the Claude call was refused (${answer.reason})`);
		}
		const data = answer.data;
		const u = data.usage ?? {};
		const step = {
			input_tokens: u.input_tokens ?? 0,
			cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
			cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
			output_tokens: u.output_tokens ?? 0,
			server_tool_use: { web_search_requests: u.server_tool_use?.web_search_requests ?? 0 }
		};
		for (const k of ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens']) usage[k] = (usage[k] ?? 0) + step[k];
		usage.server_tool_use.web_search_requests += step.server_tool_use.web_search_requests;
		await onUsage(step);
		const blocks = Array.isArray(data.content) ? data.content : [];
		text += blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
		for (const host of resultSites(blocks)) sites.add(host);
		if (data.stop_reason !== 'pause_turn') return { text, usage, stopReason: data.stop_reason, sites: [...sites] };
		messages.push({ role: 'assistant', content: blocks });
	}
	throw new ClaudeError('the Claude call did not finish its searches');
}
