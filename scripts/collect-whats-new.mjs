#!/usr/bin/env node
// NEWS-425. One file per change for WHATS_NEW and DECISIONS.
//
// A pull request adds its own files and never edits the shared ones:
//   docs/whats-new.d/<KEY>.md           first line `date: YYYY-MM-DD`, then the reader-facing text
//   docs/decisions/YYYY-MM-DD-<slug>.md first line `# <title> (NEWS-<n>)`, then the decision
// A separate docs pull request, opened after a batch ships, runs `npm run docs:collect`. It folds the
// fragments into docs/WHATS_NEW.md under their dates (and deletes them), and regenerates the index
// between the markers in docs/DECISIONS.md. That collect pull request is the only writer of those two files.
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const INDEX_START = '<!-- decisions-index:start -->';
export const INDEX_END = '<!-- decisions-index:end -->';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FRAGMENT_NAME = /^(NEWS-\d+)(?:-[a-z0-9-]+)?\.md$/;
const DECISION_NAME = /^(\d{4}-\d{2}-\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

export function parseFragment(name, text) {
	const m = FRAGMENT_NAME.exec(name);
	if (!m) throw new Error(`${name}: bad file name, expected NEWS-<n>.md`);
	const lines = text.replace(/\r\n/g, '\n').split('\n');
	const first = /^date:\s*(\S+)\s*$/.exec(lines[0] ?? '');
	if (!first || !DATE.test(first[1])) throw new Error(`${name}: first line must be "date: YYYY-MM-DD"`);
	const body = lines.slice(1).join('\n').trim();
	if (!body) throw new Error(`${name}: empty body`);
	if (/^\W*no user-visible change\W*$/i.test(body)) {
		throw new Error(`${name}: a change with No user-visible change adds no fragment`);
	}
	return { key: m[1], date: first[1], body };
}

const isBullet = (line) => /^\s*[-*] /.test(line ?? '');
const lastLine = (s) => s.trimEnd().split('\n').pop();
const firstLine = (s) => s.trimStart().split('\n')[0];
const joinBlocks = (a, b) => (isBullet(lastLine(a)) && isBullet(firstLine(b)) ? '\n' : '\n\n');

function headings(text) {
	return [...text.matchAll(/^## (\d{4}-\d{2}-\d{2})[ \t]*$/gm)].map((m) => ({
		date: m[1],
		index: m.index,
		end: m.index + m[0].length,
	}));
}

const keyNumber = (key) => Number(key.split('-')[1]);

export function foldFragments(text, fragments) {
	if (fragments.length === 0) return text;
	const byDate = new Map();
	for (const f of fragments) byDate.set(f.date, [...(byDate.get(f.date) ?? []), f]);
	let out = text;
	for (const [date, group] of byDate) {
		const bodies = [...group].sort((a, b) => keyNumber(b.key) - keyNumber(a.key)).map((f) => f.body);
		const block = bodies.reduce((acc, b) => (acc === null ? b : acc + joinBlocks(acc, b) + b), null);
		const hs = headings(out);
		const same = hs.find((h) => h.date === date);
		if (same) {
			const rest = out.slice(same.end).replace(/^\n+/, '');
			const sep = rest.startsWith('## ') || rest === '' ? '\n\n' : joinBlocks(block, rest);
			out = `${out.slice(0, same.end)}\n\n${block}${sep}${rest}`;
			continue;
		}
		const older = hs.find((h) => h.date < date);
		if (older) {
			out = `${out.slice(0, older.index)}## ${date}\n\n${block}\n\n${out.slice(older.index)}`;
		} else {
			out = `${out.replace(/\n*$/, '\n')}\n## ${date}\n\n${block}\n`;
		}
	}
	return out;
}

export function parseDecisionFile(name, text) {
	const m = DECISION_NAME.exec(name);
	if (!m) throw new Error(`${name}: bad file name, expected YYYY-MM-DD-<slug>.md`);
	const first = text.replace(/\r\n/g, '\n').split('\n').find((l) => l.trim() !== '');
	const heading = /^# (.+?)\s*$/.exec(first ?? '');
	if (!heading) throw new Error(`${name}: the first line must be a "# title" heading`);
	if (!/\(NEWS-\d+(?:, NEWS-\d+)*\)$/.test(heading[1])) {
		throw new Error(`${name}: the heading must end with the ticket key, like (NEWS-123)`);
	}
	return { file: name, date: m[1], title: heading[1] };
}

export function buildDecisionsIndex(text, files) {
	const start = text.indexOf(INDEX_START);
	const end = text.indexOf(INDEX_END);
	if (start === -1 || end === -1 || end < start) {
		throw new Error(`DECISIONS.md is missing the ${INDEX_START} / ${INDEX_END} markers`);
	}
	const lines = [...files]
		.sort((a, b) => (a.date === b.date ? (a.file < b.file ? 1 : -1) : a.date < b.date ? 1 : -1))
		.map((f) => `- ${f.date} — [${f.title}](decisions/${f.file})`);
	const inner = lines.length ? `${lines.join('\n')}\n` : '';
	return `${text.slice(0, start)}${INDEX_START}\n${inner}${INDEX_END}${text.slice(end + INDEX_END.length)}`;
}

const markdownFiles = (dir) =>
	existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'README.md').sort() : [];

export function collect(root) {
	const fragDir = join(root, 'docs/whats-new.d');
	const decDir = join(root, 'docs/decisions');
	const whatsNewPath = join(root, 'docs/WHATS_NEW.md');
	const decisionsPath = join(root, 'docs/DECISIONS.md');

	// Parse and build everything first, so a bad file leaves the tree untouched.
	const fragNames = markdownFiles(fragDir);
	const fragments = fragNames.map((n) => parseFragment(n, readFileSync(join(fragDir, n), 'utf8')));
	const whatsNew = readFileSync(whatsNewPath, 'utf8');
	const nextWhatsNew = foldFragments(whatsNew, fragments);

	const decisions = markdownFiles(decDir).map((n) => parseDecisionFile(n, readFileSync(join(decDir, n), 'utf8')));
	const current = readFileSync(decisionsPath, 'utf8');
	const nextDecisions = buildDecisionsIndex(current, decisions);

	// Then write. DECISIONS first and WHATS_NEW last, right before the deletes: a failed DECISIONS write
	// leaves WHATS_NEW unchanged, so a re-run cannot fold the same fragments in twice. (A failure between
	// the WHATS_NEW write and the deletes is the one gap left: check `git diff` before re-running.)
	if (nextDecisions !== current) writeFileSync(decisionsPath, nextDecisions);
	if (nextWhatsNew !== whatsNew) writeFileSync(whatsNewPath, nextWhatsNew);
	for (const n of fragNames) unlinkSync(join(fragDir, n));
	return { folded: fragments.length, decisions: decisions.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
	const { folded, decisions } = collect(root);
	console.log(`Folded ${folded} what's-new fragment(s); indexed ${decisions} decision file(s).`);
}
