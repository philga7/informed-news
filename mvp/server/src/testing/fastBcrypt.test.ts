import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { hashPassword } from '../auth/accounts.js';
import './fastBcrypt.js';

const serverDir = fileURLToPath(new URL('../..', import.meta.url));

test('under the test preload, a password hash is cheap and still checks the password', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.equal(bcrypt.getRounds(hash), 4);
  assert.equal(await bcrypt.compare('correct horse battery', hash), true);
  assert.equal(await bcrypt.compare('wrong horse battery', hash), false);
});

test('under the test preload, asking for less than the real cost throws', () => {
  assert.throws(() => bcrypt.hash('any password', 11), /at least 12/);
});

test('loading the preload twice still hashes', async () => {
  const again = './fastBcrypt.js?again';
  await import(again);
  assert.equal(bcrypt.getRounds(await hashPassword('correct horse battery')), 4);
});

test('without the preload, the app hashes at cost 12', () => {
  const script = `
    import bcrypt from 'bcryptjs';
    import { hashPassword } from './src/auth/accounts.ts';
    console.log(bcrypt.getRounds(await hashPassword('correct horse battery')));`;
  const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: serverDir,
    encoding: 'utf8',
  });
  assert.equal(out.trim(), '12');
});
