// feeders.env.example lists every setting the feeders read, and holds no real values (NEWS-414).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from './lib/env.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const example = parseEnv(readFileSync(join(here, 'feeders.env.example'), 'utf8'));

function sources(dir) {
	return readdirSync(dir).flatMap((name) => {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) return name === 'fixtures' ? [] : sources(p);
		return name.endsWith('.mjs') && !name.endsWith('.test.mjs') ? [p] : [];
	});
}

test('every key the feeders read is in feeders.env.example', () => {
	const used = new Set();
	for (const file of sources(here)) {
		const text = readFileSync(file, 'utf8');
		for (const m of text.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)) used.add(m[1]);
		for (const m of text.matchAll(/(?:token|story)Key:\s*'([A-Z0-9_]+)'/g)) used.add(m[1]);
		for (const m of text.matchAll(/'([A-Z][A-Z0-9_]*_TOKEN)'/g)) used.add(m[1]);
	}
	for (const key of ['FEEDERS_ENV_FILE', 'EMBED_URL']) used.delete(key); // set by cron, not in the file
	for (const key of used) assert.ok(key in example, `${key} is missing from feeders.env.example`);
});

test('secrets in feeders.env.example are empty', () => {
	for (const [key, value] of Object.entries(example)) {
		if (/(TOKEN|KEY|SECRET|PASSWORD|CHAT_ID)$/.test(key)) assert.equal(value, '', `${key} must be empty in the example`);
	}
});
