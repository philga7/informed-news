import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// jsdom does not apply component CSS, so these read each component's style block: the control
// needs a 44px min height inside the phone media query and none outside it (NEWS-369).
const root = join(import.meta.dirname, '..', '..');

const TARGETS: Array<{ name: string; file: string; selector: string }> = [
	{ name: 'Filtered scope buttons', file: 'routes/shell/filtered/+page.svelte', selector: '.scopes .pill' },
	{ name: 'story title link', file: 'lib/dashboard/DevelopingList.svelte', selector: '.title a' },
	{ name: 'NOW summary More/Less button', file: 'lib/dashboard/NowSummary.svelte', selector: '.toggle' },
	{ name: 'NOW summary Open story link', file: 'lib/dashboard/NowSummary.svelte', selector: '.open' },
	{ name: 'story brief fold row', file: 'lib/dashboard/StoryBrief.svelte', selector: 'button' },
	{ name: 'story brief entry and Report links', file: 'lib/dashboard/StoryBrief.svelte', selector: 'a' },
	{ name: 'story page Write link', file: 'lib/dashboard/StoryTimeline.svelte', selector: '.write-link' },
	{ name: 'story rail artifact link', file: 'lib/dashboard/StoryArtifactsPanel.svelte', selector: 'a.title' },
	{ name: 'Sources story link', file: 'lib/sources/SourcesPage.svelte', selector: '.article-story a' },
];

function styleOf(file: string): string {
	const source = readFileSync(join(root, file), 'utf8');
	return source.slice(source.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Splits CSS into top-level pieces: plain rules and `@media` blocks with their inner CSS. */
function topLevel(css: string): Array<{ prelude: string; body: string }> {
	const pieces: Array<{ prelude: string; body: string }> = [];
	let depth = 0;
	let start = 0;
	let bodyStart = 0;
	for (let i = 0; i < css.length; i += 1) {
		if (css[i] === '{') {
			if (depth === 0) bodyStart = i + 1;
			depth += 1;
		} else if (css[i] === '}') {
			depth -= 1;
			if (depth === 0) {
				pieces.push({ prelude: css.slice(start, bodyStart - 1).trim(), body: css.slice(bodyStart, i) });
				start = i + 1;
			}
		}
	}
	return pieces;
}

function rulesIn(css: string): Array<{ selectors: string[]; body: string }> {
	return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
		selectors: selector.split(',').map((part) => part.trim().replace(/\s+/g, ' ')),
		body,
	}));
}

const PHONE = /^@media\s*\(\s*max-width:\s*(39\.99rem|640px)\s*\)$/;

describe('phone tap targets are 44px (NEWS-369)', () => {
	for (const { name, file, selector } of TARGETS) {
		it(`${name} has min-height 44px on a phone only`, () => {
			const pieces = topLevel(styleOf(file));
			const has44 = (rules: ReturnType<typeof rulesIn>): boolean =>
				rules.some((rule) => rule.selectors.includes(selector) && /min-height:\s*44px/.test(rule.body));
			const phone = pieces.filter((piece) => PHONE.test(piece.prelude));
			expect(phone.some((piece) => has44(rulesIn(piece.body)))).toBe(true);
			const desktop = pieces.filter((piece) => !piece.prelude.startsWith('@'));
			expect(has44(desktop.flatMap((piece) => rulesIn(`${piece.prelude} {${piece.body}}`)))).toBe(false);
		});
	}
});
