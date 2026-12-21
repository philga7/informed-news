import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-464 and NEWS-488: the admin Stories page (the AdminStories and PhoneAdmin drawings) with the
 * Feature on landing row action, at 1280, 390, 375 and 320. The API is routed.
 */

const WIDTHS = [1280, 390, 375, 320] as const;
const STATUS = {
	ok: true,
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, nextAt: null, last: { ok: true, completedAt: new Date().toISOString() } },
};
const LONG = 'A very long story title that keeps going ' + 'and going '.repeat(8);
const wire = (over: Record<string, unknown>) => ({
	id: 's',
	title: 'x',
	role: 'hub',
	hubId: null,
	status: 'developing',
	visibility: 'shared',
	owner: null,
	visibilitySetAt: null,
	featured: false,
	agent: { id: 'a1', name: 'story-desk' },
	readerWritten: false,
	branches: 0,
	entries: 3,
	followers: 2,
	lastCheckedAt: null,
	nextCheckAt: new Date(Date.now() + 3_600_000).toISOString(),
	removed: null,
	...over,
});
const STORIES = [
	wire({ id: 'iran', title: 'Iran talks', featured: true, followers: 7, branches: 2 }),
	wire({ id: 'spacex', title: "SpaceX's cell network", agent: { id: 'a2', name: 'claude-runner' } }),
	wire({ id: 'long-one', title: LONG }),
	wire({ id: 'old', title: 'An old story', status: 'closed', nextCheckAt: null }),
	wire({ id: 'riley-own', title: "Riley's notes", visibility: 'private', owner: { id: 'u2', displayName: 'Riley' }, readerWritten: true, agent: null }),
	wire({ id: 'gone', title: 'A duplicate', removed: { at: '2026-12-19T12:00:00.000Z', reason: 'a duplicate of iran', by: null } }),
];

function countsOf(stories: Record<string, unknown>[]) {
	const counts = { public: 0, private: 0, closed: 0, removed: 0 };
	for (const story of stories) {
		if (story.removed !== null) counts.removed += 1;
		else {
			if (story.visibility === 'shared') counts.public += 1;
			else counts.private += 1;
			if (story.status === 'closed') counts.closed += 1;
		}
	}
	return counts;
}

async function install(page: Page, options: { admin: boolean; forbidChanges?: boolean }) {
	const posts: { url: string; body: unknown }[] = [];
	let stories: Record<string, unknown>[] = STORIES.map((story) => ({ ...story }));
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'u1', email: 'phil@example.com' }, admin: options.admin } }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: STATUS }));
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: null } }));
	await page.route('**/api/admin/stories**', async (route) => {
		const request = route.request();
		if (request.method() === 'GET') return route.fulfill({ json: { ok: true, counts: countsOf(stories), stories } });
		const path = new URL(request.url()).pathname;
		posts.push({ url: path, body: request.postDataJSON() });
		if (options.forbidChanges) return route.fulfill({ status: 403, json: { ok: false, error: 'sign in with your email to change stories' } });
		const [, , , , rawId, action] = path.split('/');
		const id = decodeURIComponent(rawId);
		if (action === 'feature') stories = stories.map((story) => ({ ...story, featured: story.id === id }));
		if (action === 'unfeature') stories = stories.map((story) => (story.id === id ? { ...story, featured: false } : story));
		return route.fulfill({ json: { ok: true, story: stories.find((story) => story.id === id) } });
	});
	return { posts };
}

async function noSideScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

const row = (page: Page, id: string) => page.locator(`[data-story="${id}"]`);

for (const width of WIDTHS) {
	test.describe(`Admin stories at ${width}`, () => {
		test.beforeEach(async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
		});

		test('the filters, the table and the Feature on landing toggle, with no sideways scroll', async ({ page }) => {
			const { posts } = await install(page, { admin: true });
			await page.goto('/shell/admin/stories');
			await expect(page.getByRole('heading', { level: 1, name: 'Stories' })).toBeVisible();
			const tabs = page.getByRole('navigation', { name: 'Admin' });
			await expect(tabs.getByRole('link', { name: 'Stories' })).toHaveAttribute('aria-current', 'page');
			await expect(page.getByRole('button', { name: 'Public 4' })).toHaveAttribute('aria-pressed', 'true');
			await expect(page.locator('[data-story]')).toHaveCount(4);
			if (width < 640) {
				await expect(page.getByRole('columnheader', { name: 'Who sees it' })).toBeHidden();
				for (const button of await page.locator('[data-story] button').all()) {
					expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
				}
			} else {
				await expect(page.getByRole('columnheader', { name: 'Next check' })).toBeVisible();
			}
			await noSideScroll(page);

			await row(page, 'spacex').getByRole('button', { name: /^Feature on landing/ }).click();
			await expect(row(page, 'spacex').getByRole('button', { name: /^Featured · Unfeature/ })).toBeVisible();
			await expect(row(page, 'iran').getByRole('button', { name: /^Feature on landing/ })).toBeVisible();
			await row(page, 'spacex').getByRole('button', { name: /^Featured · Unfeature/ }).click();
			await expect(row(page, 'spacex').getByRole('button', { name: /^Feature on landing/ })).toBeVisible();
			expect(posts.map((post) => post.url)).toEqual(['/api/admin/stories/spacex/feature', '/api/admin/stories/spacex/unfeature']);

			await row(page, 'iran').getByRole('button', { name: /^More/ }).click();
			await expect(row(page, 'iran').getByRole('button', { name: 'Remove…' })).toBeVisible();
			await noSideScroll(page);
			await row(page, 'iran').getByRole('button', { name: 'Remove…' }).click();
			await expect(page.getByRole('region', { name: /^Remove Iran talks/ })).toBeVisible();
			await noSideScroll(page);

			await page.getByRole('button', { name: 'Private 1' }).click();
			await expect(row(page, 'riley-own')).toContainText('view only');
			await expect(row(page, 'riley-own').getByRole('button')).toHaveCount(0);
			await page.getByRole('button', { name: 'Removed 1' }).click();
			await expect(row(page, 'gone')).toContainText('a duplicate of iran');
			await noSideScroll(page);
		});

		test('a refused feature shows the API words and changes nothing', async ({ page }) => {
			await install(page, { admin: true, forbidChanges: true });
			await page.goto('/shell/admin/stories');
			await row(page, 'spacex').getByRole('button', { name: /^Feature on landing/ }).click();
			await expect(page.getByRole('alert').filter({ hasText: 'sign in with your email to change stories' })).toBeVisible();
			await expect(row(page, 'iran').getByRole('button', { name: /^Featured · Unfeature/ })).toBeVisible();
		});

		test('a reader gets not found', async ({ page }) => {
			await install(page, { admin: false });
			await page.goto('/shell/admin/stories');
			await expect(page.getByRole('heading', { level: 1, name: '404' })).toBeVisible();
			await expect(page.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
			await noSideScroll(page);
		});
	});
}
