import { readFileSync, lstatSync } from 'node:fs';
import { basename, join } from 'node:path';

// Built from parts so this file never holds a marker line itself.
const BEGIN = '-----' + 'BEGIN ';
const PRIVATE_KEY_LINE = new RegExp(`^\\s*${BEGIN}[A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----\\s*$`, 'm');

// Known key file names (private halves, and the repo's own key pair).
const KEY_FILE_NAMES = new Set([
	'informed_news',
	'informed_news.pub',
	'id_rsa',
	'id_dsa',
	'id_ecdsa',
	'id_ed25519',
]);

export function isKeyFileName(path) {
	const name = basename(path);
	return KEY_FILE_NAMES.has(name) || /\.(pem|p12|pfx)$/i.test(name);
}

export function hasPrivateKeyBlock(text) {
	return PRIVATE_KEY_LINE.test(text);
}

/** Returns [{ path, reason }] for tracked files that look like private keys. */
export function findTrackedPrivateKeys(paths, root) {
	const found = [];
	for (const path of paths) {
		if (isKeyFileName(path)) {
			found.push({ path, reason: 'key file name' });
			continue;
		}
		let text;
		try {
			const full = join(root, path);
			if (!lstatSync(full).isFile()) continue;
			text = readFileSync(full, 'latin1');
		} catch {
			continue; // tracked but missing from the worktree
		}
		if (hasPrivateKeyBlock(text)) found.push({ path, reason: 'private key block' });
	}
	return found;
}
