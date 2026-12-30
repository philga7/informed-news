import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-545: the page that lets a Claude app in, and the Settings box with its address (the approved
 * drawing) at 1280, 390 and 320. The API and claude.ai are routed here.
 */

const ME = { ok: true, user: { id: 'reader', email: 'riley.longer-address@example.com' }, passwordOnly: false, admin: true };
const PATH = '/shell/connect?request=signed.text';

async function install(page: Page, ask: { status: number; json: object }) {
	const answers: unknown[] = [];
	await page.route('**/api/me', (route) => route.fulfill({ json: ME }));
	await page.route('**/api/me/assistant-connect*', (route) => {
		if (route.request().method() !== 'POST') return route.fulfill(ask);
		answers.push(route.request().postDataJSON());
		return route.fulfill({ json: { ok: true, redirect: 'https://claude.ai/api/mcp/auth_callback?code=c' } });
	});
	await page.route('https://claude.ai/**', (route) => route.fulfill({ contentType: 'text/html', body: 'back in Claude' }));
	return answers;
}

async function noSideScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

const ASK = { status: 200, json: { ok: true, app: 'Claude', returnsTo: 'claude.ai' } };

for (const width of [1280, 390, 320]) {
	test(`at ${width} it says who asks, and Allow goes back to Claude`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		const answers = await install(page, ASK);
		await page.goto(PATH);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Let Claude read Informed News for you?');
		const allow = page.getByRole('button', { name: 'Allow', exact: true });
		const deny = page.getByRole('button', { name: "Don't allow" });
		const [a, d] = [(await allow.boundingBox())!, (await deny.boundingBox())!];
		expect(a.height).toBeGreaterThanOrEqual(44);
		expect(d.height).toBeGreaterThanOrEqual(44);
		if (width < 640) {
			expect(d.y).toBeGreaterThan(a.y);
			expect(a.width).toBe(d.width);
		} else expect(d.y).toBe(a.y);
		await noSideScroll(page);
		await allow.click();
		await expect(page.getByText('back in Claude')).toBeVisible();
		expect(answers).toEqual([{ request: 'signed.text', account: 'reader', allow: true }]);
	});

	test(`at ${width} the other answers fit too`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		for (const [status, title] of [
			[401, 'Sign in to connect Claude'],
			[404, 'Not available for this account yet'],
			[410, "This request can't be used"],
			[503, "Can't reach the news service"],
		] as const) {
			await page.unrouteAll();
			await install(page, { status, json: { ok: false } });
			await page.goto(PATH);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
			await noSideScroll(page);
		}
	});

	test(`at ${width} Settings gives the address and lists Claude beside the keys`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page, ASK);
		const at = new Date().toISOString();
		await page.route('**/api/me/settings', (route) => route.fulfill({ json: { ok: true, panels: {} } }));
		await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true, signedIn: true } }));
		await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: null } }));
		await page.route('**/api/me/assistant-keys', (route) =>
			route.fulfill({
				json: {
					ok: true,
					keys: [{ id: 'k1', name: 'Claude Code on my laptop', createdAt: '2026-12-01T12:00:00Z', lastUsedAt: null }],
					connections: [{ id: 'c1', app: 'Claude', createdAt: at, lastUsedAt: at }],
				},
			}),
		);
		await page.goto('/shell/settings');
		await expect(page.locator('[data-assistant-address]')).toHaveText(/^http.*\/mcp$/);
		await expect(page.locator('[data-key]')).toHaveCount(2);
		await expect(page.locator('[data-key]').first()).toContainText(/Claude\s*Signed in .* · last used today/);
		expect((await page.getByRole('button', { name: 'Copy address' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await noSideScroll(page);
	});
}
