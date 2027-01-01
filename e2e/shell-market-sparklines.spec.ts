import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-385: the Market sparklines on Home's Morning strip. The line boxes are reserved, so the
 * lines arriving, or the read failing, never moves the card or the page.
 */

const NOW = new Date('2026-11-26T15:00:00.000Z');

const market = {
	id: 'grok:morning:market:2026-11-26',
	postedAt: '2026-11-26T13:00:00.000Z',
	body: 'Markets mixed.',
	link: null,
	data: {
		quotes: [
			{ label: 'S&P', value: 7520.93, changePct: -0.38 },
			{ label: 'Nasdaq', value: 23000, changePct: 0.74 },
			{ label: 'VIX', value: 18.65 },
		],
	},
};

const dashboard = {
	ok: true,
	developing: [],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market, osint: null },
	// Enough rows to fill a phone screen, so the page footer starts below it.
	breaking: [1, 2, 3, 4].map((n) => ({
		id: `b${n}`,
		occurredAt: new Date(NOW.getTime() - n * 3_600_000).toISOString(),
		headline: `Talks resume in Doha, round ${n}`,
		label: 'reported',
		sourceName: 'Reuters',
		via: null,
		url: null,
		storyId: null,
		entryId: null,
		private: false,
	})),
};

const series = {
	ok: true,
	limit: 7,
	days: ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'],
	quotes: [
		{ label: 'S&P', values: [7400, 7420, 7450, 7480, 7500, 7530, 7520.93] },
		{ label: 'Nasdaq', values: [22000, 22100, 22300, 22500, 22700, 22900, 23000] },
		{ label: 'VIX', values: [20, 19, 19.5, 19, 18.9, 18.7, 18.65] },
	],
	enough: true,
};

async function serve(page: Page, seriesMode: 'ok' | 'fail', delayMs = 0) {
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'r@example.com' }, admin: true } }));
	await page.route('**/api/dashboard', (route) => route.fulfill({ json: dashboard }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true } }));
	await page.route('**/api/morning/market/series*', async (route) => {
		if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
		if (seriesMode === 'fail') await route.fulfill({ status: 503, json: { ok: false, error: 'data unavailable' } });
		else await route.fulfill({ json: series });
	});
}

const card = (page: Page) => page.locator('[data-area="morning"] section', { has: page.getByRole('heading', { name: 'Market brief' }) });

async function cardBox(page: Page) {
	const box = await card(page).boundingBox();
	if (!box) throw new Error('no Market card');
	return box;
}

for (const width of [1280, 390, 375, 320]) {
	test(`Market sparklines at ${width}px: the lines land without moving the card, and nothing scrolls sideways (NEWS-385)`, async ({ page }) => {
		await page.clock.install({ time: NOW });
		await page.setViewportSize({ width, height: 900 });
		await serve(page, 'ok', 400);
		await page.goto('/');
		await expect(card(page)).toBeVisible();
		await expect(card(page).locator('[data-spark-box]')).toHaveCount(3);
		await expect(card(page).getByRole('img')).toHaveCount(0);
		const before = await cardBox(page);
		await page.clock.runFor(500);
		await expect(card(page).getByRole('img')).toHaveCount(3);
		const after = await cardBox(page);
		expect(after.height).toBeCloseTo(before.height, 0);
		expect(after.width).toBeCloseTo(before.width, 0);
		expect(after.y).toBeCloseTo(before.y, 0);
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(0);
		// Every box and line is inside the card.
		for (const box of await card(page).locator('[data-spark-box]').all()) {
			const b = await box.boundingBox();
			expect(b!.x).toBeGreaterThanOrEqual(after.x - 1);
			expect(b!.x + b!.width).toBeLessThanOrEqual(after.x + after.width + 1);
		}
	});
}

test('a failed series read leaves the card the same size, with no error text (NEWS-385)', async ({ page }) => {
	await page.clock.install({ time: NOW });
	await page.setViewportSize({ width: 320, height: 900 });
	await serve(page, 'ok');
	await page.goto('/');
	await expect(card(page).getByRole('img')).toHaveCount(3);
	const drawn = await cardBox(page);

	const failing = await page.context().newPage();
	await failing.clock.install({ time: NOW });
	await failing.setViewportSize({ width: 320, height: 900 });
	await serve(failing, 'fail');
	await failing.goto('/');
	await expect(card(failing)).toBeVisible();
	await expect(card(failing).locator('[data-spark-box]')).toHaveCount(3);
	await expect(card(failing).getByRole('img')).toHaveCount(0);
	await expect(card(failing)).not.toContainText(/unavailable|error|failed/i);
	const bare = await cardBox(failing);
	expect(bare.height).toBeCloseTo(drawn.height, 0);
	expect(bare.width).toBeCloseTo(drawn.width, 0);
});

test('Home has no layout shift when the lines land (NEWS-385)', async ({ page }) => {
	await page.addInitScript(() => {
		const shifts: number[] = [];
		(window as unknown as { __shifts: number[] }).__shifts = shifts;
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean }>) {
				if (!entry.hadRecentInput) shifts.push(entry.value);
			}
		}).observe({ type: 'layout-shift', buffered: true });
	});
	await page.setViewportSize({ width: 390, height: 900 });
	await serve(page, 'ok', 300);
	await page.goto('/');
	await expect(card(page).getByRole('img')).toHaveCount(3);
	await page.waitForTimeout(300);
	const total = await page.evaluate(() => (window as unknown as { __shifts: number[] }).__shifts.reduce((a, b) => a + b, 0));
	expect(total).toBeLessThan(0.02);
});
