// The watcher's list: one line of JSON for each event that was about a story, whether or not its check would have moved.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigError, loadEnv } from '../lib/env.mjs';
import { etDate, etIso } from '../lib/time.mjs';

const DAY = 24 * 3600_000;
const DAYS = 7;
const fileIn = (dir) => join(dir, 'watch-list.jsonl');

/** Add `picks` to the list in `dir`. */
export async function addToList(dir, picks) {
	if (!picks.length) return;
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await appendFile(fileIn(dir), picks.map((pick) => `${JSON.stringify(pick)}\n`).join(''), { mode: 0o600 });
}

/** The list as text, by ET day, oldest first: what would have moved, and what would not and why. */
export function asText(picks) {
	if (!picks.length) return 'The list is empty.';
	const out = [];
	let day;
	for (const pick of picks) {
		const at = new Date(pick.at);
		if (etDate(at) !== day) {
			day = etDate(at);
			const today = picks.filter((p) => etDate(new Date(p.at)) === day);
			out.push(`${out.length ? '\n' : ''}${day} ET: ${today.filter((p) => p.moved).length} would move, ${today.filter((p) => !p.moved).length} would not`);
		}
		out.push(`${etIso(at).slice(11, 16)} ${pick.moved ? 'MOVE' : 'stay'}  ${pick.title}${pick.moved ? '' : ` (${pick.why})`}`);
		for (const report of pick.reports) out.push(`    ${report.outlet}: ${report.headline}  ${report.url}`);
	}
	return out.join('\n');
}

/** `--list [days]`: print the last days of the list. Resolves to the exit code. */
export async function printList({ argv = process.argv.slice(2), processEnv = process.env, now = () => new Date(), stdout = console.log, stderr = console.error } = {}) {
	const asked = argv[argv.indexOf('--list') + 1];
	const days = asked === undefined ? DAYS : Number(asked);
	try {
		if (!(days > 0)) throw new ConfigError('--list takes a number of days');
		const { FEEDERS_STATE_DIR: dir } = await loadEnv(processEnv);
		if (!dir) throw new ConfigError('FEEDERS_STATE_DIR is not set in the env file');
		const text = await readFile(fileIn(dir), 'utf8').catch((err) => {
			if (err.code === 'ENOENT') return '';
			throw new ConfigError('the list could not be read');
		});
		const picks = text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
		stdout(asText(picks.filter((pick) => now() - Date.parse(pick.at) <= days * DAY)));
		return 0;
	} catch (err) {
		stderr(`watch: ${err instanceof ConfigError ? err.message : 'the list holds a line that can not be read'}`);
		return 2;
	}
}
