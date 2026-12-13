import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-390: the shell header at 1280 holds the Search button (NEWS-387) and the widest live chip
 * (NEWS-384) on one row, and reserves the status row's room from the first paint, so the header
 * neither grows nor moves when its own overview read lands.
 */

const HOLD_MS = 800;
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();
const ahead = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const STATUS = {
	ok: true,
	signedIn: true,
	keysOn: true,
	// The next run tomorrow: the widest times line, since a day other than today adds the weekday.
	refresh: { running: false, runningSince: null, nextAt: ahead(20 * 60), last: { ok: true, completedAt: ago(60) } },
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
		// The longest times line the header draws: stories, CFP, weather alerts and next.
		updates: { storiesAt: ago(60), cfpAt: ago(58), alertsAt: ago(30) },
	};
}

async function serveHome(page: Page) {
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' } } }),
	);
	await page.route('**/api/dashboard', (route) => route.fulfill({ json: dashboard() }));
	await page.route('**/api/dashboard/updates', (route) =>
		route.fulfill({ json: { ok: true, updates: dashboard().updates } }),
	);
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: STATUS }));
}

/** The seeded stack's overview, marked signed in with a run, and held back so it lands after the first paint. */
async function holdOverview(page: Page) {
	await page.route('**/api/brief/overview', async (route) => {
		const response = await route.fetch();
		const body = (await response.json()) as Record<string, unknown>;
		await delay(HOLD_MS);
		await route.fulfill({ response, json: { ...body, ...STATUS } });
	});
	await page.route('**/api/dashboard/updates', (route) =>
		route.fulfill({ json: { ok: true, updates: dashboard().updates } }),
	);
}

async function watchShifts(page: Page) {
	await page.addInitScript(() => {
		const shifts: number[] = [];
		(window as unknown as { __headerShift: number[] }).__headerShift = shifts;
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries() as unknown as Array<{
				value: number;
				hadRecentInput: boolean;
				sources?: Array<{ node?: Node | null }>;
			}>) {
				if (entry.hadRecentInput) continue;
				const inHeader = (entry.sources ?? []).some(
					(source) => source.node instanceof Element && source.node.closest('header.shell-header') !== null,
				);
				if (inHeader) shifts.push(entry.value);
			}
		}).observe({ type: 'layout-shift', buffered: true });
	});
}

test('at 1280 the header row holds Search and the widest live chip on one line (NEWS-390)', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await serveHome(page);
	await page.goto('/');
	await expect(page.locator('#shell-header-times time')).toHaveCount(4);
	await page.evaluate(() => document.fonts.ready);
	// Both slots at their drawn widths: the Search button (Main artboard, about 122px) and the widest
	// chip the header draws, written in place of whatever the page put there.
	await page.evaluate(() => {
		const fill = (name: string, html: string) => {
			const slot = document.querySelector(`[data-header-slot="${name}"]`);
			if (!slot) throw new Error(`no ${name} slot`);
			slot.innerHTML = html;
		};
		fill('search', '<span style="display:inline-block;width:122px;height:32px"></span>');
		fill(
			'live',
			'<button type="button" style="font-family:var(--font-mono);font-size:11px;padding:2px 7px;border:1px solid">OFF · AS OF 10:42 PM</button>',
		);
	});
	const tops = await page.evaluate(() => {
		const row = document.querySelector('header .top');
		if (!row) throw new Error('no header row');
		return Array.from(row.children)
			.filter((el) => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
			.flatMap((el) => (getComputedStyle(el).display === 'contents' ? Array.from(el.children) : [el]))
			.map((el) => Math.round(el.getBoundingClientRect().top));
	});
	expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(12);
	const times = page.locator('#shell-header-times');
	const line = await times.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 18);
	expect((await times.boundingBox())?.height ?? 0).toBeLessThan(line * 1.6);
});

for (const path of ['/shell/topics', '/shell/filtered']) {
	test(`on ${path} at 1280 the header does not grow or shift when its status row lands (NEWS-390)`, async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await watchShifts(page);
		await holdOverview(page);
		await page.goto(path);
		const header = page.locator('header.shell-header');
		await expect(header).toBeVisible();
		const before = await header.boundingBox();
		const navBefore = await page.locator('header nav').boundingBox();
		await expect(page.locator('header .fetch button')).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(200);
		const after = await header.boundingBox();
		const navAfter = await page.locator('header nav').boundingBox();
		expect(Math.abs((after?.height ?? 0) - (before?.height ?? 0))).toBeLessThan(0.5);
		expect(Math.abs((navAfter?.x ?? 0) - (navBefore?.x ?? 0))).toBeLessThan(0.5);
		const shift = await page.evaluate(() =>
			(window as unknown as { __headerShift: number[] }).__headerShift.reduce((a, b) => a + b, 0),
		);
		expect(shift).toBeLessThan(0.001);
	});
}
