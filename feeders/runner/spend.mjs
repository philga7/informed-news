// Claude spend for every runner job (story checks, BLUF, OSINT), by ET day, in one file shared by all
// of them: `spend.json` in the state directory (NEWS-417). Each change re-reads the file first.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { etDate } from '../lib/time.mjs';

export function spendLedger(dir) {
	const file = join(dir, 'spend.json');
	async function read() {
		try {
			return JSON.parse(await readFile(file, 'utf8'));
		} catch {
			return {};
		}
	}
	async function write(data) {
		await mkdir(dir, { recursive: true, mode: 0o700 });
		const tmp = `${file}.${process.pid}.tmp`;
		await writeFile(tmp, `${JSON.stringify(data)}\n`, { mode: 0o600 });
		await rename(tmp, file);
	}
	const today = (data, now) => (data.day === etDate(now) ? Number(data.usd) || 0 : 0);
	return {
		file,
		/** Dollars spent so far on the ET day of `now`. */
		async spent(now) {
			return today(await read(), now);
		},
		async add(usd, now) {
			const data = await read();
			const day = etDate(now);
			await write({ ...data, day, usd: today(data, now) + usd, capNotified: data.day === day ? data.capNotified : undefined });
		},
		async capReached(cap, now) {
			return today(await read(), now) >= cap;
		},
		/** True once a day: whether the cap line still has to be sent today (and marks it sent). */
		async takeCapNotice(now) {
			const data = await read();
			const day = etDate(now);
			if (data.capNotified === day) return false;
			await write({ ...data, day: data.day ?? day, usd: data.usd ?? 0, capNotified: day });
			return true;
		}
	};
}
