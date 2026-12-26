import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * NEWS-508: NOW summaries fold to 3 lines with More / Less in What's moving and on Stories. Unit
 * tests cover the behavior; jsdom has no layout, so the real line count is checked here.
 */

const NOW = Date.now();
const LONG = 'Envoys met for a third day in Doha and left without a signed text, though both sides said the talks go on. '.repeat(9).trim();

const story = (id: string, nowSummary: string) => ({
	id,
	title: `Story ${id}`,
	role: 'hub',
	status: 'developing',
	nowSummary,
	latestEntryAt: new Date(NOW - 30 * 60_000).toISOString(),
	latestEntryPrecision: 'time',
	newCount: 2,
	readUpTo: null,
	categories: [],
	followState: 'follow',
	hubTitle: null,
	hubId: null,
	private: false,
});

const ROWS = [story('long', LONG), story('short', 'Talks resume in Doha.')];

async function serve(page: Page) {
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' } } }),
	);
	await page.route('**/api/dashboard', (route) =>
		route.fulfill({
			json: {
				ok: true,
				developing: ROWS,
				quiet: [],
				hidden: [],
				categories: [],
				trackers: { stories: [], weather: null },
				breaking: [],
				cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
			},
		}),
	);
	await page.route(/\/api\/stories(\?.*)?$/, (route) =>
		route.fulfill({ json: { ok: true, stories: ROWS, hidden: [], categories: [], closedCount: 0 } }),
	);
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true } }));
}

/** How many lines of text the summary box shows, from its height and line height. */
const lines = (text: Locator): Promise<number> =>
	text.evaluate((el) => {
		const range = document.createRange();
		range.selectNodeContents(el);
		const tops = new Set<number>();
		const box = el.getBoundingClientRect();
		// The NOW word is a smaller mono span, so only the summary's own text node is counted.
		const node = Array.from(el.childNodes).filter((child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim() !== '').pop();
		if (node) range.selectNodeContents(node);
		for (const rect of Array.from(range.getClientRects())) if (rect.top < box.bottom - 2) tops.add(Math.round(rect.top));
		return tops.size;
	});

const PLACES = [
	{ name: "What's moving", path: '/', row: (page: Page, id: string) => page.locator('[data-area="moving"]').getByRole('listitem').filter({ hasText: `Story ${id}` }) },
	{ name: 'Stories', path: '/shell/stories', row: (page: Page, id: string) => page.getByRole('article', { name: `Story ${id}` }) },
];

for (const place of PLACES) {
	for (const width of [1280, 390, 320]) {
		test(`${place.name} at ${width}px: a long NOW summary folds to 3 lines, More unfolds it (NEWS-508)`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await serve(page);
			await page.goto(place.path);
			const long = place.row(page, 'long');
			const text = long.locator('[data-now-text]');
			const more = long.getByRole('button', { name: 'More on Story long' });
			await expect(more).toHaveAttribute('aria-expanded', 'false');
			expect(await lines(text)).toBe(3);
			await expect(place.row(page, 'short').locator('[data-now-text]')).toBeVisible();
			await expect(place.row(page, 'short').getByRole('button', { name: /^More/ })).toHaveCount(0);

			await more.click();
			const less = long.getByRole('button', { name: 'Less on Story long' });
			await expect(less).toBeFocused();
			expect(await lines(text)).toBeGreaterThan(3);
			const open = long.getByRole('link', { name: 'Open story: Story long' });
			await expect(open).toHaveAttribute('href', '/shell/story/long');
			if (width < 640) {
				for (const target of [less, open]) expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
			}
			expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

			await less.click();
			expect(await lines(text)).toBe(3);
			await expect(open).toHaveCount(0);
		});
	}
}

for (const { word, over } of [
	{ word: 'NOW', over: { status: 'developing' } },
	{ word: 'FINAL', over: { status: 'closed', closedAt: '2026-12-13T12:00:00.000Z' } },
]) {
	for (const width of [1280, 390, 320]) {
		test(`story page at ${width}px: a long ${word} summary folds to 4 lines, More unfolds it`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await serve(page);
			await page.route('**/api/stories/*/timeline', (route) =>
				route.fulfill({
					json: {
						...{ ok: true, ...story('long', LONG), nowUpdatedAt: null, cadence: null, hasAccount: true },
						...{ lastOpenedAt: null, unchangedNote: null, earlierSummary: null, entries: [], ...over },
					},
				}),
			);
			await page.route('**/api/stories/*/rail', (route) => route.fulfill({ json: { ok: true, items: [] } }));
			await page.route('**/api/stories/*/read-marker', (route) => route.fulfill({ json: { ok: true } }));
			await page.goto('/shell/story/long');
			const text = page.locator('[data-now-text]');
			await expect(text).toContainText(word);
			const more = page.getByRole('button', { name: 'More on Story long' });
			await expect(more).toHaveAttribute('aria-expanded', 'false');
			expect(await lines(text)).toBe(4);

			await more.click();
			const less = page.getByRole('button', { name: 'Less on Story long' });
			await expect(less).toBeFocused();
			expect(await lines(text)).toBeGreaterThan(4);
			await expect(page.getByRole('link', { name: /^Open story/ })).toHaveCount(0);
			if (width < 640) expect((await less.boundingBox())?.height).toBeGreaterThanOrEqual(44);
			expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

			await less.click();
			expect(await lines(text)).toBe(4);
		});
	}
}
