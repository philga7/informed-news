import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const workflows = join(fileURLToPath(new URL('.', import.meta.url)), '..', '.github', 'workflows');

/**
 * The first major of each action that runs on Node 24 (NEWS-440). An older major runs on Node 20,
 * which GitHub deprecated: its runs warn and are forced onto Node 24. Checked against each action's
 * action.yml (runs.using) on Dec 18, 2026.
 */
const FIRST_NODE24_MAJOR = {
	'actions/checkout': 5,
	'actions/setup-node': 5,
	'actions/upload-artifact': 6,
	'actions/cache': 5,
};

describe('NEWS-440 workflow actions run on Node 24', () => {
	it('no workflow uses a major of a known action that runs on Node 20', () => {
		const files = readdirSync(workflows).filter((f) => /\.ya?ml$/.test(f));
		assert.ok(files.length > 0);
		const old = [];
		for (const file of files) {
			const text = readFileSync(join(workflows, file), 'utf8');
			for (const m of text.matchAll(/uses:\s*([\w.-]+\/[\w.-]+)@v(\d+)\b/g)) {
				const first = FIRST_NODE24_MAJOR[m[1]];
				if (first !== undefined && Number(m[2]) < first) old.push(`${file}: ${m[1]}@v${m[2]} (needs v${first} or later)`);
			}
		}
		assert.deepEqual(old, []);
	});

	it('the review prompt names the what\'s-new fragment rule, not WHATS_NEW', () => {
		const text = readFileSync(join(workflows, 'claude-review.yml'), 'utf8');
		assert.doesNotMatch(text, /spec and WHATS_NEW/);
		assert.match(text, /docs\/whats-new\.d\//);
	});
});
