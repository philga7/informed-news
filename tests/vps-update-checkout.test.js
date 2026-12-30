import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	chmodSync,
	chownSync,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const script = join(root, 'scripts/vps-update-checkout.sh');

// Root ignores directory permissions, so as root everything runs as nobody.
const unprivileged = process.getuid() === 0 ? { uid: 65534, gid: 65534 } : {};
const bases = [];

/** A temp directory that the unprivileged user owns, with a copy of the script it can reach. */
function tempBase() {
	const base = mkdtempSync(join(tmpdir(), 'informed-news-vps-'));
	bases.push(base);
	if (unprivileged.uid) chownSync(base, unprivileged.uid, unprivileged.gid);
	copyFileSync(script, join(base, 'update.sh'));
	chmodSync(join(base, 'update.sh'), 0o755);
	return base;
}

after(() => {
	for (const base of bases) rmSync(base, { recursive: true, force: true });
});

const gitEnv = {
	...process.env,
	GIT_AUTHOR_NAME: 't',
	GIT_AUTHOR_EMAIL: 't@example.com',
	GIT_COMMITTER_NAME: 't',
	GIT_COMMITTER_EMAIL: 't@example.com',
	GIT_CONFIG_GLOBAL: '/dev/null',
	GIT_CONFIG_SYSTEM: '/dev/null',
};

function git(cwd, ...args) {
	const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: gitEnv, ...unprivileged });
	assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
	return r.stdout.trim();
}

function commit(origin, name) {
	writeFileSync(join(origin, name), name);
	git(origin, 'add', name);
	git(origin, 'commit', '-m', name);
}

// The script copy sits beside the checkout, in the temp base.
function run(checkout, tag, env = {}) {
	const base = dirname(checkout);
	return spawnSync(join(base, 'update.sh'), tag ? [tag] : [], {
		cwd: checkout,
		encoding: 'utf8',
		env: { ...gitEnv, HOME: base, ...env },
		...unprivileged,
	});
}

describe('NEWS-236 VPS checkout update by release tag', () => {
	let origin;
	let checkout;
	let v1;
	let v2;

	before(() => {
		const base = tempBase();
		origin = join(base, 'origin');
		checkout = join(base, 'checkout');
		git(base, 'init', '-b', 'main', origin);
		commit(origin, 'a');
		git(origin, 'tag', 'v0.1.0');
		v1 = git(origin, 'rev-parse', 'HEAD');
		commit(origin, 'b');
		git(origin, 'tag', 'v0.2.0');
		v2 = git(origin, 'rev-parse', 'HEAD');
		// Divergent history: a tag that is not a descendant of v0.2.0.
		git(origin, 'checkout', '-b', 'side', 'v0.1.0');
		commit(origin, 'c');
		git(origin, 'tag', 'v0.2.1-side');
		git(origin, 'checkout', 'main');
		git(base, 'clone', origin, checkout);
		git(checkout, 'checkout', '--detach', v1);
	});

	it('requires a tag argument', () => {
		const r = run(checkout);
		assert.notEqual(r.status, 0);
		assert.match(r.stderr, /usage: scripts\/vps-update-checkout\.sh TAG/);
	});

	it('refuses a tag that does not exist', () => {
		const r = run(checkout, 'v9.9.9');
		assert.notEqual(r.status, 0);
		assert.match(r.stderr, /tag v9\.9\.9 not found/);
	});

	it('moves forward to a tag, detached, and prints old and new', () => {
		const r = run(checkout, 'v0.2.0');
		assert.equal(r.status, 0, r.stderr);
		assert.equal(git(checkout, 'rev-parse', 'HEAD'), v2);
		const sym = spawnSync('git', ['symbolic-ref', '-q', 'HEAD'], {
			cwd: checkout,
			env: gitEnv,
			...unprivileged,
		});
		assert.equal(sym.status, 1, 'HEAD must be detached');
		assert.match(r.stdout, new RegExp(`old: ${v1}`));
		assert.match(r.stdout, new RegExp(`new: ${v2} \\(v0\\.2\\.0\\)`));
	});

	it('is a no-op on rerun of the same tag and stays on that tag', () => {
		const r = run(checkout, 'v0.2.0');
		assert.equal(r.status, 0, r.stderr);
		assert.equal(git(checkout, 'rev-parse', 'HEAD'), v2);
		assert.match(r.stdout, /already at v0\.2\.0/);
	});

	it('refuses a non-fast-forward move and leaves HEAD alone', () => {
		const r = run(checkout, 'v0.2.1-side');
		assert.notEqual(r.status, 0);
		assert.match(r.stderr, /not a fast-forward/);
		assert.equal(git(checkout, 'rev-parse', 'HEAD'), v2);
		const back = run(checkout, 'v0.1.0');
		assert.notEqual(back.status, 0);
		assert.equal(git(checkout, 'rev-parse', 'HEAD'), v2);
	});

	it('refuses a dirty tree', () => {
		commit(origin, 'd');
		git(origin, 'tag', 'v0.3.0');
		writeFileSync(join(checkout, 'a'), 'local edit');
		const r = run(checkout, 'v0.3.0');
		assert.notEqual(r.status, 0);
		assert.match(r.stderr, /working tree is not clean/);
		assert.equal(git(checkout, 'rev-parse', 'HEAD'), v2);
		git(checkout, 'checkout', '--', 'a');
		const ok = run(checkout, 'v0.3.0');
		assert.equal(ok.status, 0, ok.stderr);
	});

	it('ignores untracked files such as qa.env and still moves forward', () => {
		commit(origin, 'e');
		git(origin, 'tag', 'v0.4.0');
		const v4 = git(origin, 'rev-parse', 'HEAD');
		writeFileSync(join(checkout, 'qa.env'), 'SECRET=1');
		writeFileSync(join(checkout, '.env.bak'), 'SECRET=1');
		const r = run(checkout, 'v0.4.0');
		assert.equal(r.status, 0, r.stderr);
		assert.equal(git(checkout, 'rev-parse', 'HEAD'), v4);
	});
});

/** Writes files under dir, creating parents. Runs as the test user, readable by all. */
function write(dir, files) {
	for (const [path, content] of Object.entries(files)) {
		const parts = path.split('/').slice(0, -1);
		for (let i = 1; i <= parts.length; i++) {
			const parent = join(dir, ...parts.slice(0, i));
			if (mkdirSync(parent, { recursive: true }) && unprivileged.uid) {
				chownSync(parent, unprivileged.uid, unprivileged.gid);
			}
		}
		writeFileSync(join(dir, path), content);
	}
}

/** A checkout on v1.0.0 of `first`, with v2.0.0 (after `change`) on its origin. */
function release(first, change) {
	const base = tempBase();
	const origin = join(base, 'origin');
	const checkout = join(base, 'checkout');
	git(base, 'init', '-b', 'main', origin);
	const tag = (name) => {
		git(origin, 'add', '-A');
		git(origin, 'commit', '-m', name);
		git(origin, 'tag', name);
		return git(origin, 'rev-parse', 'HEAD');
	};
	if (typeof first === 'function') first(origin);
	else write(origin, first);
	const v1 = tag('v1.0.0');
	git(base, 'clone', origin, checkout);
	git(checkout, 'checkout', '--detach', v1);
	change(origin);
	const v2 = tag('v2.0.0');
	return { checkout, v1, v2 };
}

/** Runs the update while `dir` has `mode`, then restores it. */
function runWithMode(checkout, dir, mode, cwd = checkout) {
	const path = join(checkout, dir);
	chmodSync(path, mode);
	try {
		return spawnSync(join(dirname(checkout), 'update.sh'), ['v2.0.0'], {
			cwd,
			encoding: 'utf8',
			env: { ...gitEnv, HOME: dirname(checkout) },
			...unprivileged,
		});
	} finally {
		chmodSync(path, 0o755);
	}
}

/** Refused before the move: HEAD and the tree are as they were, and each path is named. */
function assertRefused(r, { checkout, v1 }, paths) {
	assert.equal(r.status, 1, r.stdout + r.stderr);
	assert.match(r.stderr, /nothing was changed/);
	for (const path of paths) assert.ok(r.stderr.split('\n').includes(`  ${path}`), r.stderr);
	assert.equal(git(checkout, 'rev-parse', 'HEAD'), v1);
	assert.equal(git(checkout, 'status', '--porcelain', '--untracked-files=no'), '');
	assert.doesNotMatch(r.stdout, /old:|new:/);
}

describe('NEWS-525 VPS checkout refuses before moving when a folder cannot be written', () => {
	it('names every changed path in an unwritable folder and leaves HEAD alone', () => {
		const repo = release({ 'locked/a': '1', 'locked/b é c': '1', top: '1' }, (origin) =>
			write(origin, { 'locked/a': '2', 'locked/b é c': '2', top: '2' }),
		);
		const r = runWithMode(repo.checkout, 'locked', 0o555);
		assertRefused(r, repo, ['locked/a', 'locked/b é c']);
		assert.ok(!r.stderr.split('\n').includes('  top'), r.stderr);
	});

	it('checks the old end of a rename', () => {
		const repo = release({ 'locked/old': 'same content', 'open/keep': '1' }, (origin) =>
			git(origin, 'mv', 'locked/old', 'open/new'),
		);
		assertRefused(runWithMode(repo.checkout, 'locked', 0o555), repo, ['locked/old']);
	});

	it('checks the nearest existing parent of a new folder', () => {
		const repo = release({ 'parent/keep': '1' }, (origin) =>
			write(origin, { 'parent/new/deeper/f': '1' }),
		);
		assertRefused(runWithMode(repo.checkout, 'parent', 0o555), repo, ['parent/new/deeper/f']);
	});

	it('needs search permission on the folder, not only write', () => {
		const repo = release({ a: '1' }, (origin) => write(origin, { 'empty/f': '1' }));
		write(repo.checkout, { 'empty/untracked': '' });
		rmSync(join(repo.checkout, 'empty/untracked'));
		assertRefused(runWithMode(repo.checkout, 'empty', 0o666), repo, ['empty/f']);
	});

	it('checks from the checkout root when run in a subfolder', () => {
		const repo = release({ 'locked/a': '1', 'sub/keep': '1' }, (origin) =>
			write(origin, { 'locked/a': '2' }),
		);
		const r = runWithMode(repo.checkout, 'locked', 0o555, join(repo.checkout, 'sub'));
		assertRefused(r, repo, ['locked/a']);
	});

	it('adds a new folder under a writable parent', () => {
		const repo = release({ a: '1' }, (origin) => write(origin, { 'new/deeper/f': '1' }));
		const r = run(repo.checkout, 'v2.0.0');
		assert.equal(r.status, 0, r.stderr);
		assert.equal(git(repo.checkout, 'rev-parse', 'HEAD'), repo.v2);
	});

	it('still updates a read-only file in a writable folder', () => {
		const repo = release({ 'dir/a': '1' }, (origin) => write(origin, { 'dir/a': '2' }));
		chmodSync(join(repo.checkout, 'dir/a'), 0o444);
		const r = run(repo.checkout, 'v2.0.0');
		assert.equal(r.status, 0, r.stderr);
		assert.equal(git(repo.checkout, 'rev-parse', 'HEAD'), repo.v2);
		assert.equal(git(repo.checkout, 'status', '--porcelain', '--untracked-files=no'), '');
	});
});

describe('NEWS-525 VPS checkout and the list of changed paths', () => {
	it('looks at the folder that holds a link, not at where the link goes', () => {
		const locked = tempBase();
		mkdirSync(join(locked, 'target'));
		chmodSync(join(locked, 'target'), 0o555);
		const { checkout, v2 } = release(
			(origin) => symlinkSync(join(locked, 'target'), join(origin, 'x')),
			(origin) => {
				git(origin, 'rm', '-q', 'x');
				write(origin, { 'x/f': '1' });
			},
		);
		const r = run(checkout, 'v2.0.0');
		assert.equal(r.status, 0, r.stderr);
		assert.equal(git(checkout, 'rev-parse', 'HEAD'), v2);
	});

	it('refuses, and moves nothing, when the changed files cannot be listed', () => {
		const { checkout, v1 } = release({ a: '1' }, (origin) => write(origin, { b: '1' }));
		// A git that fails only on `git diff`, found first on PATH.
		const bin = join(dirname(checkout), 'bin');
		mkdirSync(bin);
		const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8', ...unprivileged }).stdout.trim();
		writeFileSync(join(bin, 'git'), `#!/bin/sh\n[ "$1" = diff ] && exit 128\nexec "${real}" "$@"\n`);
		chmodSync(join(bin, 'git'), 0o755);
		const r = run(checkout, 'v2.0.0', { PATH: `${bin}:${process.env.PATH}` });
		assert.equal(r.status, 1, r.stdout + r.stderr);
		assert.match(r.stderr, /cannot list the files v2\.0\.0 changes; nothing was changed/);
		assert.equal(git(checkout, 'rev-parse', 'HEAD'), v1);
	});
});

describe('NEWS-525 VPS checkout verifies the move afterwards', () => {
	/** A post-checkout hook makes the checkout go wrong for any user. */
	function hook(checkout, body) {
		const path = join(checkout, '.git/hooks/post-checkout');
		writeFileSync(path, `#!/bin/sh\n${body}\n`);
		chmodSync(path, 0o755);
	}

	function assertStopped(r) {
		assert.equal(r.status, 1, r.stdout + r.stderr);
		assert.match(r.stderr, /HEAD may have moved; stop the deploy/);
		assert.doesNotMatch(r.stdout, /old:|new:|already at/);
	}

	const changed = () => release({ a: '1' }, (origin) => write(origin, { b: '1' }));

	it('fails and names the file when a tracked file is left modified', () => {
		const { checkout } = changed();
		hook(checkout, 'echo edit >> a');
		const r = run(checkout, 'v2.0.0');
		assertStopped(r);
		assert.match(r.stderr, /^ M a$/m);
	});

	it('still reports when git checkout itself fails', () => {
		const { checkout } = changed();
		hook(checkout, 'echo edit >> a\nexit 3');
		const r = run(checkout, 'v2.0.0');
		assertStopped(r);
		assert.match(r.stderr, /^ M a$/m);
	});

	it('fails when git checkout fails and leaves a clean tree', () => {
		const { checkout } = changed();
		hook(checkout, 'exit 3');
		assertStopped(run(checkout, 'v2.0.0'));
	});

	it('fails when HEAD is not on the tag', () => {
		const { checkout, v1 } = changed();
		hook(checkout, `git reset -q --hard ${v1}`);
		const r = run(checkout, 'v2.0.0');
		assertStopped(r);
		assert.match(r.stderr, new RegExp(`HEAD is ${v1}`));
	});

	it('checks a rerun on the same tag too', () => {
		const { checkout } = changed();
		assert.equal(run(checkout, 'v2.0.0').status, 0);
		hook(checkout, 'echo edit >> a');
		const r = run(checkout, 'v2.0.0');
		assertStopped(r);
		assert.match(r.stderr, /^ M a$/m);
	});
});
