import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-408: Stories' "Include closed (N)" (NEWS-404) follows the address. Checking it adds
 * ?closed=1 and lists closed rows; unchecking removes both; ?closed=1 opens it checked; Back,
 * Forward and the header's Stories link keep the box and the list in step with the address; a
 * chosen ?category= survives. A closed row and a closed story page fit at 1280, 390, 375 and 320.
 * Unit tests can't drive this: page.url isn't reactive under jsdom.
 */

const NOW = new Date('2026-12-14T15:00:00.000Z');

// The closed day is drawn in the browser's zone; pin it so "Sat Dec 12" holds on any machine.
test.use({ timezoneId: 'UTC' });
const WORLD = { id: 'world', name: 'World' };
const IRAN = { id: 'iran', name: 'Iran' };

const story = (id: string, partial: Record<string, unknown> = {}) => ({
	id,
	title: `Story ${id}`,
	role: 'hub',
	status: 'developing',
	nowSummary: `Now line for ${id}.`,
	latestEntryAt: '2026-12-14T12:00:00.000Z',
	latestEntryPrecision: 'time',
	newCount: 0,
	readUpTo: '2026-12-14T13:00:00.000Z',
	categories: [],
	followState: null,
	hubTitle: null,
	hubId: null,
	private: false,
	...partial,
});

const CLOSED = story('gaza-isf', {
	title: 'Gaza stabilisation force: the mandate talks with a long title that has to wrap on a phone',
	status: 'closed',
	closedAt: '2026-12-12T17:00:00.000Z',
	latestEntryAt: '2026-12-11T12:00:00.000Z',
	nowSummary: 'Talks ended without a signed text; the force was not formed.',
	categories: [WORLD],
});

const OPEN = [story('iran-talks', { categories: [IRAN] }), story('world-desk', { categories: [WORLD] })];

function stories(closed: boolean) {
	return {
		ok: true,
		stories: closed ? [...OPEN, CLOSED] : OPEN,
		hidden: [],
		categories: [
			{ id: 'world', name: 'World', count: closed ? 2 : 1 },
			{ id: 'iran', name: 'Iran', count: 1 },
		],
		closedCount: 1,
	};
}

const TIMELINE = {
	ok: true,
	id: CLOSED.id,
	role: 'hub',
	status: 'closed',
	title: CLOSED.title,
	nowSummary: CLOSED.nowSummary,
	nowUpdatedAt: '2026-12-12T17:00:00.000Z',
	closedAt: '2026-12-12T17:00:00.000Z',
	cadence: null,
	hubId: null,
	hubTitle: null,
	categories: [WORLD],
	private: false,
	hasAccount: true,
	followState: null,
	readUpTo: null,
	lastOpenedAt: null,
	unchangedNote: null,
	earlierSummary: null,
	entries: [],
};

async function serve(page: Page): Promise<string[]> {
	const reads: string[] = [];
	await page.clock.install({ time: NOW });
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' } } }),
	);
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true, signedIn: true } }));
	await page.route(/\/api\/stories(\?.*)?$/, (route) => {
		const url = new URL(route.request().url());
		reads.push(`${url.pathname}${url.search}`);
		return route.fulfill({ json: stories(url.searchParams.get('closed') === '1') });
	});
	await page.route('**/api/stories/*/timeline', (route) => route.fulfill({ json: TIMELINE }));
	await page.route('**/api/stories/*/rail', (route) => route.fulfill({ json: { ok: true, items: [] } }));
	await page.route('**/api/stories/*/read-marker', (route) => route.fulfill({ json: { ok: true } }));
	return reads;
}

const toggle = (page: Page) => page.getByRole('checkbox', { name: 'Include closed (1)' });
const closedRow = (page: Page) => page.locator('article').filter({ hasText: CLOSED.title });

test('checking Include closed adds ?closed=1 and the closed rows; unchecking removes both (NEWS-408)', async ({ page }) => {
	const reads = await serve(page);
	await page.goto('/shell/stories');
	await expect(toggle(page)).not.toBeChecked();
	await expect(page.getByText('Story iran-talks')).toBeVisible();
	await expect(closedRow(page)).toHaveCount(0);

	await toggle(page).check();
	await expect(page).toHaveURL(/\/shell\/stories\?closed=1$/);
	await expect(closedRow(page)).toHaveCount(1);
	expect(reads).toContain('/api/stories?closed=1');

	await toggle(page).uncheck();
	await expect(page).toHaveURL(/\/shell\/stories$/);
	await expect(closedRow(page)).toHaveCount(0);
	expect(reads.at(-1)).toBe('/api/stories');
});

test('?closed=1 opens checked; Back, Forward and the header Stories link keep the box with the address (NEWS-408)', async ({ page }) => {
	await serve(page);
	await page.goto('/shell/stories?closed=1');
	await expect(toggle(page)).toBeChecked();
	await expect(closedRow(page)).toHaveCount(1);

	// Into the closed story and Back: this remounts the page, so it checks the opening state.
	// The same-route steps after it (the header link, Back, Forward) test the address effect.
	await closedRow(page).getByRole('link').first().click();
	await expect(page).toHaveURL(/\/shell\/story\/gaza-isf/);
	await expect(page.getByRole('region', { name: 'Closed' })).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL(/\/shell\/stories\?closed=1$/);
	await expect(toggle(page)).toBeChecked();
	await expect(closedRow(page)).toHaveCount(1);

	// The header's Stories link is the plain address: unchecked, no closed rows.
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Stories' }).click();
	await expect(page).toHaveURL(/\/shell\/stories$/);
	await expect(toggle(page)).not.toBeChecked();
	await expect(closedRow(page)).toHaveCount(0);

	// Back to ?closed=1 and Forward to the plain address again.
	await page.goBack();
	await expect(page).toHaveURL(/\/shell\/stories\?closed=1$/);
	await expect(toggle(page)).toBeChecked();
	await expect(closedRow(page)).toHaveCount(1);
	await page.goForward();
	await expect(page).toHaveURL(/\/shell\/stories$/);
	await expect(toggle(page)).not.toBeChecked();
	await expect(closedRow(page)).toHaveCount(0);

	// A reload of ?closed=1 opens it checked.
	await page.goto('/shell/stories?closed=1');
	await page.reload();
	await expect(toggle(page)).toBeChecked();
	await expect(closedRow(page)).toHaveCount(1);
});

test('a chosen ?category= survives toggling Include closed, both ways (NEWS-408)', async ({ page }) => {
	await serve(page);
	await page.goto('/shell/stories?category=world');
	const world = page.getByRole('group', { name: 'Category' }).getByRole('button', { name: /^World/ });
	await expect(world).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByText('Story iran-talks')).toHaveCount(0);

	await toggle(page).check();
	await expect(page).toHaveURL(/\/shell\/stories\?category=world&closed=1$/);
	await expect(world).toHaveAttribute('aria-pressed', 'true');
	await expect(closedRow(page)).toHaveCount(1);
	await expect(page.getByText('Story iran-talks')).toHaveCount(0);

	await toggle(page).uncheck();
	await expect(page).toHaveURL(/\?category=world$/);
	await expect(world).toHaveAttribute('aria-pressed', 'true');
	await expect(closedRow(page)).toHaveCount(0);
	await expect(page.getByText('Story world-desk')).toBeVisible();
});

async function noSidewaysScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of [1280, 390, 375, 320]) {
	test(`at ${width}: a closed row and a closed story page fit, with no sideways scroll (NEWS-408)`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await serve(page);
		await page.goto('/shell/stories?closed=1');
		const row = closedRow(page);
		await expect(row).toHaveCount(1);
		await expect(row.locator('.badge', { hasText: 'Closed' })).toHaveAttribute('data-status', 'closed');
		await expect(row).toContainText('Closed Sat Dec 12');
		await expect(row).toContainText('last entry');
		await expect(row).toContainText(`FINAL ${CLOSED.nowSummary}`);
		const box = (await row.boundingBox())!;
		expect(box.x + box.width).toBeLessThanOrEqual(width);
		await noSidewaysScroll(page);

		await page.goto(`/shell/story/${CLOSED.id}`);
		const status = page.locator('.header-line .status');
		await expect(status).toHaveText('Closed');
		await expect(status).toHaveAttribute('data-status', 'closed');
		const closed = page.getByRole('region', { name: 'Closed' });
		await expect(closed).toContainText('Closed Sat Dec 12, 2026');
		await expect(closed).toContainText('no more checks');
		await expect(closed).toContainText(`FINAL ${CLOSED.nowSummary}`);
		await expect(page.locator('.now-box')).toHaveCount(0);
		const crumbs = page.getByRole('navigation', { name: /breadcrumb/i });
		await expect(crumbs.getByRole('link', { name: 'Stories' })).toHaveAttribute('href', '/shell/stories?closed=1');
		await noSidewaysScroll(page);
	});
}
