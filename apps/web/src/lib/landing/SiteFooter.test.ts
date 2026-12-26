import { cleanup, render, screen } from '@testing-library/svelte';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import SiteFooter from './SiteFooter.svelte';

afterEach(cleanup);

describe('the site footer (NEWS-457)', () => {
	it('links How this works and Report an error, with the drawn line', () => {
		render(SiteFooter);
		expect(screen.getByRole('link', { name: 'How this works' })).toHaveAttribute('href', '/how-it-works');
		expect(screen.getByRole('link', { name: 'Report an error' })).toHaveAttribute('href', '/how-it-works#report');
		expect(
			screen.getByText('Entries are written by software agents and curated by one person. They can be wrong.'),
		).toBeVisible();
	});

	it('is in the root layout, so every page has it', () => {
		const layout = readFileSync(join(process.cwd(), 'src/routes/+layout.svelte'), 'utf8');
		expect(layout).toContain('<SiteFooter');
		// No page opts out of the layout: there is no +layout@ reset anywhere in the routes.
		const resets: string[] = [];
		const walk = (dir: string): void => {
			for (const name of readdirSync(dir)) {
				const full = join(dir, name);
				if (statSync(full).isDirectory()) walk(full);
				else if (/^\+(layout|page)@/.test(name)) resets.push(full);
			}
		};
		walk(join(process.cwd(), 'src/routes'));
		expect(resets).toEqual([]);
	});
});
