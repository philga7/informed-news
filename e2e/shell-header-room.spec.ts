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
	// NEWS-445: Refresh is the admin's; a test that routes /api/me itself overrides this.
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: null, admin: true } }));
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

type HeaderMove = { at: number; value: number; sources: Array<{ node: string; from: string; to: string }> };

/**
 * NEWS-412: every layout shift that moved the header, or might have, with what moved, so a
 * failure says so. An entry counts when a source is in the header (a text node by its parent),
 * and also when the header cannot be ruled out: no sources, a source whose node is gone, or a
 * full list of sources (Chrome names at most five, so a header part may be the one left out).
 */
async function watchHeaderMoves(page: Page) {
	await page.addInitScript(() => {
		const moves: unknown[] = [];
		(window as unknown as { __headerMoves: unknown[] }).__headerMoves = moves;
		const box = (r: DOMRectReadOnly) => `x${r.x} y${r.y} ${r.width}x${r.height}`;
		const element = (node?: Node | null) => (node instanceof Element ? node : (node?.parentElement ?? null));
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries() as unknown as Array<{
				startTime: number;
				value: number;
				hadRecentInput: boolean;
				sources?: Array<{ node?: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }>;
			}>) {
				if (entry.hadRecentInput) continue;
				const sources = entry.sources ?? [];
				const mayBeHeader =
					sources.length === 0 ||
					sources.length >= 5 ||
					sources.some((source) => {
						const el = element(source.node);
						return !el?.isConnected || el.closest('header.shell-header') !== null;
					});
				if (!mayBeHeader) continue;
				moves.push({
					at: entry.startTime,
					value: entry.value,
					sources: sources.map((source) => ({
						node: element(source.node)?.outerHTML.slice(0, 120) ?? 'no node',
						from: box(source.previousRect),
						to: box(source.currentRect),
					})),
				});
			}
		}).observe({ type: 'layout-shift', buffered: true });
	});
}

/**
 * Two widest rows, on a fixed clock in the browser's zone (two-digit hours throughout):
 * - the grill's case: every time from today but the next run (tomorrow, so "Sun"), and the
 *   widest chip, OFF · AS OF 10:42 PM;
 * - just after midnight: every time from yesterday, each with its weekday, and the LIVE chip.
 * The rarer mix of both (the stream off just after midnight) may fold the times under the row.
 */
const ROWS = [
	{
		name: 'today\'s times and OFF · AS OF 10:42 PM',
		now: '2026-12-12T22:50:00',
		times: { storiesAt: '2026-12-12T22:00:00', cfpAt: '2026-12-12T22:02:00', alertsAt: '2026-12-12T21:59:00', nextAt: '2026-12-13T09:00:00' },
		chip: 'OFF · AS OF 10:42 PM',
		weekdays: 1,
	},
	{
		name: "yesterday's times and LIVE",
		now: '2026-12-13T00:30:00',
		times: { storiesAt: '2026-12-12T22:00:00', cfpAt: '2026-12-12T22:02:00', alertsAt: '2026-12-12T21:59:00', nextAt: '2026-12-13T09:00:00' },
		chip: 'LIVE',
		weekdays: 3,
	},
];

for (const row of ROWS) {
	test(`at 1280 the header row holds Search and the chip on one line: ${row.name} (NEWS-390)`, async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		// Local wall-clock times in the browser's zone.
		await page.clock.setFixedTime(new Date(row.now));
		const local = (wall: string) => page.evaluate((w) => new Date(w).toISOString(), wall);
		const times = {
			storiesAt: await local(row.times.storiesAt),
			cfpAt: await local(row.times.cfpAt),
			alertsAt: await local(row.times.alertsAt),
		};
		await page.route('**/api/me', (route) =>
			route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: true } }),
		);
		await page.route('**/api/dashboard', (route) => route.fulfill({ json: { ...dashboard(), updates: times } }));
		await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: times } }));
		const nextAt = await local(row.times.nextAt);
		await page.route('**/api/brief/overview', (route) =>
			route.fulfill({ json: { ...STATUS, refresh: { ...STATUS.refresh, nextAt } } }),
		);
		await page.goto('/');
		await expect(page.locator('#shell-header-times time')).toHaveCount(4);
		await expect(page.locator('#shell-header-times')).toContainText(/(Sun|Sat)/);
		await page.evaluate(() => document.fonts.ready);
		// The real Search button (on Linux its hint reads "Ctrl K", wider than the Mac's "⌘K") and the chip.
		await expect(page.locator('[data-header-slot="search"] button')).toContainText('Ctrl K');
		await page.evaluate((chip) => {
			const fill = (name: string, html: string) => {
				const slot = document.querySelector(`[data-header-slot="${name}"]`);
				if (!slot) throw new Error(`no ${name} slot`);
				slot.innerHTML = html;
			};
			fill(
				'live',
				`<button type="button" style="font-family:var(--font-mono);font-size:11px;padding:2px 7px;border:1px solid">${chip}</button>`,
			);
		}, row.chip);
		const weekdays = await page.locator('#shell-header-times time').evaluateAll((els) =>
			els.filter((el) => /^[A-Z][a-z]{2} /.test(el.textContent ?? '')).length,
		);
		expect(weekdays).toBe(row.weekdays);
		const tops = await page.evaluate(() => {
			const top = document.querySelector('header .top');
			if (!top) throw new Error('no header row');
			return Array.from(top.children)
				.filter((el) => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
				.flatMap((el) => (getComputedStyle(el).display === 'contents' ? Array.from(el.children) : [el]))
				.map((el) => Math.round(el.getBoundingClientRect().top));
		});
		expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(12);
		const line = page.locator('#shell-header-times');
		const height = await line.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 18);
		expect((await line.boundingBox())?.height ?? 0).toBeLessThan(height * 1.6);
	});
}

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

/**
 * NEWS-403: on a normal reload the header's status lines (the times row, and on a phone the
 * folded times line) must not move anything. Home shows its status only once its own read is
 * ready, so it is held back too.
 */
const PAGES_403 = [
	{ path: '/', name: 'Home' },
	{ path: '/shell/topics', name: 'All topics' },
];
for (const width of [1280, 390]) {
	for (const target of PAGES_403) {
		test(`${target.name} at ${width}: the header does not grow or shift when its status lines land (NEWS-403)`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await watchShifts(page);
			await holdOverview(page);
			await page.route('**/api/me', (route) =>
				route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: true } }),
			);
			await page.route('**/api/dashboard', async (route) => {
				await delay(HOLD_MS);
				await route.fulfill({ json: dashboard() });
			});
			await page.goto(target.path);
			const header = page.locator('header.shell-header');
			await expect(header).toBeVisible();
			// Only the status lines landing counts here: drop anything from the fonts arriving.
			await page.evaluate(async () => {
				await document.fonts.ready;
				(window as unknown as { __headerShift: number[] }).__headerShift.length = 0;
			});
			const before = await header.boundingBox();
			await expect(page.locator('header .fetch button')).toBeVisible({ timeout: 10_000 });
			await page.waitForTimeout(300);
			const after = await header.boundingBox();
			expect(Math.abs((after?.height ?? 0) - (before?.height ?? 0))).toBeLessThan(0.5);
			const shift = await page.evaluate(() =>
				(window as unknown as { __headerShift: number[] }).__headerShift.reduce((a, b) => a + b, 0),
			);
			expect(shift).toBeLessThan(0.001);
		});
	}
}

test('signed out at 390: the reserved row becomes the date line without the header changing height (NEWS-403)', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 900 });
	await page.route('**/api/brief/overview', async (route) => {
		const response = await route.fetch();
		const body = (await response.json()) as Record<string, unknown>;
		await delay(HOLD_MS);
		await route.fulfill({ response, json: { ...body, signedIn: false } });
	});
	await page.goto('/shell/topics');
	const header = page.locator('header.shell-header');
	await expect(header.locator('[data-status-reserve]')).toBeAttached();
	const before = await header.boundingBox();
	await expect(header.locator('[data-status-reserve]')).toHaveCount(0, { timeout: 10_000 });
	await expect(header.locator('.date')).toBeVisible();
	const after = await header.boundingBox();
	expect(Math.abs((after?.height ?? 0) - (before?.height ?? 0))).toBeLessThan(0.5);
});

/**
 * A Home that fails to load leaves no empty reserved row. Search depends on the failure
 * (NEWS-462): an unreachable service takes it away, any other server error keeps it.
 */
const FAILED_HOME = [
	{ status: 503, says: "The news service can't be reached right now.", cantReach: 1, search: 0, name: 'no Search' },
	{ status: 500, says: 'Something went wrong on our side', cantReach: 0, search: 1, name: 'Search stays' },
];
for (const failed of FAILED_HOME) {
	test(`a Home that fails to load with a ${failed.status} at 390 drops the reserved row: ${failed.name} (NEWS-403, NEWS-462)`, async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 900 });
		await holdOverview(page);
		await page.route('**/api/me', (route) =>
			route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: true } }),
		);
		await page.route('**/api/dashboard', (route) => route.fulfill({ status: failed.status, json: { ok: false } }));
		await page.goto('/');
		const header = page.locator('header.shell-header');
		await page.waitForTimeout(HOLD_MS + 500);
		await expect(page.locator('[data-unreachable]').getByText(failed.says)).toBeVisible();
		await expect(header.locator('[data-status-reserve]')).toHaveCount(0);
		await expect(header.locator('.date')).toBeVisible();
		await expect(header.locator('[data-cant-reach]')).toHaveCount(failed.cantReach);
		await expect(header.getByRole('button', { name: 'Search' })).toHaveCount(failed.search);
		if (failed.search > 0) await expect(header.getByRole('button', { name: 'Search' })).toBeVisible();
	});
}

/**
 * NEWS-403 round 2 (QA, signed-in reload): the overview lands before the page's own read, which
 * is the usual order on a reload. Search used to show on the overview alone and then slide left
 * when Refresh joined it with the status. Any header layout shift at all fails here, not a sum.
 */
const STORY = {
	ok: true,
	id: 'story-1',
	role: 'hub',
	status: 'developing',
	title: 'Iran talks',
	nowSummary: 'Envoy is in Muscat',
	nowUpdatedAt: ago(30),
	cadence: null,
	hubId: null,
	hubTitle: null,
	categories: [],
	private: false,
	hasAccount: true,
	followState: null,
	readUpTo: null,
	lastOpenedAt: null,
	unchangedNote: null,
	earlierSummary: null,
	entries: [],
};
const LATE_READ = [
	{ path: '/', name: 'Home', read: '**/api/dashboard', body: () => dashboard() },
	{ path: '/shell/story/story-1', name: 'a story page', read: '**/api/stories/*/timeline', body: () => STORY },
];
for (const width of [1280, 390]) {
	for (const target of LATE_READ) {
		test(`${target.name} at ${width}, signed in: nothing in the header moves when the page read lands after the overview (NEWS-403)`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await watchHeaderMoves(page);
			// A stream that connects and stays up, so the chip holds LIVE through the window.
			await page.addInitScript(() => {
				class StandIn {
					onopen: ((event: Event) => void) | null = null;
					onerror: ((event: Event) => void) | null = null;
					onmessage: ((event: MessageEvent) => void) | null = null;
					readyState = 0;
					constructor() {
						setTimeout(() => {
							this.readyState = 1;
							this.onopen?.(new Event('open'));
						}, 50);
					}
					addEventListener() {}
					removeEventListener() {}
					close() {
						this.readyState = 2;
					}
				}
				(window as unknown as { EventSource: unknown }).EventSource = StandIn;
			});
			await page.route('**/api/me', (route) =>
				route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: true } }),
			);
			// NEWS-412: both reads are held until the test lets them go, not for a set time.
			let releaseOverview = () => {};
			const overviewReleased = new Promise<void>((resolve) => (releaseOverview = resolve));
			await page.route('**/api/brief/overview', async (route) => {
				await overviewReleased;
				await route.fulfill({ json: { version: 'test', ...STATUS } });
			});
			await page.route('**/api/dashboard/updates', (route) =>
				route.fulfill({ json: { ok: true, updates: dashboard().updates } }),
			);
			await page.route('**/api/stories/*/rail', (route) => route.fulfill({ json: { ok: true, items: [] } }));
			await page.route('**/api/stories/*/read-marker', (route) => route.fulfill({ json: { ok: true } }));
			let releaseRead = () => {};
			const readReleased = new Promise<void>((resolve) => (releaseRead = resolve));
			await page.route(target.read, async (route) => {
				await readReleased;
				await route.fulfill({ json: target.body() });
			});
			const twoFrames = () =>
				page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
			await page.goto(target.path);
			await expect(page.locator('header.shell-header')).toBeVisible();
			// NEWS-412: the web fonts can land after the first paint (font-display: swap), and then the
			// wider fallback text gives way and the links and Search move a few pixels. That is not a
			// read moving anything, so count only from a frame drawn after both fonts are in. The
			// overview lands after that, so a move it causes is counted too.
			await page.evaluate(() =>
				Promise.all([document.fonts.load('13px Geist'), document.fonts.load('12px "Geist Mono"')]).then(() => {}),
			);
			await twoFrames();
			const since = await page.evaluate(() => performance.now());
			const overview = page.waitForResponse('**/api/brief/overview');
			releaseOverview();
			await overview;
			await twoFrames();
			await expect(page.locator('header .fetch button')).toHaveCount(0);
			releaseRead();
			await expect(page.locator('header .fetch button')).toBeVisible({ timeout: 10_000 });
			await page.waitForTimeout(400);
			const moves = await page.evaluate(() => (window as unknown as { __headerMoves: HeaderMove[] }).__headerMoves);
			expect(moves.filter((move) => move.at >= since)).toEqual([]);
		});
	}
}
