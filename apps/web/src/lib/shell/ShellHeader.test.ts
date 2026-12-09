import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import ShellHeader from './ShellHeader.svelte';

afterEach(cleanup);

describe('ShellHeader brand (NEWS-366)', () => {
	it('links the informed-news name to the home page', () => {
		render(ShellHeader, { props: {} });
		const brand = screen.getByRole('link', { name: 'informed-news' });
		expect(brand).toHaveAttribute('href', '/');
	});

	it('keeps the bare <h1>Informed News</h1> that CI looks for', () => {
		render(ShellHeader, { props: {} });
		expect(document.querySelector('h1')?.textContent).toBe('Informed News');
		expect(document.querySelector('h1')?.querySelector('a')).toBeNull();
	});

	it('keeps a 44px tap target on a phone', () => {
		const source = readFileSync(join(import.meta.dirname, 'ShellHeader.svelte'), 'utf8');
		const phone = source.slice(source.indexOf('@media (max-width: 39.99rem)'));
		expect(phone).toMatch(/\.brand a\s*\{[^}]*min-height:\s*44px/);
	});
});
