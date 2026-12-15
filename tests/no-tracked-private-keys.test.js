import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findTrackedPrivateKeys, hasPrivateKeyBlock, isKeyFileName } from './private-key-scan.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const marker = (kind) => ['-----' + 'BEGIN ' + kind + ' PRIVATE KEY-----', 'abc', '-----' + 'END ' + kind + ' PRIVATE KEY-----'].join('\n');

describe('NEWS-421 no tracked private keys', () => {
	it('spots private key blocks of each common kind', () => {
		for (const kind of ['OPENSSH', 'RSA', 'EC', 'DSA', 'ENCRYPTED', '']) {
			assert.equal(hasPrivateKeyBlock(marker(kind)), true, kind || 'bare');
		}
	});

	it('ignores public keys and prose that mentions the words', () => {
		assert.equal(hasPrivateKeyBlock('ssh-rsa AAAAB3Nza user@host'), false);
		assert.equal(hasPrivateKeyBlock('a private key block starts with a BEGIN line'), false);
		assert.equal(hasPrivateKeyBlock('-----' + 'BEGIN PUBLIC KEY-----\nabc'), false);
	});

	it('flags known key file names', () => {
		for (const p of ['informed_news', 'informed_news.pub', 'deploy/id_ed25519', 'a/b/server.pem']) {
			assert.equal(isKeyFileName(p), true, p);
		}
		for (const p of ['informed_news.md', 'docs/RUNBOOK.md', 'mvp/informed_news_dump.sql']) {
			assert.equal(isKeyFileName(p), false, p);
		}
	});

	it('reports a file that holds a key block, and skips missing ones', () => {
		const dir = mkdtempSync(join(tmpdir(), 'keyscan-'));
		try {
			writeFileSync(join(dir, 'notes.txt'), marker('OPENSSH'));
			writeFileSync(join(dir, 'clean.txt'), 'nothing here');
			const found = findTrackedPrivateKeys(['notes.txt', 'clean.txt', 'gone.txt'], dir);
			assert.deepEqual(found, [{ path: 'notes.txt', reason: 'private key block' }]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('tracks no private key in this repo', () => {
		const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
		const paths = out.split('\0').filter(Boolean);
		assert.deepEqual(findTrackedPrivateKeys(paths, root), []);
	});
});
