import { expect, test, type Page } from '@playwright/test';

/**
 * The AI-written brief in the story's NOW box (NEWS-482): one row until opened (NEWS-571), then
 * two columns on a computer and one on a phone, and links that jump to the cited entry. Routes are mocked.
 */

const LONG = 'X'.repeat(200);
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T00:00:00.000Z`;
const cite = (n: number) => ({ id: `e${n}`, occurredAt: day(n), precision: 'day' });

const brief = {
	writtenAt: '2026-12-29T10:12:00.000Z',
	entryCount: 20,
	newerCount: 2,
	points: [
		{ text: 'The strait is open to escorted tankers, and 14 ships were turned back in the past week.', label: 'official', entries: [cite(28), cite(26)] },
		{ text: 'Two outlets report that insurers still charge a war premium on every crossing.', label: 'reported', entries: [cite(27)] },
		{ text: 'The defense ministry says the site was empty when it was hit. It has shown no evidence.', label: 'claim_no_evidence_shown', entries: [cite(4)] },
		{ text: LONG, label: 'on_record', entries: [28, 27, 26, 25, 24].map(cite) },
	],
};

async function open(page: Page): Promise<void> {
	const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
	const entries = Array.from({ length: 28 }, (_, i) => ({
		id: `e${28 - i}`, occurredAt: day(28 - i), occurredUntil: null, precision: 'day', label: 'reported',
		headline: `Headline ${28 - i}`, body: null, changes: ['One change'], citations: [], tags: [],
	}));
	const timeline = {
		ok: true, id: 'story-1', role: 'hub', status: 'active', title: 'Strait of Hormuz escorts',
		nowSummary: 'The strait stays open to escorted tankers while talks wait for a date.', nowUpdatedAt: null, cadence: null,
		hubId: null, hubTitle: null, categories: [], private: false, hasAccount: true, followState: null, readUpTo: day(28),
		lastOpenedAt: null, unchangedNote: null, earlierSummary: null, entries,
	};
	const rail = { ok: true, seats: [], dates: [], sources: { groups: [], note: null }, related: [], brief };
	await page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: { email: 'a@b.c' } })));
	await page.route('**/api/stories/*/timeline', (route) => route.fulfill(json(timeline)));
	await page.route('**/api/stories/*/rail', (route) => route.fulfill(json(rail)));
	await page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false })));
	await page.route('**/api/stories/*/read-marker', (route) => route.fulfill(json({ ok: true })));
	await page.goto('/shell/story/story-1');
}

const region = (page: Page) => page.getByRole('region', { name: 'Brief' });
const noSideScroll = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('computer: one row, then two columns, and a link jumps to an entry further down, twice', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await open(page);
	const points = region(page).getByRole('listitem');
	const row = region(page).getByRole('button', { name: /Brief · 4 points · Dec 29/i });
	await expect(row).toBeVisible();
	await expect(points).toHaveCount(0);
	await row.click();
	await expect(points).toHaveCount(4);
	const [a, b] = [await points.nth(0).boundingBox(), await points.nth(1).boundingBox()];
	expect(a?.y).toBe(b?.y);
	expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
	expect(await noSideScroll(page)).toBe(true);

	const link = points.nth(2).getByRole('link');
	const target = page.locator('[data-entry-id="e4"]');
	for (let i = 0; i < 2; i += 1) {
		await link.click();
		await expect(target).toBeInViewport();
		await expect(target).toHaveAttribute('data-highlight', 'true');
		await page.evaluate(() => window.scrollTo(0, 0));
		await expect(target).not.toBeInViewport();
	}
});

test('phone: one row of 44px, then one column with 44px links', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await open(page);
	const row = region(page).getByRole('button', { name: /Brief · 4 points · Dec 29/i });
	expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await expect(region(page).getByRole('listitem').first()).toBeHidden();
	await row.click();
	const points = region(page).getByRole('listitem');
	await expect(points.first()).toBeVisible();
	const [a, b] = [await points.nth(0).boundingBox(), await points.nth(1).boundingBox()];
	expect(a?.x).toBe(b?.x);
	expect((await points.first().getByRole('link').first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
	expect(await noSideScroll(page)).toBe(true);
	await row.click();
	await expect(points.first()).toBeHidden();
});
