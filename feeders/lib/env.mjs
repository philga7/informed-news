// Feeder settings come only from the env file named by FEEDERS_ENV_FILE (mode 600, on the VPS). The one exception is
// EMBED_URL, which the cron line looks up at each run (scripts/embed-url.sh) because the address can change.
import { readFile } from 'node:fs/promises';

/** Parse KEY=value lines. `#` comments, blank lines, an optional `export ` and matching quotes are allowed. */
export function parseEnv(text) {
	const env = {};
	for (const raw of String(text).split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith('#')) continue;
		const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
		if (!m) continue;
		let value = m[2];
		if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
			value = value.slice(1, -1);
		}
		env[m[1]] = value;
	}
	return env;
}

export class ConfigError extends Error {}

/** Read the env file named by FEEDERS_ENV_FILE. Throws ConfigError without the file's content. */
export async function loadEnv(processEnv) {
	const path = processEnv.FEEDERS_ENV_FILE;
	if (!path) throw new ConfigError('FEEDERS_ENV_FILE is not set');
	let text;
	try {
		text = await readFile(path, 'utf8');
	} catch {
		throw new ConfigError('the env file named by FEEDERS_ENV_FILE could not be read');
	}
	return { ...parseEnv(text), ...(processEnv.EMBED_URL && { EMBED_URL: processEnv.EMBED_URL }) };
}

/** Keys whose values are secrets and must never be printed or sent. */
export function secretValues(env) {
	return Object.entries(env)
		.filter(([key, value]) => /(TOKEN|KEY|SECRET|PASSWORD|CHAT_ID)$/.test(key) && value && value.length >= 4)
		.map(([, value]) => value);
}

/** Replace every secret value in `text` with [redacted]. */
export function redact(text, env) {
	let out = String(text);
	for (const value of secretValues(env)) out = out.split(value).join('[redacted]');
	return out;
}
