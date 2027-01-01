import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Page layout in a real browser (NEWS-315, NEWS-344). jsdom has no layout, so these
 * checks run here. The API is mocked; no database. Long strings must wrap so the page
 * never scrolls sideways and each headline keeps a usable width. At 390 and 375px the
 * phone layout approved on Dec 3 applies (PhoneHome, PhoneStories, PhoneSources).
 */

const LONG_WORD = 'Supercalifragilisticexpialidocious'.repeat(4);
const LONG_SOURCE = `${LONG_WORD} Wire Service International`;
const LONG_HEADLINE =
	'Officials confirm a long headline that runs across several lines on a narrow phone screen ' + LONG_WORD;

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function row(id: string, over: Record<string, unknown> = {}) {
	return {
		id,
		title: `${LONG_HEADLINE} ${id}`,
		role: 'hub',
		status: 'developing',
		nowSummary: `Now summary ${LONG_WORD}`,
		latestEntryAt: ago(30),
		latestEntryPrecision: 'time',
		newCount: 2,
		readUpTo: ago(600),
		// NEWS-413: Home's chips come from the Developing rows' categories.
		categories: CATEGORIES.map(({ id, name }) => ({ id, name })),
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
		...over,
	};
}

const CATEGORIES = ['Elections', 'Middle East', 'US politics', 'Economy', 'Science'].map((name, i) => ({
	id: `c${i}`,
	name,
	count: i,
}));

const dashboard = {
	ok: true,
	developing: [row('s1'), row('s2', { status: 'active', newCount: 1 })],
	// NEWS-458: an account that follows nothing sees the "Your stories" box, so the quiet story is followed.
	quiet: [row('q1', { status: 'stalled', newCount: 0, readUpTo: ago(10), followState: 'follow' })],
	hidden: [],
	categories: CATEGORIES,
	trackers: {
		stories: ['s1', 's2', 's3', 's4', 's5'].map((id) => ({ id, title: `Tracker ${id} long name`, newCount: 2 })),
		weather: { newCount: 1 },
	},
	morning: {
		bluf: null,
		weather: null,
		market: { id: 'm1', postedAt: ago(120), body: `Market ${LONG_WORD}`, link: null, data: null },
		osint: null,
	},
	breaking: [1, 2].map((n) => ({
		id: `br${n}`,
		headline: `${LONG_HEADLINE} ${n}`,
		occurredAt: ago(n * 60),
		label: 'reported',
		private: false,
		sourceName: LONG_SOURCE,
		via: LONG_SOURCE,
		url: null,
		storyId: null,
		entryId: null,
	})),
	cfp: {
		items: [1, 2, 3].map((n) => ({
			id: `cfp${n}`,
			roundupAt: ago(n * 30),
			title: `${LONG_HEADLINE} ${n}`,
			url: null,
			topic: 'Iran',
			sourceName: LONG_SOURCE,
			status: 'working',
		})),
		newCount: 3,
		readUpTo: null,
		footer: null,
	},
	updates: { storiesAt: ago(30), cfpAt: ago(30), alertsAt: ago(45) },
};

const overview = {
	ok: true,
	version: 'e2e',
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, last: { ok: true, startedAt: ago(40), completedAt: ago(35), error: null } },
	topics: [],
};

const stories = {
	ok: true,
	stories: [row('a'), row('b', { status: 'active', newCount: 1 }), row('c', { status: 'stalled', newCount: 0 })],
	hidden: [],
	categories: CATEGORIES,
};

const sources = {
	ok: true,
	range: '30d',
	outlets: [1, 2, 3].map((n) => ({
		name: `${LONG_SOURCE} ${n}`,
		group: `Group with a long name ${n}`,
		citations: 10 + n,
		stories: n,
		lastCitedAt: ago(60 * 24 * 10),
		lastCitedPrecision: 'time',
		articles: [
			{ title: LONG_HEADLINE, url: 'https://example.com/a', storyId: 'a', storyTitle: LONG_HEADLINE, citedAt: ago(90), citedPrecision: 'time', note: null },
		],
	})),
};

async function mockApi(page: Page): Promise<void> {
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: true } }));
	// Every panel on: Stories and Quiet are opt-in (NEWS-518).
	await page.route('**/api/me/settings', (route) =>
		route.fulfill({ json: { ok: true, panels: { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true, morning: true } } }),
	);
	await page.route('**/api/dashboard', (route) => route.fulfill({ json: dashboard }));
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: dashboard.updates } }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: overview }));
	await page.route('**/api/topics/state**', (route) => route.fulfill({ json: { ok: true, topics: [] } }));
	await page.route('**/api/stories', (route) => route.fulfill({ json: stories }));
	await page.route('**/api/sources**', (route) => route.fulfill({ json: sources }));
}

async function noSidewaysScroll(page: Page): Promise<void> {
	// Measure after the web fonts are in, so the check sees the final layout.
	await page.evaluate(async () => {
		await document.fonts.ready;
	});
	const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(over, 'the page scrolls sideways').toBeLessThanOrEqual(0);
}

async function box(locator: Locator) {
	const b = await locator.boundingBox();
	if (!b) throw new Error('not laid out');
	return b;
}

const sameLine = (a: { y: number; height: number }, b: { y: number; height: number }) =>
	Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) <= 12;

/** Each page, and the long text whose width it must keep (Sources lists outlets, not headlines). */
const PAGES = [
	{ path: '/', ready: (page: Page) => page.getByRole('heading', { name: 'Stories · following first' }), text: LONG_HEADLINE },
	{ path: '/shell/stories', ready: (page: Page) => page.getByRole('heading', { level: 1, name: 'Stories' }), text: LONG_HEADLINE },
	{ path: '/shell/sources', ready: (page: Page) => page.getByRole('heading', { level: 1, name: 'Sources' }), text: LONG_SOURCE },
];

for (const width of [375, 390, 640, 1280]) {
	for (const { path, ready, text } of PAGES) {
		test(`${path} at ${width}px: no sideways scroll, headlines keep a usable width`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await mockApi(page);
			await page.goto(path);
			await expect(ready(page)).toBeVisible();
			await noSidewaysScroll(page);
			const headlines = page.getByText(text.slice(0, 40));
			// The page heading can draw before the list rows: wait for a row first.
			await expect(headlines.first()).toBeVisible();
			const count = await headlines.count();
			expect(count).toBeGreaterThan(0);
			for (let i = 0; i < count; i += 1) {
				const h = headlines.nth(i);
				if (!(await h.isVisible())) continue;
				expect((await box(h)).width, `headline ${i} is squeezed`).toBeGreaterThanOrEqual(Math.min(160, width / 3));
			}
		});
	}
}

for (const width of [375, 390]) {
	test.describe(`phone layout at ${width}px (NEWS-344)`, () => {
		test.beforeEach(async ({ page }) => {
			await page.setViewportSize({ width, height: 844 });
			await mockApi(page);
		});

		test('header: name and Refresh on one line, the four links below, the times as one line that opens', async ({ page }) => {
			await page.goto('/');
			await expect(page.getByRole('heading', { name: 'Stories · following first' })).toBeVisible();
			const header = page.locator('header.shell-header');
			const name = header.getByText('informed-news', { exact: true });
			const refresh = header.getByRole('button', { name: 'Refresh' });
			expect(sameLine(await box(name), await box(refresh))).toBe(true);
			expect((await box(refresh)).height).toBeGreaterThanOrEqual(44);
			for (const label of ['Home', 'Stories', 'Topics', 'Sources']) {
				const link = header.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: label });
				const b = await box(link);
				expect(b.height, `${label} tap height`).toBeGreaterThanOrEqual(44);
				expect(b.y).toBeGreaterThan((await box(name)).y);
			}
			const fold = header.locator('[data-times-fold]');
			await expect(fold).toContainText('Updated');
			await expect(fold).toHaveAttribute('aria-expanded', 'false');
			expect((await box(fold)).height).toBeGreaterThanOrEqual(44);
			expect((await box(fold)).height).toBeLessThan(64);
			await expect(header.getByText(/weather alerts/)).toBeHidden();
			await fold.click();
			await expect(fold).toHaveAttribute('aria-expanded', 'true');
			await expect(header.getByText(/weather alerts/)).toBeVisible();
			await expect(header.getByRole('button', { name: /menu/i })).toHaveCount(0);
			await noSidewaysScroll(page);
		});

		test('dashboard: blocks in the phone order, Quiet last', async ({ page }) => {
			await page.goto('/');
			const top = async (name: RegExp) => (await box(page.getByRole('heading', { name }).first())).y;
			// The Round 4 phone order (NEWS-382): trackers, feed, Morning, Developing, Topics, CFP, Quiet.
			const order = [/^Breaking|^What's moving/, /^Morning/, /^Stories · following first/, /^Topics/, /^CFP/, /^Quiet/];
			let previous = -1;
			for (const name of order) {
				const y = await top(name);
				expect(y, `${name} is out of order`).toBeGreaterThan(previous);
				previous = y;
			}
		});

		test('dashboard: the trackers line and the pills swipe in their own strip, with 44px targets', async ({ page }) => {
			await page.goto('/');
			await expect(page.getByRole('heading', { name: 'Stories · following first' })).toBeVisible();
			const trackers = page.locator('[data-swipe="trackers"]');
			const pills = page.locator('[data-swipe="pills"]').first();
			for (const strip of [trackers, pills]) {
				await expect(strip).toHaveCSS('overflow-x', 'auto');
				const items = strip.locator('a, button');
				const n = await items.count();
				expect(n).toBeGreaterThan(1);
				const first = await box(items.first());
				for (let i = 0; i < n; i += 1) {
					const b = await box(items.nth(i));
					expect(b.height).toBeGreaterThanOrEqual(44);
					expect(Math.abs(b.y - first.y)).toBeLessThanOrEqual(2);
				}
			}
			const strip = await trackers.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
			expect(strip.scroll).toBeGreaterThan(strip.client);
			await noSidewaysScroll(page);
		});

		test('story rows: status, +N and time on top, the headline below at full width', async ({ page }) => {
			for (const path of ['/', '/shell/stories']) {
				await page.goto(path);
				// On Home the story with news is also a row of What's moving (NEWS-383); this checks Developing.
				const text = `${LONG_HEADLINE} ${path === '/' ? 's1' : 'a'}`;
				const rowEl = page
					.locator('[data-story-row]')
					.filter({ has: page.getByText(text, { exact: true }) })
					.first();
				const headline = rowEl.getByText(text, { exact: true });
				await expect(headline).toBeVisible();
				const status = await box(rowEl.getByText('Developing', { exact: true }).first());
				const plus = await box(rowEl.getByText('+2 new'));
				const h = await box(headline);
				expect(sameLine(status, plus)).toBe(true);
				expect(h.y).toBeGreaterThan(status.y + status.height - 2);
				const r = await box(rowEl);
				expect(h.width).toBeGreaterThan(r.width * 0.7);
			}
		});

		test('Stories: pills swipe and Follow and Hide are 44px tall', async ({ page }) => {
			await page.goto('/shell/stories');
			await expect(page.getByRole('heading', { level: 1, name: 'Stories' })).toBeVisible();
			await expect(page.locator('[data-swipe="pills"]').first()).toHaveCSS('overflow-x', 'auto');
			for (const name of [/^Follow /, /^Hide /]) {
				const button = page.getByRole('button', { name }).first();
				expect((await box(button)).height).toBeGreaterThanOrEqual(44);
			}
			await noSidewaysScroll(page);
		});

		test('Sources: outlet and group on one line, then citations, stories and date on one even line', async ({ page }) => {
			await page.goto('/shell/sources');
			const summary = page.locator('details.outlet summary').first();
			await expect(summary).toBeVisible();
			const name = await box(summary.locator('.name'));
			const group = await box(summary.locator('.group-box'));
			const nums = summary.locator('.num');
			const cites = await box(nums.nth(0));
			const storyCount = await box(nums.nth(1));
			const when = await box(summary.locator('.when'));
			expect(sameLine(name, group) || group.y < cites.y).toBe(true);
			expect(cites.y).toBeGreaterThan(name.y);
			expect(sameLine(cites, storyCount) && sameLine(cites, when)).toBe(true);
			expect((await box(summary)).height).toBeGreaterThanOrEqual(44);
			await noSidewaysScroll(page);
		});
	});
}
