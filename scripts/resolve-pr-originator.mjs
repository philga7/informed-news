import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// CI/CD pilot (Dec 19, 2026): every PR carries exactly one originator label, so listeners never
// guess who owns it. CLAUDE.md "Originator and gates (pilot)".
export const ORIGINATOR_LABELS = ['builder-claude', 'builder-grok', 'phil'];

const PREFIXES = [
	['claude/', 'builder-claude'],
	['grok/', 'builder-grok'],
	['phil/', 'phil'],
];
const CLAUDE = /(^|[^a-z])claude([^a-z]|$)/i;
// cursor[bot] exactly, or a login ending in grok / grokbot (e.g. InformedGrokBot). Not any login
// that merely contains the letters. Pin the real Grok login here once it has its own account.
const GROK_ACTOR = /^cursor\[bot\]$|(^|[^a-z])grok(-?bot)?(\[bot\])?$|[a-z]grok-?bot(\[bot\])?$/i;

/**
 * Returns `{ label, skip, reason }`. `skip` is true when an originator label is already set.
 * `label` is null when the PR is already labelled or nothing matches (never a guess).
 */
export function resolveOriginator({ labels = [], branch = '', actor = '', headAuthor = '', commitAuthors = [] }) {
	const set = labels.find((l) => ORIGINATOR_LABELS.includes(l));
	if (set) return { label: null, skip: true, reason: `already labelled ${set}` };

	for (const [prefix, label] of PREFIXES) {
		if (branch.startsWith(prefix)) return { label, skip: false, reason: `branch prefix ${prefix}` };
	}
	if (actor === 'claude[bot]') return { label: 'builder-claude', skip: false, reason: 'claude[bot] actor' };
	// A Cursor or Grok actor wins over a commit author, so a cherry-picked Claude commit on a Grok
	// PR still reads as Grok's.
	if (GROK_ACTOR.test(actor)) return { label: 'builder-grok', skip: false, reason: 'Cursor/Grok actor' };
	if (CLAUDE.test(headAuthor)) return { label: 'builder-claude', skip: false, reason: 'head commit by Claude' };
	if (actor === 'philga7') {
		if (commitAuthors.some((a) => CLAUDE.test(a))) {
			return { label: 'builder-claude', skip: false, reason: 'philga7 PR with Claude commits' };
		}
		return { label: 'phil', skip: false, reason: 'philga7 without Claude commits' };
	}
	return { label: null, skip: false, reason: `no rule matches actor ${actor || '(none)'}` };
}

function parseLabels(raw) {
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.map(String) : [];
	} catch {
		return raw.split(',').map((s) => s.trim()).filter(Boolean);
	}
}

function isMain() {
	return process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
}

if (isMain()) {
	const env = process.env;
	const result = resolveOriginator({
		labels: parseLabels(env.PR_LABELS),
		branch: env.PR_BRANCH ?? '',
		actor: env.PR_ACTOR ?? '',
		headAuthor: env.HEAD_AUTHOR ?? '',
		commitAuthors: (env.COMMIT_AUTHORS ?? '').split('\n').filter(Boolean),
	});
	process.stderr.write(`${result.reason}\n`);
	if (result.label) process.stdout.write(`${result.label}\n`);
}
