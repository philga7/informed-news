import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-384: live push on Home. The page's EventSource is a stand-in the test drives
 * (`window.__live`), so this checks the page; the server stream has its own tests and the
 * proxy path is checked on QA (NEWS-381).
 */

const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

const item = (id: string, minutes: number) => ({
	id,
	occurredAt: ago(minutes),
	headline: `Headline ${id}`,
	label: 'reported',
	sourceName: 'Reuters',
	via: null,
	url: null,
	storyId: `story-${id}`,
	entryId: null,
	private: false,
});

const base = Array.from({ length: 6 }, (_, i) => item(`b${i}`, 20 + i * 30));

function dashboard(breaking: ReturnType<typeof item>[]) {
	return {
		ok: true,
		developing: [],
		quiet: [],
		hidden: [],
		categories: [],
		trackers: { stories: [], weather: null },
		morning: { bluf: null, weather: null, market: null, osint: null },
		breaking,
		cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
		// The longest times line the header draws: stories, CFP, weather alerts and next.
		updates: { storiesAt: ago(60), cfpAt: ago(58), alertsAt: ago(30) },
	};
}

async function serve(page: Page, state: { breaking: ReturnType<typeof item>[] }) {
	await page.addInitScript(() => {
		type Listener = (event: MessageEvent) => void;
		class StandIn {
			static current: StandIn | null = null;
			onopen: ((event: Event) => void) | null = null;
			onerror: ((event: Event) => void) | null = null;
			listeners = new Map<string, Listener[]>();
			constructor() {
				StandIn.current = this;
				setTimeout(() => this.onopen?.(new Event('open')), 30);
			}
			addEventListener(type: string, listener: Listener) {
				this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
			}
			close() {}
		}
		(window as unknown as { EventSource: unknown }).EventSource = StandIn;
		(window as unknown as { __live: unknown }).__live = {
			push: (kinds: string[]) => {
				for (const listener of StandIn.current?.listeners.get('change') ?? []) {
					listener(new MessageEvent('change', { data: JSON.stringify({ kinds }) }));
				}
			},
			drop: () => StandIn.current?.onerror?.(new Event('error')),
		};
	});
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' } } }),
	);
	await page.route('**/api/dashboard', (route) => route.fulfill({ json: dashboard(state.breaking) }));
	await page.route('**/api/brief/overview', (route) =>
		route.fulfill({
			json: { ok: true, signedIn: true, keysOn: true, refresh: { running: false, runningSince: null, last: { ok: true, completedAt: ago(60) } } },
		}),
	);
}

const chip = (page: Page) => page.locator('[data-header-slot="live"] button');
const push = (page: Page, kinds: string[]) => page.evaluate((k) => (window as unknown as { __live: { push: (k: string[]) => void } }).__live.push(k), kinds);

for (const width of [1280, 960]) {
	test(`the LIVE chip fits the header row at ${width}px without wrapping the times (NEWS-384)`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await serve(page, { breaking: base });
		await page.goto('/');
		await expect(chip(page)).toHaveAccessibleName('Live updates: LIVE');
		const times = page.locator('#shell-header-times');
		const box = await times.boundingBox();
		const line = await times.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 18);
		// One line of times beside the chip and Refresh.
		expect(box?.height ?? 0).toBeLessThan(line * 1.6);
		// At 1280 the chip shares the nav's row (the status row already wraps under the nav at 960).
		if (width === 1280) {
			const top = await page.locator('header .top').boundingBox();
			const chipBox = await chip(page).boundingBox();
			expect((chipBox?.y ?? 0) - (top?.y ?? 0)).toBeLessThan(24);
		}
	});
}

for (const width of [390, 375, 320]) {
	test(`the chip sits on the folded times line at ${width}px, a 44px target, with no sideways scroll (NEWS-384)`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await serve(page, { breaking: base });
		await page.goto('/');
		await expect(chip(page)).toHaveAccessibleName('Live updates: LIVE');
		const toggle = await page.locator('[data-times-fold]').boundingBox();
		const c = await chip(page).boundingBox();
		expect(Math.abs((c?.y ?? 0) - (toggle?.y ?? 0))).toBeLessThan(4);
		expect(c?.height ?? 0).toBeGreaterThanOrEqual(44);
		// Below 360px the chip is the dot alone.
		await expect(chip(page).getByText('LIVE')).toBeVisible({ visible: width >= 360 });
		expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
	});
}

test('a push waits behind "N new"; a tap puts it in at the top and keeps the feed where it was (NEWS-384)', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 700 });
	const state = { breaking: base };
	await serve(page, state);
	await page.goto('/');
	await expect(chip(page)).toHaveAccessibleName('Live updates: LIVE');
	const feed = page.locator('[data-area="moving"]');
	await feed.scrollIntoViewIfNeeded();
	await page.mouse.wheel(0, 120);
	await page.waitForTimeout(200);
	const first = feed.getByRole('listitem').first();
	await expect(first).toContainText('Headline b0');
	state.breaking = [item('pushed', 1), ...base];
	await push(page, ['breaking']);
	const pill = feed.getByRole('button', { name: '↑ 1 new · show' });
	await expect(pill).toBeVisible();
	await expect(first).toContainText('Headline b0');
	const before = await feed.boundingBox();
	await pill.click();
	await expect(feed.getByRole('listitem').first()).toContainText('Headline pushed');
	const after = await feed.boundingBox();
	expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2);
	await expect(feed.getByRole('link', { name: 'Headline pushed' })).toBeFocused();
});

test('under reduced motion the pill and the new rows do not fade (NEWS-384)', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.setViewportSize({ width: 1280, height: 900 });
	const state = { breaking: base };
	await serve(page, state);
	await page.goto('/');
	await expect(chip(page)).toHaveAccessibleName('Live updates: LIVE');
	state.breaking = [item('pushed', 1), ...base];
	await push(page, ['breaking']);
	const pill = page.getByRole('button', { name: '↑ 1 new · show' });
	await expect(pill).toBeVisible();
	expect(await pill.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
	await pill.click();
	const row = page.locator('[data-area="moving"] li').first();
	expect(await row.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});

test('a dropped stream shows RECONNECTING… and comes back LIVE (NEWS-384)', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await serve(page, { breaking: base });
	await page.goto('/');
	await expect(chip(page)).toHaveAccessibleName('Live updates: LIVE');
	await page.evaluate(() => (window as unknown as { __live: { drop: () => void } }).__live.drop());
	await expect(chip(page)).toHaveAccessibleName('Live updates: RECONNECTING…');
	await expect(chip(page)).toHaveAccessibleName('Live updates: LIVE', { timeout: 5_000 });
});
