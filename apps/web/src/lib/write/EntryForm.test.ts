import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EntryForm from './EntryForm.svelte';
import { emptyEntryForm } from './writeForm';

/** NEWS-344 (PhoneWrite): the optional fields fold under "More" on a phone. */
describe('EntryForm optional fields', () => {
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	function more(): HTMLDetailsElement {
		const block = document.querySelector('[data-entry-more]');
		const fold = block?.closest('details');
		if (!(fold instanceof HTMLDetailsElement)) throw new Error('no More fold');
		return fold;
	}

	const phone = (matches: boolean) =>
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query.includes('max-width'), media: query }));

	it('are open on a wide screen', () => {
		phone(false);
		render(EntryForm, { props: { form: emptyEntryForm(new Date()), onSubmit: () => {} } });
		expect(more().open).toBe(true);
	});

	it('fold under More on a phone, and a correction opens them', async () => {
		phone(true);
		render(EntryForm, { props: { form: emptyEntryForm(new Date()), onSubmit: () => {} } });
		await vi.waitFor(() => expect(more().open).toBe(false));
		expect(screen.getByText('More: what changed, tags, sources').tagName).toBe('SUMMARY');
		cleanup();
		render(EntryForm, { props: { form: emptyEntryForm(new Date()), correcting: 'Old headline', onSubmit: () => {} } });
		await Promise.resolve();
		expect(more().open).toBe(true);
	});
});

/** NEWS-364: the closed More fold shows its ▾ at every width, like the story rail. */
describe('EntryForm More fold caret', () => {
	it('draws the ▾ on the closed fold outside the phone media query', () => {
		const source = readFileSync(join(import.meta.dirname, 'EntryForm.svelte'), 'utf8');
		const css = source.slice(source.indexOf('<style>'));
		// Drop every @media block (one nesting level) so only width-independent rules remain.
		const unconditional = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
		expect(unconditional).toMatch(/\.more-fold:not\(\[open\]\) > summary::after\s*\{[^}]*▾/);
	});

	it('defines the closed ▾ once: the phone block keeps only the open ▴', () => {
		const source = readFileSync(join(import.meta.dirname, 'EntryForm.svelte'), 'utf8');
		expect(source.match(/▾/g)).toHaveLength(1);
	});
});

/** NEWS-517: a correction lists the old entry's artifacts, and one can be left out. */
describe('EntryForm carried artifacts', () => {
	afterEach(cleanup);

	const withArtifacts = () => ({
		...emptyEntryForm(new Date()),
		artifacts: [
			{ id: 'b', title: 'Complaint (24-cv-1)' },
			{ id: 'a', title: 'Report' },
		],
	});
	const open = () => render(EntryForm, { props: { form: withArtifacts(), correcting: 'Old headline', onSubmit: () => {} } });

	it('lists them by title under ARTIFACTS, inside More and above the first source link', () => {
		open();
		const more = document.querySelector('[data-entry-more]') as HTMLElement;
		const heading = within(more).getByText('ARTIFACTS');
		const rows = within(within(more).getByRole('list', { name: 'ARTIFACTS' })).getAllByRole('listitem');
		expect(rows.map((row) => row.textContent?.replace('Remove', '').trim())).toEqual(['Complaint (24-cv-1)', 'Report']);
		const link = within(more).getByLabelText('SOURCE LINK');
		expect(heading.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('shows nothing for a form with no artifacts', () => {
		render(EntryForm, { props: { form: emptyEntryForm(new Date()), onSubmit: () => {} } });
		expect(screen.queryByText('ARTIFACTS')).toBeNull();
	});
});
