import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-458: the first sign-in picker (FirstRun, PhoneFirstRun) and Home with nothing followed
 * (HomeEmpty, PhoneHome state 1) at 1280, 390, 375 and 320. The API is routed here.
 */

const WIDTHS = [1280, 390, 375, 320] as const;
const READER = { ok: true, user: { id: 'reader', email: 'riley@example.com' }, admin: false };
const OPERATOR = { ok: true, user: { id: 'phil', email: 'phil@example.com' }, admin: true };
const PANELS = { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true };

function story(id: string, title: string, hoursAgo: number, category: [string, string], over: Record<string, unknown> = {}) {
	return {
		id,
		title,
		role: 'hub',
		status: 'developing',
		nowSummary: `Latest on ${title}, with a long enough line to wrap on a narrow screen.`,
		latestEntryAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
		latestEntryPrecision: 'time',
		newCount: 0,
		readUpTo: null,
		categories: [{ id: category[0], name: category[1] }],
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
		...over,
	};
}

const STORIES = [
	story('iran', 'Iran-US-Israel war and hostilities', 13, ['me', 'Middle East'], { status: 'active' }),
	story('israel', "Israel's election and stolen-election claims", 1, ['el', 'Elections']),
	story('border', 'US-Mexico border operations', 24, ['us', 'US politics'], { status: 'waiting' }),
	story('npv', 'National Popular Vote Interstate Compact', 13, ['el', 'Elections']),
	story('oversight', 'White House vs. Democratic oversight', 13, ['us', 'US politics']),
	story('fed', 'Fed rate path', 30, ['ec', 'Economy']),
];

const DASHBOARD = {
	ok: true,
	developing: STORIES,
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

const OVERVIEW = {
	ok: true,
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, nextAt: null, last: { ok: true, completedAt: new Date().toISOString() } },
	topics: [
		{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 1, filteredOut: 0, lastNewAt: null, keywords: [] },
		{ topicId: 'israel', name: 'Israel politics', level: 'core', shown: 1, filteredOut: 0, lastNewAt: null, keywords: [] },
	],
};

async function install(page: Page, me: unknown = READER) {
	const writes: string[] = [];
	const followed = new Set<string>();
	await page.route('**/api/me', (route) => route.fulfill({ json: me }));
	await page.route('**/api/me/settings', (route) => route.fulfill({ json: { ok: true, panels: PANELS } }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: OVERVIEW }));
	await page.route('**/api/topic-states', (route) => route.fulfill({ json: { ok: true, states: [] } }));
	// The closed-stories read Home makes before sending a first sign-in to the picker (nothing acted on).
	await page.route('**/api/stories?closed=1', (route) =>
		route.fulfill({ json: { ok: true, stories: [], hidden: [], categories: [], closedCount: 0 } }),
	);
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: null } }));
	await page.route('**/api/dashboard', (route) =>
		route.fulfill({
			json: {
				...DASHBOARD,
				developing: STORIES.map((s) => (followed.has(s.id) ? { ...s, followState: 'follow' } : s)),
			},
		}),
	);
	await page.route('**/api/**/follow-state', (route) => {
		const url = new URL(route.request().url());
		writes.push(`${route.request().method()} ${url.pathname}`);
		const match = /\/api\/stories\/([^/]+)\/follow-state/.exec(url.pathname);
		if (match?.[1] && route.request().method() === 'PUT') followed.add(decodeURIComponent(match[1]));
		return route.fulfill({ json: { ok: true, state: 'follow' } });
	});
	return { writes };
}

async function noSideScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

async function atLeast44(locator: ReturnType<Page['locator']>) {
	for (const el of await locator.all()) {
		const box = await el.boundingBox();
		if (box) expect(box.height).toBeGreaterThanOrEqual(43.5);
	}
}

for (const width of WIDTHS) {
	test.describe(`First sign-in at ${width}`, () => {
		test.beforeEach(async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
		});

		test('Home sends a first sign-in to the picker, which draws full-width 44px rows and no side scroll', async ({ page }) => {
			await install(page);
			await page.goto('/shell');
			await page.waitForURL('**/shell/welcome');
			await expect(page.getByRole('heading', { level: 1, name: 'Pick the stories you want to follow' })).toBeVisible();
			const rows = page.locator('label.row');
			await expect(rows).toHaveCount(4);
			await expect(page.getByText('+ 2 more')).toBeVisible();
			const first = (await rows.first().boundingBox())!;
			const list = (await page.locator('.list').boundingBox())!;
			expect(first.height).toBeGreaterThanOrEqual(44);
			expect(first.width).toBeGreaterThanOrEqual(list.width - 36);
			await atLeast44(rows);
			await atLeast44(page.locator('.pills .pill'));
			await atLeast44(page.locator('.foot .btn'));
			await atLeast44(page.locator('.pill.topic'));
			await expect(page.getByRole('button', { name: 'Show all' })).toBeVisible();
			await noSideScroll(page);
			// The newest update is first.
			await expect(rows.first()).toContainText("Israel's election");
			await page.getByRole('button', { name: 'Show all' }).click();
			await expect(rows).toHaveCount(6);
			await noSideScroll(page);
		});

		test('Follow goes to Home with the stories followed; Skip goes to Home with the box', async ({ page }) => {
			const { writes } = await install(page);
			await page.goto('/shell/welcome');
			await page.getByText('Iran-US-Israel war and hostilities', { exact: true }).click();
			await page.getByLabel('Iran war').check();
			await expect(page.getByText('1 story · 1 topic')).toBeVisible();
			await page.getByRole('button', { name: 'Follow 1 and go to Home' }).click();
			await page.waitForURL('**/shell');
			expect(writes.sort()).toEqual(['PUT /api/stories/iran/follow-state', 'PUT /api/topics/iran/follow-state']);
			await expect(page.getByRole('heading', { name: 'Stories · following first' })).toBeVisible();
			await expect(page.getByRole('heading', { name: 'Your stories · 0 new' })).toHaveCount(0);
			await noSideScroll(page);
		});

		test('Skip for now shows Home with the "Your stories" box, newest first, on All', async ({ page }) => {
			await install(page);
			await page.goto('/shell/welcome');
			await page.getByRole('button', { name: 'Skip for now' }).click();
			await page.waitForURL('**/shell');
			const box = page.locator('[data-area="yours"]');
			await expect(box.getByRole('heading', { name: 'Your stories · 0 new' })).toBeVisible();
			await expect(box.getByText("You're not following any stories yet.")).toBeVisible();
			const follows = box.getByRole('button', { name: /^Follow / });
			await expect(follows).toHaveCount(4);
			await expect(box.locator('li').first()).toContainText("Israel's election");
			// Home's own rule: 44px targets on a phone (the drawing's desktop Follow is 36px).
			if (width < 640) {
				await atLeast44(follows);
				await atLeast44(box.locator('.links a'));
			}
			await expect(box.getByRole('link', { name: 'Browse all 6 stories ›' })).toBeVisible();
			await expect(page.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
			await expect(page.getByRole('heading', { name: 'Stories · following first' })).toHaveCount(0);
			await noSideScroll(page);
			// Follow from the box: the box gives way to the normal Stories panel.
			await follows.first().click();
			await expect(page.getByRole('heading', { name: 'Stories · following first' })).toBeVisible();
			await expect(page.getByRole('heading', { name: 'Your stories · 0 new' })).toHaveCount(0);
			await noSideScroll(page);
		});

		test('the operator is never sent to the picker', async ({ page }) => {
			await install(page, OPERATOR);
			await page.goto('/shell');
			await expect(page.getByRole('heading', { name: 'Your stories · 0 new' })).toBeVisible();
			await page.waitForTimeout(500);
			expect(new URL(page.url()).pathname.replace(/\/$/, '')).toBe('/shell');
			await page.goto('/shell/welcome');
			await page.waitForURL(/\/shell\/?$/);
		});
	});
}
