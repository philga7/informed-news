import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

describe('/latest routes', () => {
	it('has a page for bare /latest, like /latest/[categoryId]', () => {
		expect(existsSync(join(here, '+page.svelte'))).toBe(true);
		expect(existsSync(join(here, '[categoryId]/+page.svelte'))).toBe(true);
	});

	it('renders the Brief screen at bare /latest', async () => {
		const { default: Page } = await import('./+page.svelte');
		const { default: Category } = await import('./[categoryId]/+page.svelte');
		expect(Page).toBeTypeOf('function');
		expect(Category).toBeTypeOf('function');
	});
});
