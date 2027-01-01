import { expect, test, type Page } from '@playwright/test';
import { E2E_MVP_PASSWORD } from './stack/config.mjs';

/**
 * `/` is the shell dashboard. The older Brief is at `/brief`.
 * `/shell` and its pages stay where they are (NEWS-348).
 */

const dashboard = {
	ok: true,
	developing: [],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

async function signedOut(page: Page) {
	await page.route('**/api/me', (route) => route.fulfill({ status: 401, json: { ok: false } }));
}

async function signedIn(page: Page) {
	await page.unroute('**/api/me');
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: true } }),
	);
	await page.route('**/api/dashboard', (route) => route.fulfill({ json: dashboard }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true } }));
}

test('opening / shows the landing page signed out, Home signed in, and the address stays /', async ({ page }) => {
	await signedOut(page);
	await page.goto('/');
	expect(new URL(page.url()).pathname).toBe('/');
	// NEWS-457: signed out, / is the landing page; the sign-in prompt is on the other signed-out routes.
	await expect(page.getByRole('heading', { level: 1, name: /^Follow a few stories/ })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Sign in to see the dashboard' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Add story' })).toHaveCount(0);
	await expect(page.locator('body')).toHaveCSS('margin', '0px');
	await page.goto('/shell');
	await expect(page.getByRole('link', { name: 'Sign in to see the dashboard' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/shell');
	await expect(page.getByRole('link', { name: 'Topics' })).toHaveAttribute('href', '/shell/topics');

	await signedIn(page);
	await page.goto('/');
	expect(new URL(page.url()).pathname).toBe('/');
	await expect(page.getByRole('heading', { name: /^What's moving/ })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Sign in to see the dashboard' })).toHaveCount(0);
});

test('the older Brief address goes to All topics, which keeps the Brief tools (NEWS-312)', async ({ page }) => {
	// NEWS-365: the Brief is there signed in only.
	expect((await page.request.post('/api/login', { data: { password: E2E_MVP_PASSWORD } })).ok()).toBeTruthy();
	// NEWS-445: Add story is the admin's.
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: null, admin: true } }));
	await page.goto('/brief');
	await expect(page).toHaveURL('/shell/topics');
	await expect(page.getByRole('heading', { name: 'All topics' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add story' })).toBeVisible();
	await expect(page.locator('body')).toHaveCSS('margin', '0px');
});

test('/shell pages and story links still open', async ({ page }) => {
	await signedOut(page);
	await page.goto('/shell');
	expect(new URL(page.url()).pathname).toBe('/shell');
	await expect(page.getByRole('link', { name: 'Sign in to see the dashboard' })).toBeVisible();

	await page.goto('/shell/topics');
	await expect(page.getByRole('heading', { name: 'All topics' })).toBeVisible();

	// NEWS-465: the old Edit topics address answers a signed-out viewer with the not-found words.
	await page.goto('/shell/topics/edit');
	await expect(page.getByRole('heading', { level: 1, name: '404' })).toBeVisible();

	// NEWS-572: Filtered out is gone.
	await page.goto('/shell/filtered');
	await expect(page.getByRole('heading', { level: 1, name: '404' })).toBeVisible();

	await page.goto('/shell/sign-in');
	await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

	await page.goto('/shell/story/story-1');
	expect(new URL(page.url()).pathname).toBe('/shell/story/story-1');
	await expect(page.getByRole('link', { name: 'Sign in to see this story' })).toHaveAttribute(
		'href',
		'/shell/sign-in?next=%2Fshell%2Fstory%2Fstory-1',
	);
	await expect(page.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/shell');
});

/** The Round 4 feed-first layout (NEWS-382) and its loading skeleton (NEWS-362). */

const story = {
	id: 'story-1',
	title: 'Iran talks',
	role: 'hub',
	status: 'developing',
	nowSummary: 'Talks resume in Doha.',
	latestEntryAt: '2026-11-12T14:00:00.000Z',
	latestEntryPrecision: 'time',
	newCount: 2,
	readUpTo: '2026-11-12T03:00:00.000Z',
	categories: [],
	followState: null,
	hubTitle: null,
	hubId: null,
	private: false,
};

const fullDashboard = {
	...dashboard,
	developing: [story],
	// NEWS-458: an account that follows nothing sees the "Your stories" box, so one quiet story is followed.
	quiet: [{ ...story, id: 'story-2', title: 'Fed rates', newCount: 0, nowSummary: 'Waiting.', followState: 'follow' }],
};

const PHONE_ORDER = ['trackers', 'moving', 'morning', 'developing', 'topics', 'cfp', 'quiet'];

/** Every panel on: Stories and Quiet are opt-in (NEWS-518). */
const ALL_PANELS = { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true, morning: true };

async function serveHome(page: Page, delayMs = 0, panels: Record<string, boolean> = ALL_PANELS) {
	await page.route('**/api/me/settings', (route) => route.fulfill({ json: { ok: true, panels } }));
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: true } }),
	);
	await page.route('**/api/dashboard', async (route) => {
		if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
		await route.fulfill({ json: fullDashboard });
	});
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true } }));
}

async function areaBoxes(page: Page) {
	return page.evaluate(() =>
		Array.from(document.querySelectorAll<HTMLElement>('[data-area]'))
			.filter((el) => !el.closest('[data-skeleton-page]'))
			.map((el) => {
				const box = el.getBoundingClientRect();
				return { area: el.dataset.area ?? '', x: box.left, y: box.top, width: box.width };
			}),
	);
}

async function sideways(page: Page): Promise<boolean> {
	return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
}

for (const width of [1280, 960]) {
	test(`Home at ${width} is trackers, the Morning strip, then the feed and Stories beside Topics, CFP and Quiet (NEWS-382)`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await serveHome(page);
		await page.goto('/');
		await expect(page.getByRole('heading', { name: 'Stories · following first' })).toBeVisible();
		const boxes = Object.fromEntries((await areaBoxes(page)).map((box) => [box.area, box]));
		expect(boxes.morning.y).toBeGreaterThan(boxes.trackers.y);
		expect(boxes.moving.y).toBeGreaterThan(boxes.morning.y);
		expect(boxes.developing.y).toBeGreaterThan(boxes.moving.y);
		expect(boxes.topics.x).toBeGreaterThan(boxes.moving.x + boxes.moving.width - 1);
		expect(boxes.cfp.y).toBeGreaterThan(boxes.topics.y);
		expect(boxes.quiet.y).toBeGreaterThan(boxes.cfp.y);
		// 1.65fr : 1fr, give or take the gap.
		expect(boxes.moving.width / boxes.topics.width).toBeGreaterThan(1.5);
		expect(boxes.moving.width / boxes.topics.width).toBeLessThan(1.8);
		await expect(page.locator('[data-area="quiet"] details')).not.toHaveAttribute('open', '');
		expect(await sideways(page)).toBe(false);
	});
}

for (const width of [959, 640, 390, 375, 320]) {
	test(`Home at ${width}px keeps one column in the phone order with no sideways scroll (NEWS-382)`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await serveHome(page);
		await page.goto('/');
		await expect(page.getByRole('heading', { name: 'Stories · following first' })).toBeVisible();
		const boxes = await areaBoxes(page);
		const byTop = [...boxes].sort((a, b) => a.y - b.y).map((box) => box.area);
		expect(byTop).toEqual(PHONE_ORDER);
		// NEWS-391: the DOM (tab and screen-reader) order is the visual order.
		expect(boxes.map((box) => box.area)).toEqual(PHONE_ORDER);
		expect(await sideways(page)).toBe(false);
	});
}

test('Tab moves through the Home blocks in the phone order at 390px (NEWS-391)', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 900 });
	await serveHome(page);
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Stories · following first' })).toBeVisible();
	const seen: string[] = [];
	// One pass through the page: stop when focus wraps back to a block already left behind.
	for (let i = 0; i < 80; i += 1) {
		await page.keyboard.press('Tab');
		const area = await page.evaluate(
			() => (document.activeElement?.closest('[data-area]') as HTMLElement | null)?.dataset.area ?? null,
		);
		if (area === null || seen.at(-1) === area) continue;
		if (seen.includes(area)) break;
		seen.push(area);
	}
	expect(seen.length).toBeGreaterThan(2);
	// Each block is reached in the phone order (blocks with nothing to focus are skipped).
	expect(seen).toEqual(PHONE_ORDER.filter((area) => seen.includes(area)));
});

test('the skeleton gives way to the data without moving the header (NEWS-362)', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.addInitScript(() => {
		const shifts: Array<{ value: number; header: boolean }> = [];
		(window as unknown as { __shifts: typeof shifts }).__shifts = shifts;
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries() as unknown as Array<{
				value: number;
				hadRecentInput: boolean;
				sources?: Array<{ node?: Node | null }>;
			}>) {
				if (entry.hadRecentInput) continue;
				const header = (entry.sources ?? []).some(
					(source) => source.node instanceof Element && source.node.closest('header') !== null,
				);
				shifts.push({ value: entry.value, header });
			}
		}).observe({ type: 'layout-shift', buffered: true });
	});
	// The panels a new account starts with, which is what the skeleton draws (NEWS-518).
	await serveHome(page, 600, { ...ALL_PANELS, stories: false, quiet: false });
	await page.goto('/');
	await expect(page.locator('[data-skeleton-page="home"]')).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('Loading…');
	await expect(page.getByRole('heading', { name: /^What's moving/ })).toBeVisible();
	await expect(page.locator('[data-skeleton-page]')).toHaveCount(0);
	await page.waitForTimeout(300);
	const shifts = await page.evaluate(() => (window as unknown as { __shifts: Array<{ value: number; header: boolean }> }).__shifts);
	// A sub-pixel reflow when the web font swaps in can log a tiny header entry (about 0.000004);
	// anything a reader could see is far above 0.001.
	const headerShift = shifts.filter((shift) => shift.header).reduce((sum, shift) => sum + shift.value, 0);
	expect(headerShift).toBeLessThan(0.001);
	expect(shifts.reduce((sum, shift) => sum + shift.value, 0)).toBeLessThan(0.1);
});

test('the story page shows its skeleton, then the sign-in link when signed out (NEWS-362)', async ({ page }) => {
	await page.route('**/api/me', async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 600));
		await route.fulfill({ status: 401, json: { ok: false } });
	});
	await page.goto('/shell/story/story-1');
	await expect(page.locator('[data-skeleton-page="story"]')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Sign in to see this story' })).toBeVisible();
	await expect(page.locator('[data-skeleton-page]')).toHaveCount(0);
});
