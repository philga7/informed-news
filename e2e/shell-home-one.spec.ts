import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-459: one Home for every account, built from its panel settings. The operator gets Morning;
 * a tester never does. What's moving starts on Yours for an account that follows something.
 */

const followed = {
	id: 's1',
	title: 'Iran-US-Israel war and hostilities',
	role: 'hub',
	status: 'active',
	nowSummary: 'Talks are off.',
	latestEntryAt: '2026-12-18T14:00:00.000Z',
	latestEntryPrecision: null,
	newCount: 3,
	readUpTo: null,
	categories: [],
	followState: 'follow',
	hubTitle: null,
	hubId: null,
	private: false,
};

const unfollowed = { ...followed, id: 's2', title: "Israel's election", status: 'developing', newCount: 0, followState: null };

const breaking = (id: string, storyId: string, headline: string) => ({
	id,
	occurredAt: '2026-12-18T15:00:00.000Z',
	headline,
	label: 'reported',
	sourceName: 'Reuters',
	via: null,
	url: null,
	storyId,
	entryId: null,
	private: false,
});

const dashboard = {
	ok: true,
	developing: [followed, unfollowed],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [{ id: 's1', title: followed.title, newCount: 3 }], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [breaking('b1', 's1', 'Strike near Hormuz'), breaking('b2', 's2', 'Recount ordered')],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

const panels = { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true };

async function serve(page: Page, as: 'operator' | 'tester', change: Record<string, boolean> = {}) {
	const admin = as === 'operator';
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: `u-${as}`, email: `${as}@example.com` }, admin } }),
	);
	await page.route('**/api/me/settings', (route) =>
		route.fulfill({ json: { ok: true, panels: { ...panels, ...(admin ? { morning: true } : {}), ...change } } }),
	);
	await page.route('**/api/dashboard', (route) => route.fulfill({ json: dashboard }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true } }));
}

for (const width of [1280, 390, 375, 320]) {
	for (const as of ['operator', 'tester'] as const) {
		test(`one Home at ${width}px as the ${as}`, async ({ page }) => {
			await page.clock.install({ time: new Date('2026-12-18T16:00:00.000Z') });
			await page.setViewportSize({ width, height: 900 });
			await serve(page, as);
			await page.goto('/shell');

			await expect(page.getByRole('heading', { name: 'Stories · following first' })).toBeVisible();
			if (as === 'operator') await expect(page.getByRole('heading', { name: 'Morning' })).toBeVisible();
			else await expect(page.getByRole('heading', { name: 'Morning' })).toHaveCount(0);

			// Yours first: the followed story's Breaking item shows, the other story's does not.
			const moving = page.locator('[data-area="moving"]');
			await expect(moving.getByRole('heading', { name: "What's moving · yours" })).toBeVisible();
			await expect(moving.getByText('Strike near Hormuz')).toBeVisible();
			await expect(moving.getByText('Recount ordered')).toHaveCount(0);
			await moving.getByRole('button', { name: 'All' }).click();
			await expect(moving.getByText('Recount ordered')).toBeVisible();

			// Nothing scrolls sideways.
			const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
			expect(sideways).toBeLessThanOrEqual(0);
		});
	}
}

for (const width of [1280, 390, 320]) {
	test(`Home at ${width}px with the panels an account starts with lists a followed story once in the feed (NEWS-518)`, async ({
		page,
	}) => {
		await page.clock.install({ time: new Date('2026-12-18T16:00:00.000Z') });
		await page.setViewportSize({ width, height: 900 });
		await serve(page, 'operator', { stories: false, quiet: false });
		await page.goto('/shell');
		await expect(page.locator('[data-area="moving"]').getByRole('link', { name: followed.title })).toHaveCount(1);
		await expect(page.locator('[data-area="trackers"]').getByRole('link', { name: followed.title })).toHaveCount(1);
		await expect(page.getByRole('link', { name: followed.title })).toHaveCount(2);
		await expect(page.getByRole('heading', { name: 'Stories · following first' })).toHaveCount(0);
		await expect(page.getByRole('heading', { name: /^Quiet/ })).toHaveCount(0);

		const link = page.getByRole('link', { name: 'Browse all stories ›' });
		await expect(link).toHaveAttribute('href', '/shell/stories');
		expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(sideways).toBeLessThanOrEqual(0);
	});
}

test('a phone gives the Yours and All buttons 44px targets', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 900 });
	await serve(page, 'tester');
	await page.goto('/shell');
	for (const name of ['Yours', 'All']) {
		const box = await page.locator('[data-area="moving"]').getByRole('button', { name }).boundingBox();
		expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
	}
});
