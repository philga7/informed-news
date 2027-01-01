import { expect, test, type Page } from '@playwright/test';

/** NEWS-522: Suggest a story, and the admin's queue, on a laptop and the narrowest phone. The API is routed. */

const LONG = 'A subject that keeps going ' + 'and going '.repeat(15);
const row = (over: Record<string, unknown>) => ({
	id: 'g1', subject: LONG, reason: 'Why it matters, at some length. '.repeat(6), link: `https://example.gov/${'a'.repeat(140)}`,
	state: 'waiting', sentAt: '2026-12-31T17:00:00Z', answeredAt: null, note: null, storyId: null, from: 'Riley', draftId: null, ...over,
});
const ROWS = [
	row({}),
	row({ id: 'g2', subject: 'Another subject' }),
	row({ id: 'g3', subject: 'The compact', state: 'added', answeredAt: '2026-12-31T18:00:00Z', storyId: 's1' }),
	row({ id: 'g4', subject: 'Declined one', state: 'declined', answeredAt: '2026-12-31T18:00:00Z', note: 'Covered by the other story.' }),
];

async function install(page: Page, admin: boolean) {
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'u1', email: 'a@example.com' }, admin } }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: false } }));
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: null } }));
	await page.route('**/api/stories', (route) => route.fulfill({ json: { ok: true, stories: [], hidden: [], categories: [] } }));
	await page.route(/\/api\/(admin\/)?suggestions$/, (route) =>
		route.fulfill({ json: { ok: true, limit: 3, counts: { waiting: 2, added: 1, declined: 1 }, suggestions: ROWS } }),
	);
}

async function check(page: Page, width: number, name: string) {
	expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
	if (width < 640) {
		for (const control of await page.locator('.write-page :is(button, a.btn, input):visible').all()) {
			expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		}
	}
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}.png`, fullPage: true });
}

for (const width of [1280, 320]) {
	test(`a reader reaches Suggest a story from Stories, at ${width}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page, false);
		await page.goto('/shell/stories');
		const link = page.getByRole('link', { name: 'Suggest a story' });
		await link.waitFor();
		if (width < 640) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await check(page, width, 'stories');
		await link.click();
		await expect(page.getByText('2 of 3 waiting')).toBeVisible();
		await expect(page.getByText('Note: “Covered by the other story.”')).toBeVisible();
		await check(page, width, 'suggest');
	});

	test(`the admin's queue, with its count on the tab, at ${width}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page, true);
		await page.goto('/shell/admin/suggestions');
		await expect(page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Suggestions/ })).toContainText('2');
		await page.getByRole('button', { name: 'Decline Another subject' }).click();
		await expect(page.getByLabel('NOTE TO THE READER')).toBeFocused();
		await check(page, width, 'queue');
	});
}
