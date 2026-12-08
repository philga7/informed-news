import { cleanup, render, screen } from '@testing-library/svelte';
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
