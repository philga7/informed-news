import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-383: "What's moving" on Home. Breaking items and the stories with news in one list,
 * newest first, 8 rows then Show all, with times that tick once a minute after mount.
 */

const NOW = new Date('2026-12-02T20:00:30.000Z');
const ago = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const LONG_WORD = 'Supercalifragilisticexpialidocious'.repeat(3);

const story = (n: number, minutes: number) => ({
	id: `story-${n}`,
	title: `Story ${n} with a long title ${LONG_WORD}`,
	role: 'hub',
	status: n % 2 === 0 ? 'active' : 'developing',
	nowSummary: `Now line ${n}: talks resume in Doha.`,
	latestEntryAt: ago(minutes),
	latestEntryPrecision: 'time',
	newCount: n,
	readUpTo: ago(24 * 60),
	categories: [],
	followState: null,
	hubTitle: null,
	hubId: null,
	private: false,
});

const breaking = (n: number, minutes: number) => ({
	id: `b${n}`,
	occurredAt: ago(minutes),
	headline: `Breaking headline ${n} ${LONG_WORD}`,
	label: n % 3 === 0 ? 'official_ruling' : 'reported',
	sourceName: 'Reuters',
	via: 'CFP',
	url: 'https://example.com/b',
	storyId: null,
	entryId: null,
	private: false,
});

const dashboard = {
	ok: true,
	developing: [story(1, 30), story(2, 200), story(3, 400)],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	// Eight past items and one dated two minutes ahead, which waits for its time.
	breaking: [...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => breaking(n, n * 45 - 43)), breaking(9, -1.5)],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

async function serve(page: Page, delayMs = 0) {
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' } } }),
	);
	await page.route('**/api/dashboard', async (route) => {
		if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
		await route.fulfill({ json: dashboard });
	});
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true } }));
}

async function watchShifts(page: Page) {
	await page.addInitScript(() => {
		const shifts: number[] = [];
		(window as unknown as { __shifts: number[] }).__shifts = shifts;
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean }>) {
				if (!entry.hadRecentInput) shifts.push(entry.value);
			}
		}).observe({ type: 'layout-shift', buffered: true });
	});
}

const feed = (page: Page) => page.locator('[data-area="moving"]');
const rows = (page: Page) => feed(page).getByRole('listitem');

for (const width of [1280, 390, 375, 320]) {
	test(`What's moving at ${width}px: newest first, 8 rows then Show all, no sideways scroll (NEWS-383)`, async ({ page }) => {
		await page.clock.install({ time: NOW });
		await page.setViewportSize({ width, height: 900 });
		await serve(page);
		await page.goto('/');
		await expect(feed(page).getByRole('heading', { name: "What's moving" })).toBeVisible();
		await expect(rows(page)).toHaveCount(8);
		// Newest first, across both kinds: b1 (2 min), story-1 (30 min), b2 (47 min) …
		await expect(rows(page).nth(0)).toContainText('2 min ago');
		await expect(rows(page).nth(0)).toContainText('Breaking headline 1');
		await expect(rows(page).nth(1)).toContainText('+1 new');
		await expect(rows(page).nth(1)).toContainText('Now line 1');
		await expect(feed(page)).not.toContainText('Breaking headline 9');
		await feed(page).getByRole('button', { name: '3 more · Show all' }).click();
		await expect(rows(page)).toHaveCount(11);
		if (width < 640) {
			const link = await rows(page).nth(1).getByRole('link').first().boundingBox();
			expect(link?.height ?? 0).toBeGreaterThanOrEqual(44);
			const more = await feed(page).getByRole('button', { name: 'Show fewer' }).boundingBox();
			expect(more?.height ?? 0).toBeGreaterThanOrEqual(44);
		}
		expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
	});
}

test('the feed swaps its times once a minute in place, and a row due later appears at its time (NEWS-383)', async ({ page }) => {
	await page.clock.install({ time: NOW });
	await page.setViewportSize({ width: 1280, height: 900 });
	await watchShifts(page);
	await serve(page);
	await page.goto('/');
	const b1 = rows(page).filter({ hasText: 'Breaking headline 1 ' });
	await expect(b1).toContainText('2 min ago');
	const handle = await b1.elementHandle();
	const before = await page.evaluate(() => (window as unknown as { __shifts: number[] }).__shifts.length);
	// b1 is 2.0 min old at :30. Ticks land on the minute: 20:01:00 (still 2 min), 20:02:00 (3 min),
	// which is also when b9, posted 90 s ahead, comes due.
	await page.clock.runFor(30_000);
	await expect(b1).toContainText('2 min ago');
	await page.clock.runFor(60_000);
	await expect(b1).toContainText('3 min ago');
	await expect(rows(page).first()).toContainText('Breaking headline 9');
	await expect(rows(page).first()).toContainText('just now');
	// The same element: a tick swaps text and never redraws the row.
	expect(await b1.evaluate((el, old) => el === old, handle)).toBe(true);
	// A tick changes text only; the earlier rows keep their places' sizes.
	const shifts = await page.evaluate(() => (window as unknown as { __shifts: number[] }).__shifts);
	expect(shifts.slice(before).reduce((sum, value) => sum + value, 0)).toBeLessThan(0.1);
});

for (const width of [1280, 390]) {
	test(`the Home skeleton gives way to the feed without a large shift at ${width}px (NEWS-383)`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await watchShifts(page);
		await serve(page, 600);
		await page.goto('/');
		await expect(page.locator('[data-skeleton-page="home"]')).toBeVisible();
		await expect(rows(page).first()).toBeVisible();
		await page.waitForTimeout(300);
		const shifts = await page.evaluate(() => (window as unknown as { __shifts: number[] }).__shifts);
		expect(shifts.reduce((sum, value) => sum + value, 0)).toBeLessThan(0.1);
	});
}

for (const width of [1280, 390, 375, 320]) {
	test(`an admin-only event fits with its credit link at ${width} (NEWS-552)`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await page.clock.setFixedTime(NOW);
		await serve(page);
		const event = {
			...breaking(1, 5),
			id: 'mts:1',
			headline: 'Missile strike reported near the port of Bandar Abbas',
			label: 'working',
			via: 'Events by Monitor the Situation',
			viaUrl: 'https://monitor-the-situation.com/event/1',
			adminOnly: true,
		};
		await page.route('**/api/dashboard', (route) => route.fulfill({ json: { ...dashboard, breaking: [event, breaking(2, 40)] } }));
		await page.goto('/shell');
		const row = page.locator('[data-key="b:mts:1"]');
		await expect(row.getByText('Only you')).toBeVisible();
		await expect(row.getByRole('link', { name: 'Reuters' })).toBeVisible();
		await expect(row.getByRole('link', { name: 'Events by Monitor the Situation' })).toHaveAttribute('href', event.viaUrl);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
		if (process.env.SHOTS) await row.locator('xpath=..').screenshot({ path: `${process.env.SHOTS}/mts-${width}.png` });
	});
}
