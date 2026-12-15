import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
	buildDecisionsIndex,
	collect,
	foldFragments,
	parseDecisionFile,
	parseFragment,
} from '../scripts/collect-whats-new.mjs';

const WHATS_NEW = `# What's new

Intro line.

## 2026-12-15

- Newer thing (NEWS-2).

## 2026-12-13

- Older thing.
`;

describe('NEWS-425 parseFragment', () => {
	it('reads the key from the file name, the date from the first line, and the body', () => {
		const f = parseFragment('NEWS-430.md', 'date: 2026-12-16\n\n- A reader-facing line.\n');
		assert.deepEqual(f, { key: 'NEWS-430', date: '2026-12-16', body: '- A reader-facing line.' });
	});

	it('rejects a missing or malformed date, an empty body, and a bad file name', () => {
		assert.throws(() => parseFragment('NEWS-1.md', '- no date'), /date/);
		assert.throws(() => parseFragment('NEWS-1.md', 'date: 12-16-2026\n\n- x'), /date/);
		assert.throws(() => parseFragment('NEWS-1.md', 'date: 2026-12-16\n\n'), /body/);
		assert.throws(() => parseFragment('notes.md', 'date: 2026-12-16\n\n- x'), /name/);
	});

	it('accepts a body that only mentions the phrase in a longer sentence', () => {
		assert.doesNotThrow(() =>
			parseFragment('NEWS-1.md', 'date: 2026-12-16\n\n- Pages no longer show "No user-visible change" notes.\n'),
		);
	});

	it('rejects a "No user-visible change" fragment: such a PR adds no fragment', () => {
		assert.throws(
			() => parseFragment('NEWS-1.md', 'date: 2026-12-16\n\n**No user-visible change.**\n'),
			/No user-visible change/,
		);
	});
});

describe('NEWS-425 foldFragments', () => {
	it('adds a new dated section in date order, newest first', () => {
		const out = foldFragments(WHATS_NEW, [{ key: 'NEWS-9', date: '2026-12-14', body: '- Middle.' }]);
		const dates = [...out.matchAll(/^## (\S+)$/gm)].map((m) => m[1]);
		assert.deepEqual(dates, ['2026-12-15', '2026-12-14', '2026-12-13']);
		assert.match(out, /## 2026-12-14\n\n- Middle\.\n\n## 2026-12-13/);
	});

	it('puts a newer date above everything and an older date at the end', () => {
		const out = foldFragments(WHATS_NEW, [
			{ key: 'NEWS-8', date: '2026-12-20', body: '- Future.' },
			{ key: 'NEWS-7', date: '2026-12-01', body: '- Past.' },
		]);
		const dates = [...out.matchAll(/^## (\S+)$/gm)].map((m) => m[1]);
		assert.deepEqual(dates, ['2026-12-20', '2026-12-15', '2026-12-13', '2026-12-01']);
		assert.ok(out.startsWith("# What's new\n\nIntro line.\n\n## 2026-12-20"));
		assert.ok(out.endsWith('- Past.\n'));
	});

	it('puts several fragments of one day into one section, newest key first, above the old lines', () => {
		const out = foldFragments(WHATS_NEW, [
			{ key: 'NEWS-3', date: '2026-12-15', body: '- Three.' },
			{ key: 'NEWS-10', date: '2026-12-15', body: '- Ten.' },
		]);
		assert.equal(out.match(/^## 2026-12-15$/gm).length, 1);
		const section = out.split(/^## /m).find((s) => s.startsWith('2026-12-15'));
		assert.ok(section.indexOf('- Ten.') < section.indexOf('- Three.'));
		assert.ok(section.indexOf('- Three.') < section.indexOf('- Newer thing'));
	});

	it('joins bullets onto existing bullets without a blank line, and a paragraph with one', () => {
		const bullets = foldFragments(WHATS_NEW, [{ key: 'NEWS-4', date: '2026-12-15', body: '- Four.' }]);
		assert.match(bullets, /## 2026-12-15\n\n- Four\.\n- Newer thing/);
		const para = foldFragments(WHATS_NEW, [{ key: 'NEWS-4', date: '2026-12-15', body: '**Four** is new.' }]);
		assert.match(para, /## 2026-12-15\n\n\*\*Four\*\* is new\.\n\n- Newer thing/);
	});

	it('folds into an existing but empty date section', () => {
		const empty = "# What's new\n\n## 2026-12-15\n\n## 2026-12-13\n\n- Old.\n";
		const out = foldFragments(empty, [{ key: 'NEWS-4', date: '2026-12-15', body: '- Four.' }]);
		assert.equal(out, "# What's new\n\n## 2026-12-15\n\n- Four.\n\n## 2026-12-13\n\n- Old.\n");
	});

	it('returns the text unchanged for no fragments', () => {
		assert.equal(foldFragments(WHATS_NEW, []), WHATS_NEW);
	});
});

describe('NEWS-425 decisions index', () => {
	const START = '<!-- decisions-index:start -->';
	const END = '<!-- decisions-index:end -->';
	const base = `# Decisions\n\nIntro.\n\n${START}\n${END}\n\n## 2026-12-14 — Old (NEWS-1)\n`;

	it('parses the title from the first heading', () => {
		const d = parseDecisionFile('2026-12-16-thing.md', '# Thing is decided (NEWS-5)\n\n**Decision:** x\n');
		assert.deepEqual(d, { file: '2026-12-16-thing.md', date: '2026-12-16', title: 'Thing is decided (NEWS-5)' });
	});

	it('rejects a bad name or a missing heading', () => {
		assert.throws(() => parseDecisionFile('thing.md', '# T'), /name/);
		assert.throws(() => parseDecisionFile('2026-12-16-thing.md', 'no heading'), /heading/);
		assert.throws(() => parseDecisionFile('2026-12-16-thing.md', 'Intro\n# Thing (NEWS-5)'), /first line/);
		assert.throws(() => parseDecisionFile('2026-12-16-thing.md', '# Thing without a key'), /ticket key/);
		assert.doesNotThrow(() => parseDecisionFile('2026-12-16-thing.md', '# Thing (NEWS-5, NEWS-6)\n'));
	});

	it('writes the index between the markers, newest first, and is stable on a second run', () => {
		const files = [
			{ file: '2026-12-15-a.md', date: '2026-12-15', title: 'A' },
			{ file: '2026-12-16-b.md', date: '2026-12-16', title: 'B' },
		];
		const once = buildDecisionsIndex(base, files);
		assert.match(once, new RegExp(`${START}\\n- 2026-12-16 — \\[B\\]\\(decisions/2026-12-16-b\\.md\\)\\n- 2026-12-15 — \\[A\\]\\(decisions/2026-12-15-a\\.md\\)\\n${END}`));
		assert.ok(once.endsWith('## 2026-12-14 — Old (NEWS-1)\n'));
		assert.equal(buildDecisionsIndex(once, files), once);
	});

	it('throws when the markers are missing', () => {
		assert.throws(() => buildDecisionsIndex('# Decisions\n', []), /marker/);
	});
});

describe('NEWS-425 collect (files on disk)', () => {
	function tmpRoot() {
		const root = mkdtempSync(join(tmpdir(), 'collect-'));
		mkdirSync(join(root, 'docs/whats-new.d'), { recursive: true });
		mkdirSync(join(root, 'docs/decisions'), { recursive: true });
		writeFileSync(join(root, 'docs/WHATS_NEW.md'), WHATS_NEW);
		writeFileSync(
			join(root, 'docs/DECISIONS.md'),
			'# Decisions\n\n<!-- decisions-index:start -->\n<!-- decisions-index:end -->\n\n## 2026-12-14 — Old\n',
		);
		return root;
	}

	it('with an empty folder changes nothing', () => {
		const root = tmpRoot();
		try {
			const result = collect(root);
			assert.equal(result.folded, 0);
			assert.equal(readFileSync(join(root, 'docs/WHATS_NEW.md'), 'utf8'), WHATS_NEW);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('leaves the tree untouched when a decision file is bad', () => {
		const root = tmpRoot();
		try {
			writeFileSync(join(root, 'docs/whats-new.d/NEWS-5.md'), 'date: 2026-12-16\n\n- Five.\n');
			writeFileSync(join(root, 'docs/decisions/2026-12-16-bad.md'), 'no heading here\n');
			assert.throws(() => collect(root), /heading/);
			assert.equal(readFileSync(join(root, 'docs/WHATS_NEW.md'), 'utf8'), WHATS_NEW);
			assert.deepEqual(readdirSync(join(root, 'docs/whats-new.d')), ['NEWS-5.md']);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('folds fragments, deletes them, ignores README.md, and indexes decisions', () => {
		const root = tmpRoot();
		try {
			writeFileSync(join(root, 'docs/whats-new.d/NEWS-5.md'), 'date: 2026-12-16\n\n- Five.\n');
			writeFileSync(join(root, 'docs/whats-new.d/README.md'), 'About this folder.\n');
			writeFileSync(join(root, 'docs/decisions/2026-12-16-five.md'), '# Five decided (NEWS-5)\n');
			const result = collect(root);
			assert.equal(result.folded, 1);
			assert.deepEqual(readdirSync(join(root, 'docs/whats-new.d')), ['README.md']);
			assert.match(readFileSync(join(root, 'docs/WHATS_NEW.md'), 'utf8'), /## 2026-12-16\n\n- Five\./);
			assert.match(readFileSync(join(root, 'docs/DECISIONS.md'), 'utf8'), /\[Five decided \(NEWS-5\)\]\(decisions\/2026-12-16-five\.md\)/);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe('NEWS-425 two changes merge in either order with no conflict', () => {
	it('two branches that each add a fragment and a decision merge cleanly', () => {
		const dir = mkdtempSync(join(tmpdir(), 'merge-'));
		const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe' }).toString();
		try {
			git('init', '-q', '-b', 'main');
			mkdirSync(join(dir, 'docs/whats-new.d'), { recursive: true });
			mkdirSync(join(dir, 'docs/decisions'), { recursive: true });
			writeFileSync(join(dir, 'docs/WHATS_NEW.md'), WHATS_NEW);
			writeFileSync(join(dir, 'docs/whats-new.d/README.md'), 'About.\n');
			writeFileSync(join(dir, 'docs/decisions/README.md'), 'About.\n');
			git('add', '-A');
			git('commit', '-q', '-m', 'base');
			for (const [n, branch] of [['1', 'a'], ['2', 'b']]) {
				git('checkout', '-q', '-b', branch, 'main');
				writeFileSync(join(dir, `docs/whats-new.d/NEWS-${n}.md`), `date: 2026-12-16\n\n- Change ${n}.\n`);
				writeFileSync(join(dir, `docs/decisions/2026-12-16-change-${n}.md`), `# Change ${n}\n`);
				git('add', '-A');
				git('commit', '-q', '-m', `change ${n}`);
			}
			for (const order of [['a', 'b'], ['b', 'a']]) {
				git('checkout', '-q', '-B', `main-${order.join('')}`, 'main');
				for (const branch of order) git('merge', '-q', '--no-edit', branch);
				assert.equal(readdirSync(join(dir, 'docs/whats-new.d')).length, 3, order.join());
				assert.equal(readdirSync(join(dir, 'docs/decisions')).length, 3, order.join());
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
