import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-462: the API-unreachable, offline and "went wrong on our side" states (the Unreachable and
 * PhoneUnreachable drawings), in a real browser with routes that fail. Every read is mocked, so
 * no live API is needed. At 1280, 390, 375 and 320 wide the state fits with nothing to scroll
 * sideways, and its buttons are at least 44px tall (full width below 640px).
 */

const WIDTHS = [1280, 390, 375, 320] as const;
const UNREACHABLE = "The news service can't be reached right now.";

const DASHBOARD = {
	ok: true,
	developing: [
		{
			id: 's1',
			title: 'Iran talks',
			role: 'hub',
			status: 'developing',
			nowSummary: null,
			latestEntryAt: null,
			latestEntryPrecision: null,
			newCount: 0,
			readUpTo: null,
			categories: [],
			followState: null,
			hubTitle: null,
			hubId: null,
			private: false,
		},
	],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

// NEWS-458: a reader who follows nothing gets the "Your stories" Home, which has no Hide. This one
// follows a second story, so the normal Home is drawn and "Iran talks" is still there to follow.
const FOLLOWING_DASHBOARD = {
	...DASHBOARD,
	developing: [...DASHBOARD.developing, { ...DASHBOARD.developing[0], id: 's2', title: 'Grid outage', followState: 'follow' }],
};

async function failEverything(page: Page, status: number | 'abort', after: () => boolean = () => true) {
	await page.route('**/api/**', async (route) => {
		if (!after()) return route.fulfill({ status: 404, json: { ok: false } });
		if (status === 'abort') return route.abort('connectionrefused');
		return route.fulfill({ status, json: { ok: false } });
	});
}

async function expectFits(page: Page, width: number): Promise<void> {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow, `nothing scrolls sideways at ${width}`).toBeLessThanOrEqual(0);
	const heights = await page
		.locator('[data-unreachable] button, [data-unreachable] a.button, [data-lost] button')
		.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
	for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
}

for (const width of WIDTHS) {
	test.describe(`at ${width}px`, () => {
		test.use({ viewport: { width, height: 800 } });

		test('Home, first load fails with a 503', async ({ page }) => {
			await failEverything(page, 503);
			await page.goto('/shell');
			await expect(page.getByText(UNREACHABLE)).toBeVisible();
			await expect(page.getByText('Your stories and read places are safe. Try again in a minute or two.')).toBeVisible();
			await expect(page.getByText(/Trying again in 0:\d\d · tried 1 time/)).toBeVisible();
			await expect(page.getByText('data unavailable')).toHaveCount(0);
			await expect(page.getByText("● can't reach")).toBeVisible();
			const retry = page.getByRole('button', { name: 'Try again now' });
			await expect(retry).toBeVisible();
			if (width < 640) {
				const box = await retry.boundingBox();
				const frame = await page.locator('[data-unreachable]').boundingBox();
				expect(box!.width).toBeGreaterThan(frame!.width * 0.8);
			}
			await expectFits(page, width);
		});

		test('Home, a thrown fetch is the same state; a 500 says "went wrong on our side"', async ({ page }) => {
			await failEverything(page, 'abort');
			await page.goto('/shell');
			await expect(page.getByText(UNREACHABLE)).toBeVisible();
			await expectFits(page, width);

			await page.unrouteAll({ behavior: 'ignoreErrors' });
			await failEverything(page, 500);
			await page.goto('/shell');
			await expect(page.getByText('Something went wrong on our side')).toBeVisible();
			await expect(page.getByText(UNREACHABLE)).toHaveCount(0);
			await expectFits(page, width);
		});

		test('Home, "Try again now" brings the page back', async ({ page }) => {
			let up = false;
			await page.route('**/api/**', async (route) => {
				const url = route.request().url();
				if (!up) return route.fulfill({ status: 503, json: { ok: false } });
				if (url.endsWith('/api/me')) return route.fulfill({ json: { ok: true, user: { id: 'r', email: 'r@example.com' } } });
				if (url.endsWith('/api/dashboard')) return route.fulfill({ json: FOLLOWING_DASHBOARD });
				return route.fulfill({ status: 404, json: { ok: false } });
			});
			await page.goto('/shell');
			await expect(page.getByText(UNREACHABLE)).toBeVisible();
			up = true;
			await page.getByRole('button', { name: 'Try again now' }).click();
			await expect(page.getByRole('heading', { name: /^What's moving/ })).toBeVisible();
			await expect(page.getByText(UNREACHABLE)).toHaveCount(0);
		});

		test('Home, lost after loading keeps the last view with Follow and Hide off', async ({ page }) => {
			let up = true;
			await page.route('**/api/**', async (route) => {
				const url = route.request().url();
				if (url.endsWith('/api/me')) return route.fulfill({ json: { ok: true, user: { id: 'r', email: 'r@example.com' } } });
				if (url.endsWith('/api/me/settings')) return route.fulfill({ json: { ok: true, panels: { stories: true } } });
				if (url.endsWith('/api/dashboard')) {
					return up ? route.fulfill({ json: FOLLOWING_DASHBOARD }) : route.fulfill({ status: 503, json: { ok: false } });
				}
				if (url.includes('/follow-state')) {
					up = false;
					return route.fulfill({ json: { ok: true } });
				}
				return route.fulfill({ status: 404, json: { ok: false } });
			});
			await page.goto('/shell');
			// Following reloads the dashboard; that read is the one that fails.
			await page.getByRole('button', { name: 'Follow Iran talks' }).click();
			const banner = page.locator('[data-lost]');
			await expect(banner).toContainText("Can't reach the news service. Showing what you had at");
			await expect(page.getByRole('link', { name: 'Iran talks' })).toBeVisible();
			await expect(page.getByRole('button', { name: 'Follow Iran talks' })).toBeDisabled();
			await expect(page.getByRole('button', { name: 'Hide Iran talks' })).toBeDisabled();
			await expect(page.getByRole('button', { name: 'Following Grid outage' })).toBeDisabled();
			await expect(page.getByRole('button', { name: 'Hide Grid outage' })).toBeDisabled();
			await expectFits(page, width);
			up = true;
			await banner.getByRole('button', { name: 'Try again' }).click();
			await expect(banner).toHaveCount(0);
			await expect(page.getByRole('button', { name: 'Follow Iran talks' })).toBeEnabled();
			await expect(page.getByRole('button', { name: 'Hide Iran talks' })).toBeEnabled();
			await expect(page.getByRole('button', { name: 'Following Grid outage' })).toBeEnabled();
			await expect(page.getByRole('button', { name: 'Hide Grid outage' })).toBeEnabled();
		});

		test('Story page, 503 and offline', async ({ page, context }) => {
			await failEverything(page, 503);
			await page.goto('/shell/story/s1');
			await expect(page.getByText("This story can't be loaded right now.")).toBeVisible();
			await expect(page.getByText("The news service isn't answering. The link is fine: try again shortly.")).toBeVisible();
			await expect(page.getByRole('link', { name: '← Home' })).toBeVisible();
			await expectFits(page, width);

			await context.setOffline(true);
			await page.getByRole('button', { name: 'Try again now' }).click();
			await expect(page.getByText("You're offline")).toBeVisible();
			await expectFits(page, width);
			await context.setOffline(false);
		});

		test('Planned maintenance: the banner, Dismiss, and the unreachable state once the API is down', async ({ page }) => {
			const until = new Date(Date.now() + 2 * 3600_000).toISOString();
			let up = true;
			await page.route('**/healthz', (route) =>
				up
					? route.fulfill({
							json: { status: 'ok', version: '0.0.0', notice: 'The news service will be down for maintenance tonight.', until },
						})
					: route.abort('connectionrefused'),
			);
			await page.route('**/api/**', async (route) => {
				if (!up) return route.abort('connectionrefused');
				const url = route.request().url();
				if (url.endsWith('/api/me')) return route.fulfill({ json: { ok: true, user: { id: 'r', email: 'r@example.com' } } });
				if (url.endsWith('/api/dashboard')) return route.fulfill({ json: DASHBOARD });
				return route.fulfill({ status: 404, json: { ok: false } });
			});
			await page.goto('/shell');
			const banner = page.locator('[data-maintenance]');
			await expect(banner).toContainText('The news service will be down for maintenance tonight.');
			const dismiss = banner.getByRole('button', { name: 'Dismiss' });
			const box = (await dismiss.boundingBox())!;
			expect(box.height).toBeGreaterThanOrEqual(44);
			if (width < 640) expect(box.width).toBeGreaterThan((await banner.boundingBox())!.width * 0.8);
			// The box lines up with the header under it (Home's phone padding is a little tighter than other pages').
			const header = (await page.locator('.shell-header').boundingBox())!;
			expect(Math.abs((await banner.boundingBox())!.x - header.x)).toBeLessThanOrEqual(3);
			await expectFits(page, width);

			await dismiss.click();
			await expect(banner).toHaveCount(0);
			await page.reload();
			await expect(page.getByRole('link', { name: 'Iran talks' })).toBeVisible();
			await expect(banner).toHaveCount(0);

			up = false;
			await page.reload();
			await expect(page.getByText(UNREACHABLE)).toBeVisible();
			await expect(page.getByText(/Planned maintenance until .+\. Your stories and read places are safe\./)).toBeVisible();
			await expectFits(page, width);
		});

		test('Sign in, a network error is told apart from a wrong password', async ({ page }) => {
			let mode: 'abort' | 'wrong' = 'abort';
			await page.route('**/api/**', async (route) => {
				if (route.request().url().endsWith('/api/login')) {
					if (mode === 'abort') return route.abort('connectionrefused');
					return route.fulfill({ status: 401, json: { ok: false, error: 'Wrong email or password' } });
				}
				return route.fulfill({ status: 404, json: { ok: false } });
			});
			await page.goto('/shell/sign-in');
			await page.getByLabel('Email').fill('tester@example.com');
			await page.getByLabel('Password').fill('xxxxxxxxxx');
			await page.getByRole('button', { name: 'Sign in' }).click();
			await expect(page.getByRole('alert')).toContainText("Can't reach the news service, so you weren't signed in.");
			await expect(page.getByRole('alert')).toContainText("Your password wasn't checked.");
			await expectFits(page, width);

			mode = 'wrong';
			await page.getByLabel('Password').fill('xxxxxxxxxx');
			await page.getByRole('button', { name: 'Sign in' }).click();
			await expect(page.getByRole('alert')).toContainText('Wrong email or password');
			await expect(page.getByRole('alert')).not.toContainText("Can't reach");
		});
	});
}
