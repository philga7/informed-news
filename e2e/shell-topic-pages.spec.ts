import { expect, test } from '@playwright/test';

/**
 * All topics and topic pages (NEWS-312), on the hermetic stack's seeded Brief:
 * Energy grid and Ports & shipping have stories, Space launches is quiet.
 * Signed out here, so pages read as a reader with no account.
 */

test('All topics shows each topic, pills, and My topics in a side column', async ({ page }) => {
	await page.goto('/shell/topics');
	await expect(page.getByRole('heading', { name: 'All topics' })).toBeVisible();
	const pills = page.getByRole('navigation', { name: 'Topics' });
	await expect(pills.getByRole('link', { name: /^All \d+$/ })).toHaveAttribute('aria-current', 'page');
	await expect(pills.getByRole('link', { name: /^Energy grid \d+$/ })).toBeVisible();
	const side = page.getByRole('complementary', { name: 'My topics' });
	await expect(side.getByRole('link', { name: 'Energy grid' })).toHaveAttribute('href', '/shell/topics/e2e-topic-grid');
	await expect(side.getByText(/\d+ shown · \d+ filtered out/).first()).toBeVisible();
	await expect(side.locator('details').first()).not.toHaveAttribute('open', '');
	await expect(side.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/shell/sign-in?next=%2Fshell%2Ftopics');
	// NEWS-445: Add story is the admin's, so a signed-out reader has none.
	await expect(page.getByRole('heading', { name: 'All topics' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add story' })).toHaveCount(0);
});

test('a topic page shows only its topic; a pill opens another', async ({ page }) => {
	await page.goto('/shell/topics/e2e-topic-grid');
	await expect(page.getByRole('heading', { level: 2, name: 'Energy grid' })).toBeVisible();
	await expect(page.getByText('Stories · last two days')).toBeVisible();
	await expect(page.getByRole('heading', { level: 3, name: 'Ports & shipping' })).toHaveCount(0);
	await page.getByRole('navigation', { name: 'Topics' }).getByRole('link', { name: /^Ports & shipping \d+$/ }).click();
	await expect(page).toHaveURL('/shell/topics/e2e-topic-ports');
	await expect(page.getByRole('heading', { level: 2, name: 'Ports & shipping' })).toBeVisible();
});

test('a quiet topic says nothing is new', async ({ page }) => {
	await page.goto('/shell/topics/e2e-topic-space');
	await expect(page.getByText('No new stories for this topic in the last two days.')).toBeVisible();
});

test('/latest and /brief go to All topics', async ({ page }) => {
	for (const path of ['/latest', '/latest/world', '/brief']) {
		await page.goto(path);
		await expect(page).toHaveURL('/shell/topics');
	}
});

for (const width of [375, 390, 1280]) {
	for (const path of ['/shell/topics', '/shell/topics/e2e-topic-grid']) {
		test(`${path} does not scroll sideways at ${width}px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(path);
			await expect(page.getByRole('complementary', { name: 'My topics' }).getByTestId('my-topics')).toBeVisible();
			const overflow = await page.evaluate(() => ({
				scrollWidth: document.documentElement.scrollWidth,
				clientWidth: document.documentElement.clientWidth,
			}));
			expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
		});
	}
}
