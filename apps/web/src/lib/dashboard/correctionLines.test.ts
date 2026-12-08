import { describe, expect, it } from 'vitest';
import { correctionLines } from './StoryTimeline.svelte';

describe('correctionLines (NEWS-343)', () => {
	const entries = [
		{ id: 'fix', corrects: 'old', correctedBy: null },
		{ id: 'gone', removed: true as const, text: 'Removed on 2026-12-07: x' },
		{ id: 'old', headline: 'Old headline', corrects: null, correctedBy: 'fix' },
	] as never[];

	it('names what an entry corrects, and that a later entry corrects it', () => {
		expect(correctionLines({ corrects: 'old', correctedBy: null }, entries)).toEqual(['Corrects: Old headline']);
		expect(correctionLines({ corrects: null, correctedBy: 'fix' }, entries)).toEqual(['Corrected by a later entry']);
	});

	it('a removed or unknown target is "an earlier entry"; no fields, no lines', () => {
		expect(correctionLines({ corrects: 'gone' }, entries)).toEqual(['Corrects an earlier entry']);
		expect(correctionLines({ corrects: 'nope' }, entries)).toEqual(['Corrects an earlier entry']);
		expect(correctionLines({}, entries)).toEqual([]);
	});
});
