import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-460: the reader's Settings page (the Round 5 Settings and PhoneAdmin drawings) at 1280, 390,
 * 375 and 320. The API is routed here: the account, its panel settings, the password change and
 * sign-out. Each toggle saves when tapped; a failed save puts it back and says so.
 */

const WIDTHS = [1280, 390, 375, 320] as const;
const ME = { ok: true, user: { id: 'reader', email: 'riley.longer-address@example.com' }, admin: false };
const PANELS = { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true };
const STATUS = {
	ok: true,
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, nextAt: null, last: { ok: true, completedAt: new Date().toISOString() } },
};

type Options = { me?: unknown; failSave?: boolean; panels?: Record<string, boolean> };

async function install(page: Page, options: Options = {}) {
	let panels: Record<string, boolean> = { ...(options.panels ?? PANELS) };
	const saves: unknown[] = [];
	const passwordBodies: unknown[] = [];
	await page.route('**/api/me', (route) => route.fulfill({ json: options.me ?? ME }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: STATUS }));
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: null } }));
	await page.route('**/api/me/settings', async (route) => {
		if (route.request().method() === 'PUT') {
			const body = route.request().postDataJSON() as { panels: Record<string, boolean> };
			saves.push(body);
			if (options.failSave) return route.fulfill({ status: 503, json: { ok: false, error: 'data unavailable' } });
			panels = { ...panels, ...body.panels };
		}
		return route.fulfill({ json: { ok: true, panels } });
	});
	await page.route('**/api/me/password', (route) => {
		passwordBodies.push(route.request().postDataJSON());
		return route.fulfill({ json: { ok: true } });
	});
	return { saves, passwordBodies };
}

async function noSideScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of WIDTHS) {
	test.describe(`Settings at ${width}`, () => {
		test.beforeEach(async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
		});

		test('draws the panels and the password form with no side scroll and 44px targets', async ({ page }) => {
			await install(page);
			await page.goto('/shell/settings');
			await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
			await expect(page.getByText('riley.longer-address@example.com')).toBeVisible();
			const toggles = page.getByRole('checkbox');
			await expect(toggles).toHaveCount(5);
			for (const label of await page.locator('label.show').all()) {
				expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44);
			}
			const button = page.getByRole('button', { name: 'Change password' });
			await expect(button).toBeVisible();
			expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
			expect((await page.getByLabel('Current password').boundingBox())!.height).toBeGreaterThanOrEqual(44);
			// The header's Settings link is there and marked as this page.
			const link = page.locator('[data-header-settings]');
			await expect(link).toBeVisible();
			await expect(link).toHaveAttribute('aria-current', 'page');
			if (width < 640) {
				const box = (await link.boundingBox())!;
				expect(box.height).toBeGreaterThanOrEqual(44);
				expect(box.width).toBeGreaterThanOrEqual(44);
				// On a phone the two password fields stack, and the button is full width.
				const current = (await page.getByLabel('Current password').boundingBox())!;
				const next = (await page.getByLabel(/New password/).boundingBox())!;
				expect(next.y).toBeGreaterThan(current.y);
			}
			await noSideScroll(page);
		});

		test('a toggle saves when tapped; a failed save puts it back and says so', async ({ page }) => {
			const { saves } = await install(page, { failSave: true });
			await page.goto('/shell/settings');
			const topics = page.locator('[data-panel-row="topics"] input');
			await expect(topics).toBeChecked();
			await topics.click();
			await expect(page.locator('[data-panel-row="topics"]').getByRole('alert')).toHaveText("Couldn't save. Try again.");
			await expect(topics).toBeChecked();
			expect(saves).toEqual([{ panels: { topics: false } }]);
			await noSideScroll(page);
		});
	});
}

for (const width of [1280, 390, 320]) test(`at ${width} the AI assistants box makes a key, shows it once and turns it off`, async ({ page }) => {
	await page.setViewportSize({ width, height: 900 });
	await install(page, { me: { ...ME, admin: true } });
	const key = { id: 'k1', name: 'Laptop', createdAt: new Date().toISOString(), lastUsedAt: null };
	const secret = `inrd_${'a'.repeat(43)}`;
	let keys: unknown[] = [];
	await page.route('**/api/me/assistant-keys', (route) => {
		if (route.request().method() !== 'POST') return route.fulfill({ json: { ok: true, keys } });
		keys = [key];
		return route.fulfill({ status: 201, json: { ok: true, key, secret } });
	});
	await page.route('**/api/me/assistant-keys/k1', (route) => {
		keys = [];
		return route.fulfill({ json: { ok: true } });
	});
	await page.goto('/shell/settings');
	const field = page.getByLabel('Name', { exact: true });
	const button = page.getByRole('button', { name: 'Make a key' });
	await field.fill('Laptop');
	expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	if (width === 1280) expect(Math.abs((await button.boundingBox())!.y - (await field.boundingBox())!.y)).toBeLessThan(2);
	await button.click();
	await expect(page.locator('[data-new-key]')).toHaveText(secret);
	await expect(page.locator('[data-command]')).toContainText('claude mcp add --transport http informed-news');
	await noSideScroll(page);
	await page.reload();
	await expect(page.locator('[data-key="k1"]')).toContainText('not used yet');
	await expect(page.locator('[data-new-key]')).toHaveCount(0);
	await page.getByRole('button', { name: 'Turn off Laptop' }).click();
	await page.getByRole('group', { name: 'Turn off Laptop?' }).getByRole('button', { name: 'Turn off' }).click();
	await expect(page.getByText('Nothing is connected yet.')).toBeVisible();
	await noSideScroll(page);
});

test('a good save sticks across a reload', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await install(page);
	await page.goto('/shell/settings');
	const cfp = page.locator('[data-panel-row="cfp"] input');
	await cfp.click();
	await expect(cfp).not.toBeChecked();
	await expect(cfp).not.toHaveAttribute('aria-disabled', 'true');
	await page.reload();
	await expect(page.locator('[data-panel-row="cfp"] input')).not.toBeChecked();
});

test('the operator sees a Morning toggle; changing the password clears the form', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 900 });
	const { passwordBodies } = await install(page, {
		me: { ...ME, admin: true },
		panels: { ...PANELS, morning: true },
	});
	await page.goto('/shell/settings');
	await expect(page.locator('[data-panel-row="morning"] input')).toBeChecked();
	await page.getByLabel('Current password').fill('old-password-1');
	await page.getByLabel(/New password/).fill('new-password-12');
	await page.getByRole('button', { name: 'Change password' }).click();
	await expect(page.getByText('Password changed. Your other devices are signed out.')).toBeVisible();
	await expect(page.getByLabel('Current password')).toHaveValue('');
	expect(passwordBodies).toEqual([{ currentPassword: 'old-password-1', newPassword: 'new-password-12' }]);
});

for (const width of [1280, 800, 640]) test(`at ${width} Settings sits at the right end of the date line, clear of the header row`, async ({ page }) => {
	await page.setViewportSize({ width, height: 900 });
	await install(page);
	await page.goto('/shell/settings');
	const link = page.locator('[data-header-settings]');
	await expect(link).toBeVisible();
	await expect(link).toHaveText('Settings');
	const a = (await link.boundingBox())!;
	const date = (await page.locator('header .date').boundingBox())!;
	const row = (await page.locator('header .top').boundingBox())!;
	expect(a.y).toBeGreaterThanOrEqual(row.y + row.height);
	expect(Math.abs(a.y + a.height / 2 - (date.y + date.height / 2))).toBeLessThan(4);
	expect(Math.abs(a.x + a.width - (row.x + row.width))).toBeLessThan(2);
});

for (const width of [320, 375] as const) {
	for (const running of [false, true]) {
		test(`the operator's phone header at ${width} fits the name, Search, the gear and ${running ? 'Refreshing…' : 'Refresh'}`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await install(page, { me: { ...ME, admin: true }, panels: { ...PANELS, morning: true } });
			await page.route('**/api/brief/overview', (route) =>
				route.fulfill({
					json: {
						...STATUS,
						refresh: { ...STATUS.refresh, running, runningSince: running ? new Date().toISOString() : null },
					},
				}),
			);
			await page.goto('/shell/settings');
			const gear = page.locator('[data-header-settings]');
			await expect(gear).toBeVisible();
			const refresh = page.locator('header .fetch button').first();
			await expect(refresh).toBeVisible();
			const boxes = [
				(await page.locator('header .brand a').first().boundingBox())!,
				(await page.getByRole('button', { name: 'Search' }).boundingBox())!,
				(await gear.boundingBox())!,
				(await refresh.boundingBox())!,
			];
			for (let i = 1; i < boxes.length; i += 1) {
				expect(boxes[i]!.x).toBeGreaterThanOrEqual(boxes[i - 1]!.x + boxes[i - 1]!.width - 0.5);
				expect(Math.abs(boxes[i]!.y + boxes[i]!.height / 2 - (boxes[0]!.y + boxes[0]!.height / 2))).toBeLessThan(4);
			}
			// The name stays on one line.
			expect(boxes[0]!.height).toBeLessThan(48);
			await noSideScroll(page);
		});
	}
}
