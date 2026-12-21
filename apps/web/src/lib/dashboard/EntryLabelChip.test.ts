import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import EntryLabelChip from './EntryLabelChip.svelte';
import { ENTRY_LABELS, entryLabelChip } from './entryLabels';

afterEach(() => cleanup());

describe('EntryLabelChip', () => {
	it.each(ENTRY_LABELS)('draws the words and tone for %s', (label) => {
		const expected = entryLabelChip(label);
		render(EntryLabelChip, { label });
		const chip = screen.getByText(expected.text);
		expect(chip.tagName).toBe('SPAN');
		expect(chip).toHaveClass('entry-label-chip');
		expect(chip).toHaveAttribute('data-tone', expected.tone);
	});

	it('uses the middle dot in the claim labels', () => {
		render(EntryLabelChip, { label: 'claim_no_new_evidence' });
		expect(screen.getByText('CLAIM \u00B7 NO NEW EVIDENCE')).toHaveAttribute('data-tone', 'amber');
	});
});
