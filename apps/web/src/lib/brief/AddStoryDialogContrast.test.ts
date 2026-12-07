import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'BriefScreen.svelte'), 'utf8');

function luminance(hex: string): number {
	const n = parseInt(hex.slice(1), 16);
	const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

function ruleBody(selector: string): string {
	const match = source.match(new RegExp(`^\\t${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`, 'm'));
	expect(match, `${selector} rule exists`).not.toBeNull();
	return match![1];
}

describe('Add story dialog contrast (NEWS-349)', () => {
	it('sets its own text color so it does not inherit the shell light text', () => {
		const body = ruleBody('.dialog');
		const bg = body.match(/background:\s*(#[0-9a-fA-F]{6}|#fff)\b/)?.[1] ?? '';
		const color = body.match(/(?:^|[\s;])color:\s*(#[0-9a-fA-F]{6})/)?.[1];
		expect(color, '.dialog declares a hex color').toBeDefined();
		const bgHex = bg === '#fff' ? '#ffffff' : bg;
		expect(contrast(color!, bgHex)).toBeGreaterThanOrEqual(4.5);
	});
});
