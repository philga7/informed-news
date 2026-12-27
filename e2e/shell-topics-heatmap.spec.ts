import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-386: the Topics heatmap on Home. Three tiles across at 1280 and two on a phone, 44px
 * targets, no sideways scroll, a tap opens the one "why shown" line, and the tiles landing
 * do not shift the page.
 */

const NOW = new Date('2026-12-12T15:00:00.000Z');

const dashboard = {
	ok: true,
	developing: [],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

const topics = [
	{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 9, filteredOut: 63, lastNewAt: null, keywords: ['Tehran', 'IRGC'] },
	{ topicId: 'israel', name: 'Israel politics', level: 'core', shown: 6, filteredOut: 41, lastNewAt: null, keywords: ['Knesset', 'Eisenkot', 'Netanyahu', 'CEC'] },
	{ topicId: 'tech', name: 'Tech & AI', level: 'watch', shown: 5, filteredOut: 22, lastNewAt: null, keywords: [] },
	{ topicId: 'us', name: 'US elections', level: 'core', shown: 4, filteredOut: 28, lastNewAt: null, keywords: [] },
	{ topicId: 'ukraine', name: 'Ukraine', level: 'core', shown: 2, filteredOut: 17, lastNewAt: null, keywords: [] },
	{ topicId: 'fed', name: 'Fed & rates', level: 'watch', shown: 0, filteredOut: 12, lastNewAt: '2026-12-08T12:00:00.000Z', keywords: [] },
	{ topicId: 'hidden', name: 'Secret topic', level: 'core', shown: 7, filteredOut: 3, lastNewAt: null, keywords: [] },
];

async function serve(page: Page, statesDelayMs = 0) {
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'r@example.com' } } }));
	await page.route('**/api/dashboard', (route) => route.fulfill({ json: dashboard }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true, signedIn: true, topics } }));
	await page.route('**/api/topic-states', async (route) => {
		if (statesDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, statesDelayMs));
		await route.fulfill({ json: { ok: true, states: [{ topicId: 'hidden', state: 'hide' }] } });
	});
}

const heatmap = (page: Page) => page.getByTestId('topics-heatmap');
const tiles = (page: Page) => heatmap(page).getByRole('list', { name: 'Topics' }).getByRole('listitem');

for (const width of [1280, 390, 375, 320]) {
	test(`Topics heatmap at ${width}px: columns, 44px targets, no sideways scroll (NEWS-386)`, async ({ page }) => {
		await page.clock.install({ time: NOW });
		await page.setViewportSize({ width, height: 900 });
		await serve(page);
		await page.goto('/');
		await expect(tiles(page)).toHaveCount(6);
		await expect(heatmap(page)).not.toContainText('Secret topic');

		const xs = new Set<number>();
		for (const tile of await tiles(page).all()) {
			const box = (await tile.boundingBox())!;
			xs.add(Math.round(box.x));
			expect(box.height).toBeGreaterThanOrEqual(44);
			const go = (await tile.getByRole('link').boundingBox())!;
			expect(go.width).toBeGreaterThanOrEqual(44);
			expect(go.height).toBeGreaterThanOrEqual(44);
		}
		expect(xs.size).toBe(width >= 640 ? 3 : 2);
		const all = (await heatmap(page).getByRole('link', { name: 'All topics ›' }).boundingBox())!;
		if (width < 640) expect(all.height).toBeGreaterThanOrEqual(44);

		await tiles(page).nth(1).getByRole('button').click();
		await expect(heatmap(page).getByTestId('topics-why')).toContainText('Israel politics · 6 shown · 41 filtered out · why shown');
		await tiles(page).nth(1).getByRole('button').click();
		await expect(heatmap(page).getByTestId('topics-why')).toHaveCount(0);

		// A tap at the right end of the name or the counts opens the line, not the topic page.
		for (const part of ['.name', '.counts']) {
			// The rectangle of the text itself, not the element's padding.
			const target = await tiles(page)
				.nth(0)
				.locator(part)
				.evaluate((el) => {
					const range = document.createRange();
					range.selectNodeContents(el);
					const r = range.getBoundingClientRect();
					return { x: r.right - 2, y: r.top + r.height / 2 };
				});
			await page.mouse.click(target.x, target.y);
			await expect(heatmap(page).getByTestId('topics-why')).toHaveCount(1);
			await expect(page).toHaveURL(/\/$/);
			await expect(heatmap(page).getByTestId('topics-why')).toContainText('Iran war');
			await tiles(page).nth(0).getByRole('button').click();
		}

		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(0);
	});
}

test('a tile link opens its topic page (NEWS-386)', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 900 });
	await serve(page);
	await page.goto('/');
	await expect(heatmap(page).getByRole('link', { name: 'Open Iran war' })).toHaveAttribute('href', '/shell/topics/iran');
	await expect(heatmap(page).getByRole('link', { name: 'All topics ›' })).toHaveAttribute('href', '/shell/topics');
});

// Home's first view waits up to 1.5 s for the topic states (NEWS-410), so on a usual reload the tiles
// paint with the page. Here the states come after that wait, so the six loading tiles show first.
// Six visible topics, the same count as the six loading tiles, are held exactly. Another count
// changes the row count (and the quiet or failed note is one line), an accepted shift on that slow path.
for (const width of [1280, 390]) {
	test(`Home has no layout shift when the topic tiles land at ${width}px (NEWS-386)`, async ({ page }) => {
		await page.addInitScript(() => {
			const shifts: number[] = [];
			(window as unknown as { __shifts: number[] }).__shifts = shifts;
			new PerformanceObserver((list) => {
				for (const entry of list.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean }>) {
					if (!entry.hadRecentInput) shifts.push(entry.value);
				}
			}).observe({ type: 'layout-shift', buffered: true });
		});
		await page.setViewportSize({ width, height: 900 });
		await serve(page, 2500);
		await page.goto('/');
		await expect(heatmap(page).locator('[data-skeleton="tile"]').first()).toBeVisible({ timeout: 4000 });
		// Only the tiles landing is measured here. The page skeleton giving way to an empty Home comes first,
		// and on a phone the heatmap is now high enough on the page to be in view for it (NEWS-518).
		await page.waitForTimeout(300);
		await page.evaluate(() => ((window as unknown as { __shifts: number[] }).__shifts.length = 0));
		await expect(heatmap(page).locator('[data-skeleton="tile"]').first()).toBeVisible();
		await expect(heatmap(page)).not.toContainText('Secret topic');
		await expect(tiles(page)).toHaveCount(6);
		await page.waitForTimeout(300);
		const total = await page.evaluate(() => (window as unknown as { __shifts: number[] }).__shifts.reduce((a, b) => a + b, 0));
		expect(total).toBeLessThan(0.02);
	});
}

for (const width of [390, 375, 320]) {
	test(`Topics heatmap at ${width}px: a tile name never breaks inside a word (NEWS-398)`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await serve(page);
		await page.route('**/api/brief/overview', (route) =>
			route.fulfill({
				json: {
					ok: true,
					signedIn: true,
					topics: [
						{ topicId: 'gov', name: 'Government', level: 'core', shown: 3, filteredOut: 2, lastNewAt: null, keywords: [] },
						{ topicId: 'long', name: 'Counterintelligence Supercalifragilistic', level: 'core', shown: 1, filteredOut: 0, lastNewAt: null, keywords: [] },
						{ topicId: 'short', name: 'Government Shutdown watch', level: 'core', shown: 0, filteredOut: 0, lastNewAt: null, keywords: [] },
						{ topicId: 'one', name: 'Supercalifragilisticexpialidocious', level: 'core', shown: 0, filteredOut: 0, lastNewAt: null, keywords: [] },
					],
				},
			}),
		);
		await page.goto('/');
		await expect(tiles(page)).toHaveCount(4);
		const words = await heatmap(page).locator('.word').evaluateAll((els) =>
			els.map((el) => {
				const line = parseFloat(getComputedStyle(el).lineHeight) || 16;
				return { text: el.textContent, lines: Math.round(el.getBoundingClientRect().height / line), cut: el.scrollWidth > el.clientWidth };
			}),
		);
		expect(words.length).toBeGreaterThanOrEqual(6);
		for (const word of words) expect(word.lines, word.text ?? '').toBe(1);
		expect(words.find((w) => w.text === 'Government')?.lines).toBe(1);
		// A single word too long for the tile is cut with an ellipsis, not split.
		expect(words.find((w) => w.text === 'Supercalifragilisticexpialidocious')?.cut).toBe(true);
		await expect(page.getByRole('button', { name: /^Supercalifragilisticexpialidocious/ })).toBeVisible();
		// The tile keeps the full name for assistive tech and as a tooltip.
		await expect(page.getByRole('button', { name: /^Counterintelligence Supercalifragilistic/ })).toBeVisible();
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	});
}
