import { expect, test, type Page } from '@playwright/test';
import { E2E_MVP_PASSWORD } from './stack/config.mjs';

/**
 * All topics and topic pages (NEWS-312), on the hermetic stack's seeded Brief:
 * Energy grid and Ports & shipping have stories, Space launches is quiet.
 * Signed out, every one of them is a sign-in prompt (NEWS-365).
 */

async function logIn(page: Page): Promise<void> {
	const login = await page.request.post('/api/login', { data: { password: E2E_MVP_PASSWORD } });
	expect(login.ok()).toBeTruthy();
}

test('All topics shows each topic, pills, and My topics in a side column', async ({ page }) => {
	await logIn(page);
	await page.goto('/shell/topics');
	await expect(page.getByRole('heading', { name: 'All topics' })).toBeVisible();
	const pills = page.getByRole('navigation', { name: 'Topics' });
	await expect(pills.getByRole('link', { name: /^All \d+$/ })).toHaveAttribute('aria-current', 'page');
	await expect(pills.getByRole('link', { name: /^Energy grid \d+$/ })).toBeVisible();
	const side = page.getByRole('complementary', { name: 'My topics' });
	await expect(side.getByRole('link', { name: 'Energy grid' })).toHaveAttribute('href', '/shell/topics/e2e-topic-grid');
	await expect(side.getByText(/\d+ shown · \d+ filtered out/).first()).toBeVisible();
	await expect(side.locator('details').first()).not.toHaveAttribute('open', '');
});

test('a topic page shows only its topic; a pill opens another', async ({ page }) => {
	await logIn(page);
	await page.goto('/shell/topics/e2e-topic-grid');
	await expect(page.getByRole('heading', { level: 2, name: 'Energy grid' })).toBeVisible();
	await expect(page.getByText('Stories · last two days')).toBeVisible();
	await expect(page.getByRole('heading', { level: 3, name: 'Ports & shipping' })).toHaveCount(0);
	await page.getByRole('navigation', { name: 'Topics' }).getByRole('link', { name: /^Ports & shipping \d+$/ }).click();
	await expect(page).toHaveURL('/shell/topics/e2e-topic-ports');
	await expect(page.getByRole('heading', { level: 2, name: 'Ports & shipping' })).toBeVisible();
});

test('a quiet topic says nothing is new', async ({ page }) => {
	await logIn(page);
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
			await logIn(page);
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

const SIGNED_OUT_PAGES = [
	{ path: '/shell/topics', prompt: 'Sign in to see your topics' },
	{ path: '/shell/topics/e2e-topic-grid?story=x', prompt: 'Sign in to see this topic' },
	{ path: '/shell/filtered', prompt: 'Sign in to see filtered stories' },
];
for (const width of [390, 1280]) {
	for (const { path, prompt } of SIGNED_OUT_PAGES) {
		test(`signed out, ${path} at ${width} is a sign-in prompt back to here, with no topics at any moment (NEWS-365)`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			const refused: string[] = [];
			page.on('response', (response) => {
				if (response.status() === 401) refused.push(new URL(response.url()).pathname);
			});
			// Every text the page ever draws, so a flash counts too.
			await page.addInitScript(() => {
				const seen: string[] = [];
				(window as unknown as { __seen: string[] }).__seen = seen;
				new MutationObserver(() => seen.push(document.body?.innerText ?? '')).observe(document, {
					childList: true,
					subtree: true,
					characterData: true,
				});
			});
			await page.goto(path);
			const link = page.getByRole('link', { name: prompt });
			await expect(link).toHaveAttribute('href', `/shell/sign-in?next=${encodeURIComponent(path)}`);
			const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen.join('\n'));
			expect(seen).not.toMatch(/Energy grid|Ports & shipping|Space launches|\d+ shown|\d+ filtered out/);
			await expect(page.getByRole('button', { name: /Add story|Brief settings|Follow|Hide topic/ })).toHaveCount(0);
			expect(refused.filter((url) => url.startsWith('/api/batches') || url === '/api/topic-states')).toEqual([]);
			const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
			expect(over).toBeLessThanOrEqual(0);

			await link.click();
			await page.locator('input[type="password"]').fill(E2E_MVP_PASSWORD);
			await page.locator('form button[type="submit"]').click();
			await expect(page).toHaveURL(path);
			await expect(page.getByRole('link', { name: prompt })).toHaveCount(0);
		});
	}
}

test('signed in, no sign-in prompt shows while the page loads (NEWS-365)', async ({ page }) => {
	await logIn(page);
	await page.addInitScript(() => {
		const seen: string[] = [];
		(window as unknown as { __seen: string[] }).__seen = seen;
		new MutationObserver(() => seen.push(document.body?.innerText ?? '')).observe(document, { childList: true, subtree: true });
	});
	for (const path of ['/shell/topics', '/shell/topics/e2e-topic-grid']) {
		await page.goto(path);
		await expect(page.getByTestId('topic-brief-section').first()).toBeVisible();
		const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen.join('\n'));
		expect(seen).not.toContain('Sign in to see');
	}
});
