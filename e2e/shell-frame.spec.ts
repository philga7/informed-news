import { expect, test, type Page } from '@playwright/test';

const ROUNDUP_AT = '2026-12-02T14:00:00.000Z';

const shortDashboard = {
	ok: true,
	developing: [],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [],
	cfp: {
		items: [
			{
				id: 'cfp-1',
				roundupAt: ROUNDUP_AT,
				title: 'An update from the roundup',
				url: null,
				topic: null,
				sourceName: null,
				status: 'confirmed',
			},
		],
		newCount: 1,
		readUpTo: null,
		footer: null,
	},
};

async function installDashboard(page: Page, dashboard: Record<string, unknown>) {
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: true } }),
	);
	await page.route('**/api/dashboard', (route) => route.fulfill({ json: dashboard }));
}

test('a short signed-in dashboard cannot scroll and clears CFP after about five seconds', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await installDashboard(page, shortDashboard);
	let overviewRequestedAt = 0;
	await page.route('**/api/brief/overview', (route) => {
		overviewRequestedAt = Date.now();
		return route.fulfill({ json: { ok: true } });
	});
	await page.route('**/api/cfp/read-marker', (route) =>
		route.fulfill({ json: { ok: true, readUpTo: ROUNDUP_AT } }),
	);

	await page.goto('/shell');
	const cfp = page.getByRole('heading', { name: /^CFP / });
	await expect(cfp).toHaveText(/\+1$/);
	expect(overviewRequestedAt).toBeGreaterThan(0);
	const scrollRange = await page.evaluate(() => {
		const root = document.scrollingElement ?? document.documentElement;
		return root.scrollHeight - root.clientHeight;
	});
	expect.soft(scrollRange).toBe(0);

	const write = await page.waitForRequest(
		(request) => request.method() === 'PUT' && new URL(request.url()).pathname === '/api/cfp/read-marker',
		{ timeout: 8_000 },
	);
	expect(Date.now() - overviewRequestedAt).toBeGreaterThanOrEqual(4_500);
	expect(write.postDataJSON()).toEqual({ readUpTo: ROUNDUP_AT });
	await expect(cfp).not.toContainText('+1');
});

for (const width of [375, 390]) {
	test(`the dashboard and sign-in reach the viewport edges at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 800 });
		await installDashboard(page, {
			...shortDashboard,
			morning: {
				...shortDashboard.morning,
				weather: {
					id: 'weather-1',
					body: '',
					postedAt: ROUNDUP_AT,
					link: null,
					data: {
						days: ['2026-12-02', '2026-12-03', '2026-12-04'],
						locations: [
							{
								name: 'Dahlonega',
								days: [{ high: 57, low: 51 }, { high: 51, low: 40 }, { high: 60, low: 42 }],
							},
						],
					},
				},
			},
		});
		await page.goto('/shell');
		// The dashboard's Weather card is the slim strip since NEWS-382: places, no table.
		await expect(page.getByText('Dahlonega')).toBeVisible();
		await expect(page.locator('body')).toHaveCSS('margin', '0px');
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

		await page.goto('/shell/sign-in');
		await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
		await expect(page.locator('body')).toHaveCSS('margin', '0px');
		const { scrollWidth, clientWidth, scrollHeight, clientHeight } = await page.evaluate(() => {
			const root = document.documentElement;
			return {
				scrollWidth: root.scrollWidth,
				clientWidth: root.clientWidth,
				scrollHeight: root.scrollHeight,
				clientHeight: root.clientHeight,
			};
		});
		expect(scrollWidth).toBe(clientWidth);
		expect(scrollHeight).toBe(clientHeight);
	});
}

test('Back to All topics and old shared links stay inside the shell frame (NEWS-312)', async ({ page }) => {
	await page.goto('/shell/topics/edit');
	await expect(page.locator('body')).toHaveCSS('margin', '0px');
	await page.getByRole('link', { name: /back to all topics/i }).click();
	await expect(page).toHaveURL('/shell/topics');
	await expect(page.getByRole('heading', { name: 'All topics' })).toBeVisible();
	await expect(page.locator('body')).toHaveCSS('margin', '0px');

	await page.goto('/latest/world/0');
	await expect(page).toHaveURL(/\/shell\/topics(\/|$|\?)/);
	await expect(page.locator('body')).toHaveCSS('margin', '0px');
});
