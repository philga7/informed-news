/**
 * The eight stored entry labels. The chip words and the tone are UI-only.
 * The middle dot is U+00B7.
 */

export const ENTRY_LABELS = [
	'official_ruling',
	'official',
	'on_record',
	'reported',
	'working',
	'single_outlet',
	'claim_no_new_evidence',
	'claim_no_evidence_shown',
] as const;

export type EntryLabel = (typeof ENTRY_LABELS)[number];

export type EntryLabelTone = 'green' | 'neutral' | 'amber';

export function isEntryLabel(value: unknown): value is EntryLabel {
	return typeof value === 'string' && (ENTRY_LABELS as readonly string[]).includes(value);
}

export function entryLabelChip(label: EntryLabel): { text: string; tone: EntryLabelTone } {
	switch (label) {
		case 'official_ruling':
			return { text: 'OFFICIAL RULING', tone: 'green' };
		case 'official':
			return { text: 'OFFICIAL', tone: 'green' };
		case 'on_record':
			return { text: 'ON RECORD', tone: 'green' };
		case 'reported':
			return { text: 'REPORTED', tone: 'neutral' };
		case 'working':
			return { text: 'WORKING', tone: 'amber' };
		case 'single_outlet':
			return { text: 'SINGLE OUTLET', tone: 'amber' };
		case 'claim_no_new_evidence':
			return { text: 'CLAIM \u00B7 NO NEW EVIDENCE', tone: 'amber' };
		case 'claim_no_evidence_shown':
			return { text: 'CLAIM \u00B7 NO EVIDENCE SHOWN', tone: 'amber' };
		default: {
			const unexpected: never = label;
			return unexpected;
		}
	}
}
