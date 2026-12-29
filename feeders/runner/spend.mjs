// Claude spend for every runner job (story checks, BLUF, OSINT, briefs), by ET day, shared by all of them
// (NEWS-417). The ledger is append-only, `spend.log` in the state directory, one line per Claude
// answer (`<ET day> <dollars> <job>`; lines from before NEWS-482 have no job), so jobs running at the same time can't lose each other's spend.
// The once-a-day cap notice is `spend-notice.json`.
import { appendFile, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { etDate } from '../lib/time.mjs';

/** The shared ledger, as the job named `job` writes to it. */
export function spendLedger(dir, job = '') {
	const log = join(dir, 'spend.log');
	const notice = join(dir, 'spend-notice.json');
	async function spent(now, onlyJob) {
		const day = etDate(now);
		let text = '';
		try {
			text = await readFile(log, 'utf8');
		} catch {
			return 0;
		}
		let usd = 0;
		for (const line of text.split('\n')) {
			const [d, v, by] = line.trim().split(/\s+/);
			if (d === day && (onlyJob === undefined || by === onlyJob) && Number.isFinite(Number(v))) usd += Number(v);
		}
		return usd;
	}
	return {
		file: log,
		/** Dollars spent so far on the ET day of `now`, by every job or by `onlyJob`. */
		spent,
		async add(usd, now) {
			await mkdir(dir, { recursive: true, mode: 0o700 });
			await appendFile(log, `${etDate(now)} ${usd.toFixed(6)}${job && ` ${job}`}\n`, { mode: 0o600 });
		},
		async capReached(cap, now) {
			return (await spent(now)) >= cap;
		},
		/** True once a day: whether the cap line still has to be sent today (and marks it sent). */
		async takeCapNotice(now) {
			const day = etDate(now);
			try {
				if (JSON.parse(await readFile(notice, 'utf8')).day === day) return false;
			} catch {
				/* none yet */
			}
			await mkdir(dir, { recursive: true, mode: 0o700 });
			await writeFile(notice, `${JSON.stringify({ day })}\n`, { mode: 0o600 });
			return true;
		}
	};
}
