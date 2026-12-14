// A small JSON state file per feeder, in the directory named by FEEDERS_STATE_DIR.
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

export function stateStore(dir, name) {
	const file = dir ? join(dir, `${name}.json`) : null;
	return {
		file,
		async read() {
			if (!file) return {};
			try {
				return JSON.parse(await readFile(file, 'utf8'));
			} catch {
				return {};
			}
		},
		async write(value) {
			if (!file) return;
			await mkdir(dir, { recursive: true, mode: 0o700 });
			const tmp = `${file}.tmp`;
			await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
			await rename(tmp, file);
		}
	};
}
