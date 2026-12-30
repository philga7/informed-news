import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-401: the admin Checks tab (the AdminChecks and PhoneAdmin drawings) at 1280, 390, 375 and
 * 320, for the operator and for a reader. The API is routed here.
 */

const WIDTHS = [1280, 390, 375, 320] as const;
const STATUS = {
	ok: true,
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, nextAt: null, last: { ok: true, completedAt: new Date().toISOString() } },
};
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const check = (over: Record<string, unknown>) => ({
	id: 's',
	title: 'T',
	agentName: 'story-desk',
	lastCheckedAt: hoursAgo(40),
	nextCheckAt: hoursAgo(0),
	state: 'due',
	...over,
});
const CHECKS = [
	check({ id: 'g', title: 'Gaza stabilisation force', state: 'missed', nextCheckAt: hoursAgo(37) }),
	check({ id: 'w', title: 'White House vs. Democratic oversight and a rather long title to wrap', state: 'late', nextCheckAt: hoursAgo(1.5) }),
	check({ id: 'i', title: 'Iran-US-Israel war and hostilities', state: 'due', nextCheckAt: hoursAgo(0.2) }),
	check({ id: 'e', title: "Israel's election and stolen-election claims", agentName: 'claude-runner', state: 'upcoming', nextCheckAt: hoursAgo(-30) }),
];

async function install(page: Page, options: { admin: boolean; refuse?: boolean; missing?: unknown[] }) {
	const posts: { url: string; body: unknown }[] = [];
	let checks: Record<string, unknown>[] = CHECKS;
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'u1', email: 'phil@example.com' }, admin: options.admin } }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: STATUS }));
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: null } }));
	await page.route('**/api/admin/checks', (route) =>
		route.fulfill({ json: { ok: true, counts: { missed: 1, late: 1, due: 1, upcoming: 1 }, checks } }),
	);
	await page.route('**/api/admin/missing-links', (route) => route.fulfill({ json: { ok: true, stories: options.missing ?? [] } }));
	await page.route('**/api/admin/stories/**', (route) => {
		const request = route.request();
		posts.push({ url: new URL(request.url()).pathname, body: request.postDataJSON() });
		if (options.refuse) return route.fulfill({ status: 403, json: { ok: false, error: 'sign in with your email to change stories' } });
		if (request.url().endsWith('/skip')) checks = checks.filter((c) => c.id !== 'g');
		return route.fulfill({ json: { ok: true, story: {} } });
	});
	return { posts };
}

/** NEWS-547: entries stored with no source link. */
const MISSING = [
	{
		storyId: 'i',
		storyTitle: 'Iran-US-Israel war and hostilities',
		agentName: 'story-desk',
		entries: [
			{ id: 'i:2', headline: 'Iran says the strait stays open to every ship that asks for passage, in a headline long enough to wrap', receivedAt: hoursAgo(1) },
			{ id: 'i:1', headline: 'Tankers wait off Fujairah', receivedAt: hoursAgo(2) },
		],
	},
	{ storyId: 'e', storyTitle: "Israel's election", agentName: 'claude-runner', entries: [{ id: 'e:1', headline: 'Count resumes', receivedAt: hoursAgo(3) }] },
];

async function noSideScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of WIDTHS) {
	test.describe(`Admin Checks at ${width}`, () => {
		test.beforeEach(async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
		});

		test('the operator sees the counts, the states and both actions on every check', async ({ page }) => {
			await install(page, { admin: true });
			await page.goto('/shell/admin/checks');
			await expect(page.getByRole('heading', { level: 1, name: 'Checks' })).toBeVisible();
			const tabs = page.getByRole('navigation', { name: 'Admin' });
			await expect(tabs.getByRole('link', { name: 'Checks' })).toHaveAttribute('aria-current', 'page');
			await expect(page.getByText('Missed 1')).toBeVisible();
			await expect(page.locator('[data-check]')).toHaveCount(4);
			await expect(page.locator('[data-check="g"]')).toContainText('MISSED');
			await expect(page.locator('[data-check="g"]')).toContainText('37 h ago');
			await expect(page.getByRole('button', { name: 'Check now' })).toHaveCount(4);
			await expect(page.getByRole('button', { name: 'Skip' })).toHaveCount(4);
			if (width < 640) {
				await expect(page.getByRole('columnheader', { name: 'Story' })).toBeHidden();
				for (const button of await page.locator('[data-check] button').all()) {
					expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
				}
				const rows = page.locator('[data-check]');
				const first = (await rows.nth(0).boundingBox())!;
				const second = (await rows.nth(1).boundingBox())!;
				expect(second.y).toBeGreaterThan(first.y + first.height - 1);
			} else {
				await expect(page.getByRole('columnheader', { name: 'Story' })).toBeVisible();
			}
			await noSideScroll(page);
		});

		test('Check now and Skip post to the admin story routes and say what they did', async ({ page }) => {
			const { posts } = await install(page, { admin: true });
			await page.goto('/shell/admin/checks');
			await page.locator('[data-check="i"]').getByRole('button', { name: 'Check now' }).click();
			await expect(page.getByRole('status')).toContainText('✓ Iran-US-Israel war and hostilities: next check set to now. story-desk sees it');
			await page.locator('[data-check="g"]').getByRole('button', { name: 'Skip' }).click();
			await expect(page.locator('[data-check="g"]')).toHaveCount(0);
			await expect(page.getByRole('status')).toContainText('next check cleared');
			expect(posts).toEqual([
				{ url: '/api/admin/stories/i/check-now', body: {} },
				{ url: '/api/admin/stories/g/skip', body: {} },
			]);
			await noSideScroll(page);
		});

		test('entries with no source link are listed, with a message to copy (NEWS-547)', async ({ page, context }) => {
			await context.grantPermissions(['clipboard-read', 'clipboard-write']);
			await install(page, { admin: true, missing: MISSING });
			await page.goto('/shell/admin/checks');
			const box = page.getByRole('region', { name: '3 entries in 2 stories have no source link' });
			await expect(box.getByRole('link', { name: 'Tankers wait off Fujairah' })).toHaveAttribute('href', '/shell/story/i?entry=i%3A1');
			const copy = box.getByRole('button', { name: 'Copy message for story-desk' });
			expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44);
			await copy.click();
			await expect(box.getByText('Copied. Paste it to story-desk.')).toBeVisible();
			expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('i:1: Tankers wait off Fujairah');
			await noSideScroll(page);
			if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/checks-${width}.png` });
		});

		test('Home has one line that opens Checks (NEWS-547)', async ({ page }) => {
			await install(page, { admin: true, missing: MISSING.slice(0, 1) });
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
			await page.goto('/shell');
			const line = page.locator('[data-missing-links]');
			await expect(line).toContainText('2 entries have no source link. Iran-US-Israel war and hostilities');
			await noSideScroll(page);
			if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/home-${width}.png` });
			await line.getByRole('link', { name: 'See which' }).click();
			await expect(page).toHaveURL(/\/shell\/admin\/checks$/);
			await expect(page.getByRole('region', { name: '2 entries have no source link' })).toBeVisible();
		});

		test('a refused change shows the API words', async ({ page }) => {
			await install(page, { admin: true, refuse: true });
			await page.goto('/shell/admin/checks');
			await page.locator('[data-check="g"]').getByRole('button', { name: 'Skip' }).click();
			await expect(page.getByRole('alert').filter({ hasText: 'sign in with your email to change stories' })).toBeVisible();
			await noSideScroll(page);
		});

		test('a reader gets not found, with no checks asked for', async ({ page }) => {
			await install(page, { admin: false });
			let asked = false;
			await page.route('**/api/admin/checks', (route) => {
				asked = true;
				return route.fulfill({ status: 404, json: { ok: false } });
			});
			await page.goto('/shell/admin/checks');
			await expect(page.getByRole('heading', { level: 1, name: '404' })).toBeVisible();
			await expect(page.getByRole('heading', { name: 'Checks' })).toHaveCount(0);
			expect(asked).toBe(false);
			await noSideScroll(page);
		});
	});
}
