import { expect, test, type Page } from '@playwright/test';
import { E2E_MVP_PASSWORD } from './stack/config.mjs';

/**
 * NEWS-363: the loading skeletons on Stories, Sources, All topics and topic pages, in a real
 * browser. Stories and Sources are mocked; the topic pages use the hermetic stack's seeded
 * Brief with their reads held back. Each skeleton must give way to the data without moving the
 * header or the first box, and no page may scroll sideways on a phone.
 */

const HOLD_MS = 700;

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function storyRow(id: string) {
	return {
		id,
		title: `Story ${id} with a headline of ordinary length`,
		role: 'hub',
		status: 'developing',
		nowSummary: 'Talks resume.',
		latestEntryAt: ago(30),
		latestEntryPrecision: 'time',
		newCount: 1,
		readUpTo: ago(600),
		categories: [{ id: 'el', name: 'Elections' }],
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
	};
}

const STORIES = {
	ok: true,
	stories: ['a', 'b', 'c', 'd'].map(storyRow),
	hidden: [],
	categories: [
		{ id: 'el', name: 'Elections', count: 4 },
		{ id: 'me', name: 'Middle East', count: 0 },
	],
};

function sources(range: '30d' | 'all') {
	return {
		ok: true,
		range,
		outlets: ['Times of Israel', 'Jerusalem Post', 'Ynet', 'Haaretz'].map((name, i) => ({
			name,
			group: i < 2 ? 'Israeli outlets' : null,
			citations: 10 - i,
			stories: 2,
			lastCitedAt: ago(90),
			lastCitedPrecision: 'time',
			articles: [],
		})),
	};
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function serveStories(page: Page, options: { signedOut?: boolean } = {}) {
	await page.route('**/api/me', async (route) => {
		await delay(HOLD_MS);
		if (options.signedOut) await route.fulfill({ status: 401, json: { ok: false } });
		else await route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' } } });
	});
	await page.route('**/api/stories', (route) => route.fulfill({ json: STORIES }));
}

async function serveSources(page: Page, options: { signedOut?: boolean } = {}) {
	await page.route('**/api/sources?range=*', async (route) => {
		await delay(HOLD_MS);
		if (options.signedOut) await route.fulfill({ status: 401, json: { ok: false } });
		else await route.fulfill({ json: sources(route.request().url().endsWith('all') ? 'all' : '30d') });
	});
}

/**
 * Hold the topic pages' own reads on the seeded stack: the reader's topic states, then the Brief's
 * read. Signed in, since the Brief needs it (NEWS-365), as a reader with an account who is not the
 * admin, so Follow and Hide are drawn and Add story is not. The overview is not held: the site
 * header reads it too, and its status row is not the page's.
 */
async function holdTopics(page: Page) {
	expect((await page.request.post('/api/login', { data: { password: E2E_MVP_PASSWORD } })).ok()).toBeTruthy();
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: false } }),
	);
	await page.route('**/api/topic-states', async (route) => {
		await delay(HOLD_MS);
		await route.fulfill({ json: { ok: true, states: [] } });
	});
	await page.route('**/api/batches/latest', async (route) => {
		await delay(HOLD_MS);
		await route.continue();
	});
}

async function watchShifts(page: Page) {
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
}

async function shifts(page: Page) {
	const all = await page.evaluate(
		() => (window as unknown as { __shifts: Array<{ value: number; header: boolean }> }).__shifts,
	);
	return {
		header: all.filter((shift) => shift.header).reduce((sum, shift) => sum + shift.value, 0),
		total: all.reduce((sum, shift) => sum + shift.value, 0),
	};
}

/**
 * The box's top, measured from the bottom of the site header. The header's own status row arrives
 * with its own read and can grow it a few pixels on any page; that is not the skeleton's doing.
 */
async function top(page: Page, selector: string): Promise<number> {
	return page.locator(selector).first().evaluate((el) => {
		const header = document.querySelector('header.shell-header');
		return el.getBoundingClientRect().top - (header?.getBoundingClientRect().bottom ?? 0);
	});
}

async function sideways(page: Page): Promise<boolean> {
	return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
}

type Case = {
	name: string;
	path: string;
	serve: (page: Page) => Promise<void>;
	skeleton: string;
	/** The first box under the heading, while loading and once loaded. */
	firstSkeletonBox: string;
	firstBox: string;
	loaded: (page: Page) => Promise<void>;
};

const CASES: Case[] = [
	{
		name: 'Stories',
		path: '/shell/stories',
		serve: (page) => serveStories(page),
		skeleton: '[data-skeleton-page="stories"]',
		firstSkeletonBox: '[data-skeleton-page="stories"] .box',
		firstBox: '.box.filters',
		loaded: (page) => expect(page.getByRole('heading', { name: /All stories/ })).toBeVisible(),
	},
	{
		name: 'Sources',
		path: '/shell/sources',
		serve: (page) => serveSources(page),
		skeleton: '[data-skeleton-page="sources"]',
		firstSkeletonBox: '[data-skeleton-page="sources"]',
		firstBox: '.box',
		loaded: (page) => expect(page.getByText('Times of Israel')).toBeVisible(),
	},
	{
		name: 'All topics',
		path: '/shell/topics',
		serve: holdTopics,
		skeleton: '[data-skeleton-page="topics"]',
		firstSkeletonBox: '[data-skeleton-part="pills"]',
		firstBox: 'nav[aria-label="Topics"]',
		loaded: (page) => expect(page.getByRole('heading', { level: 3, name: 'Energy grid' })).toBeVisible(),
	},
	{
		name: 'a topic page',
		path: '/shell/topics/e2e-topic-grid',
		serve: holdTopics,
		skeleton: '[data-skeleton-page="topic"]',
		firstSkeletonBox: '[data-skeleton-part="pills"]',
		firstBox: 'nav[aria-label="Topics"]',
		loaded: (page) => expect(page.locator('[data-skeleton-part]')).toHaveCount(0),
	},
];

for (const c of CASES) {
	test(`${c.name}: the skeleton gives way to the data without moving the header or the first box (NEWS-363)`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await watchShifts(page);
		await c.serve(page);
		await page.goto(c.path);
		await expect(page.locator(c.skeleton)).toBeVisible();
		await expect(page.getByRole('status').filter({ hasText: 'Loading…' })).toHaveCount(1);
		// The site header's status row lands with its own read and moves the header on every page,
		// skeleton or not (seen on Filtered too). Measure from there: only the page's swap counts.
		await page.waitForFunction(() =>
			performance
				.getEntriesByType('resource')
				.some((entry) => entry.name.includes('/api/brief/overview') && (entry as PerformanceResourceTiming).responseEnd > 0),
		);
		await page.waitForTimeout(150);
		await expect(page.locator(c.skeleton)).toBeVisible();
		await page.evaluate(() => {
			(window as unknown as { __shifts: unknown[] }).__shifts.length = 0;
		});
		const before = await top(page, c.firstSkeletonBox);
		await c.loaded(page);
		await expect(page.locator('[data-skeleton-part], [data-skeleton-page]')).toHaveCount(0);
		await expect(page.getByRole('status').filter({ hasText: 'Loading…' })).toHaveCount(0);
		const after = await top(page, c.firstBox);
		expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
		await page.waitForTimeout(300);
		const measured = await shifts(page);
		// A sub-pixel reflow when the web font swaps in can log a tiny header entry (about 0.000004).
		expect(measured.header).toBeLessThan(0.001);
		expect(measured.total).toBeLessThan(0.1);
	});

	for (const width of [390, 375, 320]) {
		test(`${c.name} at ${width}px: the held skeleton and the data never scroll sideways (NEWS-363)`, async ({ page }) => {
			await page.setViewportSize({ width, height: 844 });
			await c.serve(page);
			await page.goto(c.path);
			await expect(page.locator(c.skeleton)).toBeVisible();
			expect(await sideways(page)).toBe(false);
			await c.loaded(page);
			expect(await sideways(page)).toBe(false);
		});
	}
}

test('Stories: signed out, the skeleton gives way to the sign-in link (NEWS-363)', async ({ page }) => {
	await serveStories(page, { signedOut: true });
	await page.goto('/shell/stories');
	await expect(page.locator('[data-skeleton-page="stories"]')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Sign in to see the stories' })).toBeVisible();
	await expect(page.locator('[data-skeleton-page]')).toHaveCount(0);
});

test('Sources: signed out, the skeleton gives way to the sign-in link (NEWS-363)', async ({ page }) => {
	await serveSources(page, { signedOut: true });
	await page.goto('/shell/sources');
	await expect(page.locator('[data-skeleton-page="sources"]')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Sign in to see your sources' })).toBeVisible();
	await expect(page.locator('[data-skeleton-page]')).toHaveCount(0);
});

test('Sources: a range switch shows no skeleton and keeps the old list until the new one lands (NEWS-363)', async ({
	page,
}) => {
	await serveSources(page);
	await page.goto('/shell/sources');
	await expect(page.getByText('Times of Israel')).toBeVisible();
	await page.getByRole('button', { name: 'All time' }).click();
	await expect(page.locator('[data-skeleton-page]')).toHaveCount(0);
	await expect(page.getByText('Times of Israel')).toBeVisible();
});
