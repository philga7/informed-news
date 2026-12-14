// One Claude call with the web search tool only (NEWS-417). The key comes from the feeders env file.
export class ClaudeError extends Error {}

const API = 'https://api.anthropic.com/v1/messages';
const VERSION = '2023-06-01';
const RETRY = new Set([429, 500, 502, 503, 504, 529]);
const MAX_CONTINUES = 3; // a long search can stop with `pause_turn`; it is continued at most this often

/** Dollars for one call's usage. Prices come from the env file (RUNNER_PRICE_*). */
export function costUsd(usage, prices) {
	const input = (usage?.input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0);
	const output = usage?.output_tokens ?? 0;
	const searches = usage?.server_tool_use?.web_search_requests ?? 0;
	return (input * prices.inputPerMTok) / 1e6 + (output * prices.outputPerMTok) / 1e6 + (searches * prices.searchPer1k) / 1000;
}

export function pricesFrom(env) {
	return {
		inputPerMTok: Number(env.RUNNER_PRICE_INPUT_PER_MTOK),
		outputPerMTok: Number(env.RUNNER_PRICE_OUTPUT_PER_MTOK),
		searchPer1k: Number(env.RUNNER_PRICE_SEARCH_PER_1K)
	};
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
		try {
			type = (await res.json())?.error?.type ?? '';
		} catch {
			/* no body */
		}
		return { status: res.status, retry: RETRY.has(res.status), reason: `HTTP ${res.status}${type ? ` ${type}` : ''}` };
	} catch (err) {
		return { retry: true, reason: err?.name === 'TimeoutError' ? 'timed out' : 'network error' };
	}
}

/**
 * Ask Claude, with the web search tool unless `webSearch` is false. Returns { text, usage }, usage summed
 * over continuations. `onUsage(usage)` is called after each answer, so spend is recorded even when a later
 * step fails. `deadline` (a Date.now() time) bounds the whole call, retries and continuations included.
 * Throws ClaudeError.
 */
export async function askClaude({ system, user, env, fetch, sleep, webSearch = true, maxSearches = 8, maxTokens = 4096, onUsage = () => {}, deadline = Infinity }) {
	const messages = [{ role: 'user', content: user }];
	const usage = { input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 0 } };
	let text = '';
	for (let turn = 0; turn <= MAX_CONTINUES; turn += 1) {
		const body = { model: env.RUNNER_MODEL, max_tokens: maxTokens, system, messages };
		if (webSearch) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: maxSearches }];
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
			input_tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
			output_tokens: u.output_tokens ?? 0,
			server_tool_use: { web_search_requests: u.server_tool_use?.web_search_requests ?? 0 }
		};
		usage.input_tokens += step.input_tokens;
		usage.output_tokens += step.output_tokens;
		usage.server_tool_use.web_search_requests += step.server_tool_use.web_search_requests;
		await onUsage(step);
		const blocks = Array.isArray(data.content) ? data.content : [];
		text += blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
		if (data.stop_reason !== 'pause_turn') return { text, usage };
		messages.push({ role: 'assistant', content: blocks });
	}
	throw new ClaudeError('the Claude call did not finish its searches');
}
