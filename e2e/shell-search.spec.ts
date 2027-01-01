import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-387: Cmd-K search in a real browser. The page's reads are mocked; the server route has its
 * own tests (searchRoutes.test.ts).
 */

const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

const ANSWER = {
	ok: true,
	q: 'iran',
	stories: [
		{
			id: 's1',
			title: 'Iran-US-Israel war and hostilities',
			status: 'active',
			role: 'hub',
			hubTitle: null,
			newCount: 1,
			latestEntryAt: ago(13 * 60),
			latestEntryPrecision: 'time',
		},
		{
			id: 's2',
			title: 'Qatar and Pakistan talks to end the Iran war, a headline long enough to wrap on a phone',
			status: 'developing',
			role: 'branch',
			hubTitle: 'Iran-US-Israel war and hostilities',
			newCount: 0,
			latestEntryAt: ago(26 * 60),
			latestEntryPrecision: 'time',
		},
	],
	updates: [
		{
			kind: 'entry',
			label: 'Update',
			id: 'e1',
			title: 'IRGC Navy claims four oil tankers were hit near the Strait of Hormuz, a headline long enough to wrap on a phone',
			at: ago(3 * 60),
			precision: 'time',
			storyId: 's1',
			entryId: 'e1',
			url: null,
		},
		{
			kind: 'cfp_item',
			label: 'CFP',
			id: 'c1',
			title: 'Iran warns shipping companies',
			at: ago(5 * 60),
			precision: 'time',
			storyId: null,
			entryId: null,
			url: 'https://example.com/iran-warns',
		},
	],
	topics: [{ topicId: 'iran-war', name: 'Iran war', shown: 9 }],
	sources: [
		{ name: 'Iran International', citations: 3 },
		{ name: 'IRNA', citations: 2 },
	],
};

function dashboard() {
	return {
		ok: true,
		developing: [],
		quiet: [],
		hidden: [],
		categories: [],
		trackers: { stories: [], weather: null },
		morning: { bluf: null, weather: null, market: null, osint: null },
		breaking: [],
		cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
		updates: { storiesAt: ago(60), cfpAt: ago(58), alertsAt: ago(30) },
	};
}

async function serve(page: Page, options: { signedOut?: boolean; failSearch?: boolean } = {}) {
	await page.route('**/api/me', (route) =>
		options.signedOut
			? route.fulfill({ status: 401, json: { ok: false } })
			: route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' } } }),
	);
	await page.route('**/api/dashboard', (route) =>
		options.signedOut ? route.fulfill({ status: 401, json: { ok: false } }) : route.fulfill({ json: dashboard() }),
	);
	await page.route('**/api/brief/overview', (route) =>
		route.fulfill({
			json: options.signedOut
				? { ok: true, signedIn: false }
				: {
						ok: true,
						signedIn: true,
						keysOn: true,
						refresh: { running: false, runningSince: null, last: { ok: true, completedAt: ago(60) } },
					},
		}),
	);
	await page.route('**/api/search?*', (route) =>
		options.failSearch ? route.fulfill({ status: 503, json: { ok: false } }) : route.fulfill({ json: ANSWER }),
	);
}

const button = (page: Page) => page.locator('[data-header-slot="search"] button');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Search' });
const box = (page: Page) => page.getByRole('combobox', { name: 'Search stories, topics, sources' });

async function sideways(page: Page): Promise<boolean> {
	return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
}

test('Ctrl-K opens search; arrows move across groups; Enter opens the story; Esc returns focus (NEWS-387)', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await serve(page);
	await page.route('**/api/stories/s1/**', (route) => route.fulfill({ status: 404, json: { ok: false } }));
	await page.goto('/');
	await expect(button(page)).toBeVisible();
	await page.keyboard.press('Control+k');
	await expect(dialog(page)).toBeVisible();
	await expect(box(page)).toBeFocused();
	// An empty box is Go to only.
	await expect(dialog(page).getByText('Go to', { exact: true })).toBeVisible();
	await expect(dialog(page).getByRole('option')).toHaveCount(7);

	await box(page).fill('iran');
	await expect(dialog(page).getByRole('option', { name: /^Iran war Topic/ })).toBeVisible();
	await expect(dialog(page).getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
	for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
	await expect(dialog(page).getByRole('option', { name: /^Iran war Topic/ })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);

	await button(page).click();
	await expect(box(page)).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(button(page)).toBeFocused();

	await button(page).click();
	await box(page).fill('iran');
	await expect(dialog(page).getByRole('option').first()).toContainText('+1 new');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/shell\/story\/s1$/);
});

test('Updates: an entry opens its story at that entry, a CFP item its source in a new tab (NEWS-533)', async ({ page, context }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await serve(page);
	await page.route('**/api/stories/s1/**', (route) => route.fulfill({ status: 404, json: { ok: false } }));
	await context.route('https://example.com/**', (route) => route.fulfill({ body: 'source' }));
	await page.goto('/');
	await button(page).click();
	await box(page).fill('iran');
	await expect(dialog(page).getByText('Updates', { exact: true })).toBeVisible();
	const opened = context.waitForEvent('page');
	await dialog(page).getByRole('option', { name: /CFP · 5 h ago ↗/ }).click();
	expect((await opened).url()).toBe('https://example.com/iran-warns');
	await expect(dialog(page)).toBeVisible();
	await dialog(page).getByRole('option', { name: /Update · 3 h ago/ }).click();
	await expect(page).toHaveURL(/\/shell\/story\/s1\?entry=e1$/);
});

test('a failed read says Search failed. Try again. (NEWS-387)', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await serve(page, { failSearch: true });
	await page.goto('/');
	await button(page).click();
	await box(page).fill('iran');
	await expect(dialog(page).getByText('Search failed. Try again.')).toBeVisible();
});

test('signed out there is no Search button and Ctrl-K does nothing (NEWS-387)', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await serve(page, { signedOut: true });
	await page.goto('/shell/topics');
	await page.waitForLoadState('networkidle');
	await expect(button(page)).toHaveCount(0);
	await page.keyboard.press('Control+k');
	await expect(dialog(page)).toHaveCount(0);
});

test('the Search button does not move the header when it lands (NEWS-387)', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.addInitScript(() => {
		const shifts: number[] = [];
		(window as unknown as { __shift: number[] }).__shift = shifts;
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean; sources?: Array<{ node?: Node | null }> }>) {
				if (entry.hadRecentInput) continue;
				if ((entry.sources ?? []).some((s) => s.node instanceof Element && s.node.closest('header.shell-header')))
					shifts.push(entry.value);
			}
		}).observe({ type: 'layout-shift', buffered: true });
	});
	await serve(page);
	await page.route('**/api/sources?*', (route) => route.fulfill({ json: { ok: true, range: '30d', outlets: [] } }));
	await page.goto('/shell/sources');
	await expect(button(page)).toBeVisible();
	await page.waitForTimeout(300);
	const shift = await page.evaluate(() => (window as unknown as { __shift: number[] }).__shift.reduce((a, b) => a + b, 0));
	expect(shift).toBeLessThan(0.001);
});

/** Every row's height, read in one go, so a redraw cannot take a row away between two reads. */
const rowHeights = (page: Page): Promise<number[]> =>
	dialog(page)
		.getByRole('option')
		.evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));

for (const width of [390, 375, 320]) {
	test(`on a phone at ${width}px the search is a full-width sheet with 52px rows and no sideways scroll (NEWS-387)`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 800 });
		await serve(page);
		await page.goto('/');
		const b = await button(page).boundingBox();
		expect(b?.height ?? 0).toBeGreaterThanOrEqual(44);
		expect(b?.width ?? 0).toBeGreaterThanOrEqual(44);
		expect(await sideways(page)).toBe(false);
		await button(page).click();
		await expect(box(page)).toBeFocused();
		// The empty box: the seven Go to rows, which need no read.
		const options = dialog(page).getByRole('option');
		await expect(options).toHaveCount(7);
		for (const height of await rowHeights(page)) expect(height).toBeGreaterThanOrEqual(52);
		await box(page).fill('iran');
		// The Go to rows stay drawn until the answer lands (also seven rows), so wait for one of its rows.
		await expect(dialog(page).getByRole('option', { name: /^Iran war Topic/ })).toBeVisible();
		await expect(options).toHaveCount(7);
		for (const height of await rowHeights(page)) expect(height).toBeGreaterThanOrEqual(52);
		const sheet = await dialog(page).boundingBox();
		expect(sheet?.width ?? 0).toBeGreaterThanOrEqual(width - 18);
		const close = dialog(page).getByRole('button', { name: 'Close' });
		expect((await close.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
		expect(await sideways(page)).toBe(false);
		await close.click();
		await expect(dialog(page)).toHaveCount(0);
		await expect(button(page)).toBeFocused();
	});
}
