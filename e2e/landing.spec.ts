import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-457: the signed-out landing page at / and the how-it-works page, at 1280, 390, 375 and
 * 320 wide with nothing scrolling sideways. The landing page loads with the API down.
 */

const WIDTHS = [1280, 390, 375, 320] as const;
const LABELS = [
	'official_ruling',
	'official',
	'on_record',
	'reported',
	'working',
	'single_outlet',
	'claim_no_new_evidence',
	'claim_no_evidence_shown',
];

async function expectFits(page: Page, width: number): Promise<void> {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow, `nothing scrolls sideways at ${width}`).toBeLessThanOrEqual(0);
}

async function expectTapTargets(page: Page, selector: string): Promise<void> {
	const heights = await page.locator(selector).evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
	expect(heights.length).toBeGreaterThan(0);
	for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
}

for (const width of WIDTHS) {
	test.describe(`at ${width}px`, () => {
		test.use({ viewport: { width, height: 800 } });

		test('signed out, / is the landing page and loads with the API down', async ({ page }) => {
			await page.route('**/api/**', (route) => route.abort('connectionrefused'));
			await page.goto('/');
			await expect(page.getByRole('heading', { level: 1, name: /^Follow a few situations/ })).toBeVisible();
			await expect(page.getByText('INVITE ONLY · EARLY TEST')).toBeVisible();
			await expect(page.getByText('inviteinformednews+informedcrewbot@mail.grokbot.com')).toBeVisible();
			await expect(page.getByText(/SpaceX/)).toHaveCount(0);
			await expect(page.getByRole('link', { name: 'Report an error' })).toHaveAttribute('href', '/how-it-works#report');
			await expectFits(page, width);
			if (width < 640) await expectTapTargets(page, '.hero .btn, footer a');
		});

		test('a 401 on the session check shows the landing page, then Sign in goes to the sign-in page', async ({ page }) => {
			await page.route('**/api/me', (route) => route.fulfill({ status: 401, json: { ok: false } }));
			await page.goto('/');
			await page.getByRole('region', { name: 'Welcome' }).getByRole('link', { name: 'Sign in' }).click();
			await expect(page).toHaveURL(/\/shell\/sign-in$/);
		});

		test('/how-it-works has every label row, no Other kinds of evidence, and fits', async ({ page }) => {
			await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { ok: false } }));
			await page.goto('/how-it-works');
			await expect(page.getByRole('heading', { level: 1, name: 'How this works' })).toBeVisible();
			for (const label of LABELS) await expect(page.locator(`#label-${label}`)).toBeVisible();
			await expect(page.getByText('Other kinds of evidence')).toHaveCount(0);
			await expect(page.getByRole('link', { name: 'How this works' }).last()).toHaveAttribute('href', '/how-it-works');
			await expectFits(page, width);
			if (width < 640) await expectTapTargets(page, '.toc nav a, footer a');
		});

		test('a label link lands on its row, and Report an error lands on the report section', async ({ page }) => {
			await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { ok: false } }));
			await page.goto('/how-it-works#label-claim_no_evidence_shown');
			await expect(page.locator('#label-claim_no_evidence_shown')).toBeInViewport();
			await page.goto('/how-it-works#report');
			await expect(page.locator('#report')).toBeInViewport();
			await expectFits(page, width);
		});
	});
}

test('nothing draws on / until the session check answers', async ({ page }) => {
	let answer: () => void = () => {};
	const held = new Promise<void>((resolve) => {
		answer = resolve;
	});
	await page.route('**/api/me', async (route) => {
		await held;
		await route.fulfill({ status: 401, json: { ok: false } });
	});
	await page.goto('/');
	await expect(page.locator('main')).toHaveText('');
	await expect(page.locator('footer')).toHaveCount(0);
	answer();
	await expect(page.getByRole('heading', { level: 1, name: /^Follow a few situations/ })).toBeVisible();
	await expect(page.locator('footer')).toHaveCount(1);
});

test('signed in, / is Home', async ({ page }) => {
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'r', email: 'r@example.com' }, admin: false } }),
	);
	await page.route('**/api/dashboard', (route) =>
		route.fulfill({
			json: {
				ok: true,
				developing: [],
				quiet: [],
				hidden: [],
				categories: [],
				trackers: { stories: [], weather: null },
				morning: { bluf: null, weather: null, market: null, osint: null },
				breaking: [],
				cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
			},
		}),
	);
	await page.goto('/');
	await expect(page.getByRole('link', { name: 'Topics', exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { level: 1, name: /^Follow a few situations/ })).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Report an error' })).toBeVisible();
});
