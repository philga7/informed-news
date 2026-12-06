import { expect, test, type Page } from '@playwright/test';

/**
 * `/` is the shell dashboard. The older Brief is at `/brief`.
 * `/shell` and its pages stay where they are (NEWS-348).
 */

const dashboard = {
	ok: true,
	developing: [],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

async function signedOut(page: Page) {
	await page.route('**/api/me', (route) => route.fulfill({ status: 401, json: { ok: false } }));
}

async function signedIn(page: Page) {
	await page.unroute('**/api/me');
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' } } }),
	);
	await page.route('**/api/dashboard', (route) => route.fulfill({ json: dashboard }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true } }));
}

test('opening / shows the shell dashboard and the address stays /', async ({ page }) => {
	await signedOut(page);
	await page.goto('/');
	expect(new URL(page.url()).pathname).toBe('/');
	await expect(page.getByRole('link', { name: 'Sign in to see the dashboard' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/shell');
	await expect(page.getByRole('link', { name: 'Topics' })).toHaveAttribute('href', '/shell/topics');
	await expect(page.getByRole('button', { name: 'Add story' })).toHaveCount(0);
	await expect(page.locator('body')).toHaveCSS('margin', '0px');

	await signedIn(page);
	await page.goto('/');
	expect(new URL(page.url()).pathname).toBe('/');
	await expect(page.getByRole('heading', { name: 'Developing stories' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Sign in to see the dashboard' })).toHaveCount(0);
});

test('the older Brief address goes to All topics, which keeps the Brief tools (NEWS-312)', async ({ page }) => {
	await page.goto('/brief');
	await expect(page).toHaveURL('/shell/topics');
	await expect(page.getByRole('heading', { name: 'All topics' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add story' })).toBeVisible();
	await expect(page.locator('body')).toHaveCSS('margin', '0px');
});

test('/shell pages and story links still open', async ({ page }) => {
	await signedOut(page);
	await page.goto('/shell');
	expect(new URL(page.url()).pathname).toBe('/shell');
	await expect(page.getByRole('link', { name: 'Sign in to see the dashboard' })).toBeVisible();

	await page.goto('/shell/topics');
	await expect(page.getByRole('heading', { name: 'All topics' })).toBeVisible();

	await page.goto('/shell/topics/edit');
	await expect(page.getByRole('heading', { level: 1, name: 'Topics' })).toBeVisible();

	await page.goto('/shell/filtered');
	await expect(page.getByRole('heading', { level: 1, name: 'Filtered out' })).toBeVisible();

	await page.goto('/shell/sign-in');
	await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

	await page.goto('/shell/story/story-1');
	expect(new URL(page.url()).pathname).toBe('/shell/story/story-1');
	await expect(page.getByRole('link', { name: 'Sign in to see the dashboard' })).toHaveAttribute(
		'href',
		'/shell/sign-in?next=%2Fshell%2Fstory%2Fstory-1',
	);
	await expect(page.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/shell');
});
