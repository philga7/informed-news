import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { ENTRY_LABELS, entryLabelChip, entryLabelRestsOn } from '$lib/dashboard/entryLabels';
import { REPORT_ADDRESS } from '$lib/dashboard/reportLink';
import HowItWorksPage from './HowItWorksPage.svelte';

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;

beforeEach(() => {
	active = installBriefFetchMock(() => jsonResponse(401, { ok: false }));
});
afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
});

describe('How this works (NEWS-457, Methodology drawing)', () => {
	it('has every label row with its id, chip and "Rests on" line', () => {
		const { container } = render(HowItWorksPage);
		for (const label of ENTRY_LABELS) {
			const row = container.querySelector(`#label-${label}`);
			expect(row, `#label-${label}`).not.toBeNull();
			expect(row!.textContent).toContain(entryLabelChip(label).text);
			expect(row!.textContent).toContain(`Rests on: ${entryLabelRestsOn(label)}`);
		}
		expect(container.querySelectorAll('[id^="label-"]')).toHaveLength(ENTRY_LABELS.length);
	});

	it('has the sections, without "Other kinds of evidence"', () => {
		const { container } = render(HowItWorksPage);
		expect(screen.getByRole('heading', { level: 1, name: 'How this works' })).toBeVisible();
		for (const id of ['labels', 'writers', 'sources', 'fix', 'wrong', 'report']) {
			expect(container.querySelector(`#${id}`), id).not.toBeNull();
		}
		expect(container.querySelector('#kinds')).toBeNull();
		expect(screen.queryByText(/Other kinds of evidence/)).not.toBeInTheDocument();
		const nav = screen.getByRole('navigation', { name: 'On this page' });
		const links = Array.from(nav.querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')]);
		expect(links).toEqual([
			['How labels are set', '#labels'],
			['Who writes the entries', '#writers'],
			['How sources are listed', '#sources'],
			['Corrections and removals', '#fix'],
			['Where it can be wrong', '#wrong'],
			['Report an error', '#report'],
		]);
	});

	it('says stories and a shared curated catalog, with no situations and no private stories', () => {
		const { container } = render(HowItWorksPage);
		expect(container.textContent).toMatch(/long-running stories/);
		expect(container.querySelector('#writers')!.textContent).toMatch(/one shared, curated catalog/);
		expect(container.textContent).not.toMatch(/situation/i);
		expect(container.textContent).not.toMatch(/private stor/i);
	});

	it('tells Artifacts (primary records) from Sources (news reporting)', () => {
		const { container } = render(HowItWorksPage);
		const text = container.querySelector('#sources')!.textContent!.replace(/\s+/g, ' ');
		expect(text).toMatch(
			/Artifacts are primary records: court filings, rulings, executive orders, statutes, official reports, datasets, transcripts and other official documents\./,
		);
		expect(text).toMatch(/Sources are secondary: news reporting/);
		expect(text).toMatch(/lists its artifacts in a box of their own/);
	});

	it('names the report address as a mailto', () => {
		render(HowItWorksPage);
		const link = screen.getByRole('link', { name: `Email ${REPORT_ADDRESS}` });
		expect(link).toHaveAttribute('href', `mailto:${REPORT_ADDRESS}`);
	});

	it('is open signed out: it reads no data to show the copy', () => {
		render(HowItWorksPage);
		expect(screen.getByText(/Entries are never rewritten\./)).toBeVisible();
	});
});
