import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-463: the admin area frame and the Accounts page (the AdminAccounts and PhoneAdmin drawings)
 * at 1280, 390, 375 and 320, for the operator and for a reader. The API is routed here.
 */

const WIDTHS = [1280, 390, 375, 320] as const;
const STATUS = {
	ok: true,
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, nextAt: null, last: { ok: true, completedAt: new Date().toISOString() } },
};

const wire = (over: Record<string, unknown>) => ({
	id: 'u',
	email: 'x@example.com',
	displayName: 'X',
	createdAt: '2026-12-31T12:00:00.000Z',
	disabledAt: null,
	admin: false,
	follows: { stories: 0, topics: 0 },
	started: false,
	...over,
});
const USERS = [
	wire({ id: 'u1', email: 'phil@example.com', displayName: 'Phil', admin: true, createdAt: '2026-11-20T12:00:00.000Z', follows: { stories: 9, topics: 2 }, started: true }),
	wire({ id: 'u2', email: 'sam-with-a-rather-long-address@example.com', displayName: 'Sam' }),
	wire({ id: 'u3', email: 'riley@example.com', displayName: 'Riley', follows: { stories: 3, topics: 0 }, started: true }),
	wire({ id: 'u4', email: 'test@example.com', displayName: 'Old test', createdAt: '2026-11-28T12:00:00.000Z', disabledAt: '2026-12-02T12:00:00.000Z' }),
];

async function install(page: Page, options: { admin: boolean; forbidChanges?: boolean }) {
	const posts: { url: string; body: unknown }[] = [];
	let users: Record<string, unknown>[] = USERS;
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'u1', email: 'phil@example.com' }, admin: options.admin } }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: STATUS }));
	await page.route('**/api/me/settings', (route) => route.fulfill({ json: { ok: true, panels: {} } }));
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: null } }));
	await page.route('**/api/admin/users**', async (route) => {
		const request = route.request();
		if (request.method() === 'GET') return route.fulfill({ json: { ok: true, users } });
		posts.push({ url: new URL(request.url()).pathname, body: request.postDataJSON() });
		if (options.forbidChanges) {
			return route.fulfill({ status: 403, json: { ok: false, error: 'sign in with your email to change accounts' } });
		}
		if (request.url().endsWith('/api/admin/users')) {
			users = [...users, wire({ id: 'u9', email: 'new@example.com', displayName: 'New' })];
			return route.fulfill({ status: 201, json: { ok: true, user: users[users.length - 1], password: 'rx-7Vq-Lm2-K9a' } });
		}
		if (request.url().endsWith('/disable')) {
			users = users.map((user) => (user.id === 'u3' ? { ...user, disabledAt: '2026-12-19T01:00:00.000Z' } : user));
		}
		return route.fulfill({ json: { ok: true, user: users[2], password: 'fresh-pass-1' } });
	});
	return { posts };
}

async function noSideScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of WIDTHS) {
	test.describe(`Admin at ${width}`, () => {
		test.beforeEach(async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
		});

		test('the operator sees the frame, the tabs, the invite form and every account', async ({ page }) => {
			await install(page, { admin: true });
			await page.goto('/shell/admin');
			await expect(page.getByRole('heading', { level: 1, name: 'Accounts' })).toBeVisible();
			await expect(page.getByText('4 accounts · 3 active · invite only')).toBeVisible();
			const tabs = page.getByRole('navigation', { name: 'Admin' });
			await expect(tabs.getByRole('link', { name: 'Accounts' })).toHaveAttribute('aria-current', 'page');
			for (const id of ['stories', 'checks', 'agents', 'categories']) await expect(tabs.locator(`[data-admin-tab="${id}"]`)).toBeVisible();
			await expect(tabs.getByRole('link', { name: /^Agents$/ })).toHaveAttribute('href', '/shell/admin/agents');
			await expect(tabs.locator('[data-admin-tab="categories"]')).toHaveAttribute('href', '/shell/admin/categories');
			// Integrations is the drawing's slot on a wide screen; the phone's pill strip has no such tab.
			await expect(tabs.locator('[data-admin-tab="integrations"]')).toBeVisible({ visible: width >= 640 });
			// The header's Admin link is there and marked as this page.
			const link = page.locator('[data-header-admin]');
			await expect(link).toBeVisible();
			await expect(link).toHaveAttribute('aria-current', 'page');
			await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
			await expect(page.locator('[data-account]')).toHaveCount(4);
			await expect(page.locator('[data-account="phil@example.com"]')).toContainText('your account');
			await expect(page.getByRole('button', { name: 'Reset password' })).toHaveCount(2);
			await expect(page.getByRole('button', { name: 'Re-enable' })).toHaveCount(1);
			if (width < 640) {
				const box = (await link.boundingBox())!;
				expect(box.height).toBeGreaterThanOrEqual(44);
				// Cards: no column headers, 44px buttons, tabs scroll inside their own strip.
				await expect(page.getByRole('columnheader', { name: 'Account' })).toBeHidden();
				for (const button of await page.locator('[data-account] button').all()) {
					expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
				}
				for (const input of await page.locator('form input').all()) {
					expect((await input.boundingBox())!.height).toBeGreaterThanOrEqual(44);
				}
				const rows = page.locator('[data-account]');
				const first = (await rows.nth(1).boundingBox())!;
				const second = (await rows.nth(2).boundingBox())!;
				expect(second.y).toBeGreaterThan(first.y + first.height - 1);
			} else {
				await expect(page.getByRole('columnheader', { name: 'Account' })).toBeVisible();
			}
			await noSideScroll(page);
		});

		test('creating shows the password once with Copy; the reset shows a new one', async ({ page, context }) => {
			await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
			const { posts } = await install(page, { admin: true });
			await page.goto('/shell/admin');
			await page.getByLabel('Email').fill('new@example.com');
			await page.getByLabel('Name').fill('New');
			await page.getByRole('button', { name: 'Create account' }).click();
			await expect(page.locator('[data-issued-password]')).toHaveText('rx-7Vq-Lm2-K9a');
			await expect(page.getByText('✓ Created new@example.com')).toBeVisible();
			await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
			await expect(page.locator('[data-account="new@example.com"]')).toBeVisible();
			expect(posts[0]).toEqual({ url: '/api/admin/users', body: { email: 'new@example.com', displayName: 'New' } });
			await page.locator('[data-account="riley@example.com"]').getByRole('button', { name: 'Reset password' }).click();
			await expect(page.locator('[data-issued-password]')).toHaveText('fresh-pass-1');
			await noSideScroll(page);
		});

		test('Disable asks first; Disable Riley disables, and Re-enable is then offered', async ({ page }) => {
			const { posts } = await install(page, { admin: true });
			await page.goto('/shell/admin');
			await page.locator('[data-account="riley@example.com"]').getByRole('button', { name: 'Disable' }).click();
			await expect(page.getByText('Disable Riley?')).toBeVisible();
			await noSideScroll(page);
			await page.getByRole('button', { name: 'Cancel' }).click();
			await expect(page.getByText('Disable Riley?')).toBeHidden();
			expect(posts).toEqual([]);
			await page.locator('[data-account="riley@example.com"]').getByRole('button', { name: 'Disable' }).click();
			await page.getByRole('button', { name: 'Disable Riley' }).click();
			await expect(page.locator('[data-account="riley@example.com"]').getByRole('button', { name: 'Re-enable' })).toBeVisible();
			expect(posts).toEqual([{ url: '/api/admin/users/u3/disable', body: {} }]);
		});

		test('a refused change shows the API words', async ({ page }) => {
			await install(page, { admin: true, forbidChanges: true });
			await page.goto('/shell/admin');
			await page.locator('[data-account="riley@example.com"]').getByRole('button', { name: 'Reset password' }).click();
			await expect(page.getByRole('alert').filter({ hasText: 'sign in with your email to change accounts' })).toBeVisible();
		});

		test('a reader gets not found, with no admin frame and no Admin link', async ({ page }) => {
			await install(page, { admin: false });
			await page.goto('/shell/admin');
			await expect(page.getByRole('heading', { level: 1, name: '404' })).toBeVisible();
			await expect(page.getByText('Not Found')).toBeVisible();
			await expect(page.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
			await expect(page.getByRole('heading', { name: 'Accounts' })).toHaveCount(0);
			await noSideScroll(page);
			// And on a page they can see, no Admin link.
			await page.goto('/shell/settings');
			await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
			await expect(page.locator('[data-header-admin]')).toHaveCount(0);
		});
	});
}

for (const width of [1280, 1024, 800, 640]) test(`the operator's Admin link sits on the date line beside Settings at ${width}, clear of the date`, async ({ page }) => {
	await page.setViewportSize({ width, height: 900 });
	await install(page, { admin: true });
	await page.goto('/shell/settings');
	const admin = page.locator('[data-header-admin]');
	const settings = page.locator('[data-header-settings]');
	await expect(admin).toBeVisible();
	const a = (await admin.boundingBox())!;
	const s = (await settings.boundingBox())!;
	expect(a.x + a.width).toBeLessThan(s.x);
	expect(Math.abs(a.y - s.y)).toBeLessThan(6);
	const date = (await page.locator('header .date').boundingBox())!;
	const dateText = await page.locator('header .date').evaluate((el) => {
		const range = document.createRange();
		range.selectNodeContents(el);
		return range.getBoundingClientRect().right;
	});
	expect(dateText).toBeLessThan(a.x);
	expect(date.height).toBeGreaterThan(0);
	await noSideScroll(page);
});
