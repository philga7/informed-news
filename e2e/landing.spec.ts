import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-457: the signed-out landing page at / and the how-it-works page, at 1280, 390, 375 and
 * 320 wide with nothing scrolling sideways. The landing page loads with the API down.
 * NEWS-487: the live example story card from GET /api/public/featured, at the same widths.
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

const FEATURED = {
	id: 's-featured',
	title: 'A featured story with a fairly long title that has to wrap on a narrow phone screen',
	status: 'developing',
	cadence: 'daily',
	entryCount: 14,
	firstEntryAt: '2026-11-02T00:00:00.000Z',
	firstEntryPrecision: 'day',
	nowSummary: 'The regulator granted the waiver; carriers have not said when service starts, and no date is set.',
	entries: [
		{
			headline: 'The regulator grants the spectrum waiver after a long review of the filings',
			label: 'official',
			occurredAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
			precision: 'time',
			sources: [{ outlet: 'Federal Communications Commission', url: 'https://example.com/waiver' }],
		},
		{
			headline: 'A carrier is said to be close to a deal',
			label: 'claim_no_evidence_shown',
			occurredAt: new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString(),
			precision: 'time',
			sources: [{ outlet: 'One Outlet', url: null }],
		},
	],
};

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
			await expect(page.getByRole('region', { name: 'Example story' })).toHaveCount(0);
			await expect(page.getByRole('link', { name: 'Report an error' })).toHaveAttribute('href', '/how-it-works#report');
			await expectFits(page, width);
			if (width < 640) await expectTapTargets(page, '.hero .btn, footer a');
		});

		test('a featured story shows the live example card, and it fits', async ({ page }) => {
			await page.route('**/api/me', (route) => route.fulfill({ status: 401, json: { ok: false } }));
			await page.route('**/api/public/featured', (route) => route.fulfill({ json: FEATURED }));
			await page.goto('/');
			const card = page.getByRole('region', { name: 'Example story' });
			await expect(card).toBeVisible();
			await expect(card.getByText('live · updated 2h ago')).toBeVisible();
			await expect(card.getByText(FEATURED.title)).toBeVisible();
			await expect(card.getByRole('link', { name: 'OFFICIAL' })).toHaveAttribute('href', '/how-it-works#label-official');
			await expect(card.getByRole('link', { name: 'Federal Communications Commission' })).toHaveAttribute(
				'href',
				'https://example.com/waiver',
			);
			await expectFits(page, width);
			if (width < 640) await expectTapTargets(page, '.card a');
			if (width >= 1024) {
				// Beside the hero on a wide screen, as the Main drawing puts it.
				const hero = await page.getByRole('region', { name: 'Welcome' }).boundingBox();
				const box = await card.boundingBox();
				expect(box && hero && box.x > hero.x + hero.width - 1).toBe(true);
			}
		});

		test('with no featured story (204), the card is not shown', async ({ page }) => {
			await page.route('**/api/me', (route) => route.fulfill({ status: 401, json: { ok: false } }));
			await page.route('**/api/public/featured', (route) => route.fulfill({ status: 204 }));
			await page.goto('/');
			await expect(page.getByRole('heading', { level: 1, name: /^Follow a few situations/ })).toBeVisible();
			await expect(page.getByRole('region', { name: 'Example story' })).toHaveCount(0);
			await expectFits(page, width);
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
