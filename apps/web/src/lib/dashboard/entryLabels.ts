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

/**
 * The "rests on" line for each label: the copy on the how-it-works page (Methodology
 * drawing), shown in a label chip's explainer (NEWS-461).
 */
export function entryLabelRestsOn(label: EntryLabel): string {
	switch (label) {
		case 'official_ruling':
			return 'a decision on the merits by a court, regulator or other body with the power to decide.';
		case 'official':
			return "an official body's own record: a statement, a filing, a published rule.";
		case 'on_record':
			return "a named person saying it on the record, or an official alleging it. It shows the statement was made, not that it's true.";
		case 'reported':
			return 'two or more independent outlets, each from its own reporting. Outlets running the same wire story count as one.';
		case 'single_outlet':
			return 'one outlet, not yet confirmed by anyone else.';
		case 'working':
			return "what's known so far about something still unfolding. Expect it to change.";
		case 'claim_no_new_evidence':
			return 'nothing new. A claim made before is repeated without new support.';
		case 'claim_no_evidence_shown':
			return 'nothing shown. A claim or rumour made without evidence.';
		default: {
			const unexpected: never = label;
			return unexpected;
		}
	}
}
