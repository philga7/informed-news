import { expect, test, type Page } from '@playwright/test';

/**
 * A hub's branches (NEWS-550): the box's place and layout, which jsdom cannot measure.
 * The hub has no entries. Routes are mocked.
 */

const TITLES = ['US strike decision', `A long branch title ${'word '.repeat(14)}`, 'Qatar talks', 'Four', 'Five', 'Six', 'Over'];

function install(page: Page): Promise<unknown> {
	const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
	const branches = TITLES.map((title, index) => ({
		id: `b${index}`,
		title,
		status: ['active', 'developing', 'waiting', 'stalled', 'developing', 'active', 'closed'][index],
		nowSummary: null,
		nowUpdatedAt: `2026-11-${20 - index}T12:00:00.000Z`,
	}));
	const timeline = {
		ok: true,
		id: 'hub-1',
		role: 'hub',
		status: 'active',
		title: 'Iran talks',
		nowSummary: 'Talks stalled',
		nowUpdatedAt: null,
		cadence: null,
		hubId: null,
		hubTitle: null,
		categories: [],
		private: false,
		hasAccount: true,
		followState: null,
		readUpTo: null,
		lastOpenedAt: null,
		unchangedNote: null,
		earlierSummary: null,
		entries: [],
	};
	const rail = { ok: true, seats: [], dates: [], sources: { groups: [], note: null }, related: [], branches };
	return Promise.all([
		page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: { email: 'a@b.c' } }))),
		page.route('**/api/stories/*/timeline', (route) => route.fulfill(json(timeline))),
		page.route('**/api/stories/*/rail', (route) => route.fulfill(json(rail))),
		page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false }))),
	]);
}

for (const width of [1280, 390]) {
	test(`the branches box sits between NOW and Follow at ${width}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page);
		await page.goto('/shell/story/hub-1');
		const box = page.getByRole('region', { name: 'Branches' });
		const heading = box.locator('summary');
		await expect(heading).toHaveText(/Branches · 7/);
		await expect(box.getByRole('listitem')).toHaveCount(0);
		expect((await heading.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await heading.click();
		await expect(box.getByRole('listitem')).toHaveCount(5);
		const [now, list, follow] = await Promise.all([
			page.locator('.now-box').boundingBox(),
			box.boundingBox(),
			page.getByRole('button', { name: 'Follow', exact: true }).boundingBox(),
		]);
		expect(list!.y).toBeGreaterThanOrEqual(now!.y + now!.height);
		expect(follow!.y).toBeGreaterThanOrEqual(list!.y + list!.height);
		expect(Math.abs(list!.width - now!.width)).toBeLessThan(1);
		if (width === 390) {
			for (const link of await box.getByRole('link').all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		}
		await box.getByRole('button', { name: 'Show all 7' }).click();
		await expect(box.getByRole('listitem')).toHaveCount(7);
		await expect(box.getByRole('link').last()).toHaveText('Over');
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
		if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${width}.png` });
	});
}
