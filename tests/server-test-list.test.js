import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// NEWS-467: mvp/server's `npm test` lists every test file by hand, so a new
// *.test.ts that is not added there never runs in CI. This contract fails and
// names each such file. It also names a listed file that is gone from disk.
// The hand-written list stays; do not switch it to a glob.

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const serverDir = join(root, 'mvp/server');

function walkTests(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') walkTests(full, out);
    } else if (entry.name.endsWith('.test.ts')) {
      out.push(relative(serverDir, full).split('\\').join('/'));
    }
  }
  return out;
}

// Scripts that CI runs (ci.yml: `npm test` and `npm run test:shell-build`).
// A file named only in some other script would never run in CI, so it does not
// count as covered. A new script that names test files must be added here and
// to CI together.
const CI_SCRIPTS = ['test', 'test:shell-build'];

// Test-file paths named in the CI scripts, so a file run by test:shell-build
// still counts as covered.
function listedTestFiles(scripts, ciScripts) {
  const listed = new Set();
  for (const name of ciScripts) {
    const command = scripts?.[name];
    if (command === undefined) continue;
    for (const token of String(command).split(/\s+/)) {
      if (/\.test\.(ts|js|mjs)$/.test(token)) listed.add(token);
    }
  }
  return listed;
}

/** Returns problem strings; empty means the list matches disk. */
export function checkServerTestList({ scripts, filesOnDisk, existsFromServerDir, ciScripts = CI_SCRIPTS }) {
  const listed = listedTestFiles(scripts, ciScripts);
  const problems = [];
  for (const file of [...filesOnDisk].sort()) {
    if (!listed.has(file)) {
      problems.push(`${file} is not in mvp/server/package.json scripts (add it to scripts.test)`);
    }
  }
  for (const file of [...listed].sort()) {
    if (!existsFromServerDir(file)) {
      problems.push(`${file} is listed in mvp/server/package.json scripts but is missing on disk`);
    }
  }
  return problems;
}

describe('server test list (NEWS-467)', () => {
  it('lists every *.test.ts under mvp/server/src and nothing missing on disk', () => {
    const pkg = JSON.parse(readFileSync(join(serverDir, 'package.json'), 'utf8'));
    const problems = checkServerTestList({
      scripts: pkg.scripts,
      filesOnDisk: walkTests(join(serverDir, 'src')),
      existsFromServerDir: (f) => existsSync(join(serverDir, f)),
    });
    assert.deepEqual(problems, []);
  });

  const scripts = {
    test: 'node --test src/a.test.ts src/sub/b.test.ts ../../tests/x.test.js',
    'test:other': 'node --test src/c.test.ts',
  };
  const exists = () => true;

  it('passes when every file is listed in a CI script', () => {
    assert.deepEqual(
      checkServerTestList({
        scripts,
        ciScripts: ['test', 'test:other'],
        filesOnDisk: ['src/a.test.ts', 'src/sub/b.test.ts', 'src/c.test.ts'],
        existsFromServerDir: exists,
      }),
      [],
    );
  });

  it('fails naming a test file that was removed from the list', () => {
    const problems = checkServerTestList({
      scripts: { test: 'node --test src/a.test.ts' },
      filesOnDisk: ['src/a.test.ts', 'src/sub/b.test.ts'],
      existsFromServerDir: exists,
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^src\/sub\/b\.test\.ts is not in /);
  });

  it('fails naming a listed file that is missing on disk', () => {
    const problems = checkServerTestList({
      scripts: { test: 'node --test src/a.test.ts src/gone.test.ts' },
      filesOnDisk: ['src/a.test.ts'],
      existsFromServerDir: (f) => f !== 'src/gone.test.ts',
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^src\/gone\.test\.ts is listed .* missing on disk/);
  });

  it('does not count a file named only in a script CI does not run', () => {
    const problems = checkServerTestList({
      scripts: { test: 'node --test src/a.test.ts', 'test:local': 'node --test src/b.test.ts' },
      filesOnDisk: ['src/a.test.ts', 'src/b.test.ts'],
      existsFromServerDir: exists,
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^src\/b\.test\.ts is not in /);
  });

  it('names every missing file, not just the first', () => {
    const problems = checkServerTestList({
      scripts: { test: 'node --test' },
      filesOnDisk: ['src/a.test.ts', 'src/b.test.ts'],
      existsFromServerDir: exists,
    });
    assert.equal(problems.length, 2);
  });
});
