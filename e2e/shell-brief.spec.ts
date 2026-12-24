import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E_DATA_DIR, E2E_KITE_PORT, E2E_MVP_PASSWORD, E2E_SEED_ARTICLE_PATH, e2eFixtureUrl } from './stack/config.mjs';
import { TOPIC_SCENARIO, writeScenario } from './stack/scenarios.mjs';

/**
 * The shell Brief on All topics and a topic page (NEWS-315), on the hermetic `topics`
 * scenario. Replaces the Brief checks of the Kite smoke spec NEWS-313 deleted.
 */

const [GRID, PORTS] = TOPIC_SCENARIO.sections;
const FULL = TOPIC_SCENARIO.lessLikeThis.title;

test.beforeEach(() => {
	writeScenario(E2E_DATA_DIR, 'topics', { imageBaseUrl: `http://localhost:${E2E_KITE_PORT}` });
});

async function logIn(page: Page): Promise<void> {
	const login = await page.request.post('/api/login', { data: { password: E2E_MVP_PASSWORD } });
	expect(login.ok()).toBeTruthy();
}

function section(page: Page, name: string): Locator {
	return page.getByTestId('topic-brief-section').filter({ has: page.getByRole('heading', { name, exact: true }) });
}

function card(page: Page, title: string): Locator {
	return page.locator('article[id^="story-"]').filter({ hasText: title });
}

async function noSidewaysScroll(page: Page): Promise<void> {
	const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(over).toBeLessThanOrEqual(0);
}

test('All topics: topic sections render under Your topics, and a card opens its full story', async ({ page }) => {
	await logIn(page);
	await page.goto('/shell/topics');
	await expect(page.getByRole('heading', { name: 'Your topics' })).toBeVisible({ timeout: 60_000 });
	await expect(section(page, GRID!.name)).toBeVisible();
	await expect(section(page, PORTS!.name)).toBeVisible();
	await expect(section(page, GRID!.name).getByText(TOPIC_SCENARIO.summaryText)).toBeVisible();

	const full = card(page, FULL);
	await full.getByRole('button', { name: FULL, exact: true }).click();
	await expect(full.getByText(TOPIC_SCENARIO.fullStoryTalkingPoint)).toBeVisible();
	await expect(full.getByRole('group', { name: 'Feedback on this story' }).getByRole('button', { name: 'Like' })).toBeVisible();
	await expect(full.getByRole('button', { name: 'Not relevant' })).toBeVisible();
});

test('a topic page shows only its section', async ({ page }) => {
	await logIn(page);
	await page.goto(`/shell/topics/${GRID!.id}`);
	await expect(section(page, GRID!.name)).toBeVisible({ timeout: 60_000 });
	await expect(section(page, PORTS!.name)).toHaveCount(0);
});

test('signed in: Mark as read, then Mark all as read', async ({ page }) => {
	await logIn(page);
	await page.goto(`/shell/topics/${GRID!.id}`);
	const grid = section(page, GRID!.name);
	await expect(grid).toBeVisible({ timeout: 60_000 });
	const first = grid.locator('article[id^="story-"]').first();
	await first.getByRole('button', { name: 'Mark as read' }).click();
	await expect(first.getByRole('button', { name: 'Mark as unread' })).toBeVisible();
	await page.getByRole('button', { name: 'Mark all as read' }).click();
	await expect(grid.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0);
});

test('Approved / Filtered / All, and the Filtered out link', async ({ page }) => {
	await logIn(page);
	await page.goto('/shell/topics');
	const view = page.getByTestId('brief-verdict-view');
	await expect(view).toBeVisible({ timeout: 60_000 });
	const dropped = TOPIC_SCENARIO.filtered[1]!.title;
	await expect(page.getByText(dropped)).toHaveCount(0);
	await view.getByRole('button', { name: 'Filtered' }).click();
	await expect(page.getByText(dropped)).toBeVisible();
	await expect(section(page, GRID!.name)).toHaveCount(0);
	await view.getByRole('button', { name: 'All' }).click();
	await expect(page.getByText(dropped)).toBeVisible();
	await expect(section(page, GRID!.name)).toBeVisible();
	await view.getByRole('button', { name: 'Approved' }).click();
	await expect(page.getByText(dropped)).toHaveCount(0);
	await expect(page.getByRole('link', { name: /filtered out/i }).first()).toHaveAttribute('href', '/shell/filtered');
});

test('Add story pins a seed first in its topic; Remove takes it off', async ({ page }) => {
	const title = 'Library extends weekend reading-room hours';
	await logIn(page);
	await page.goto(`/shell/topics/${GRID!.id}`);
	const grid = section(page, GRID!.name);
	await expect(grid).toBeVisible({ timeout: 60_000 });
	await page.getByRole('button', { name: 'Add story', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Add story to Brief' });
	await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
	await dialog.getByRole('combobox', { name: 'Topic', exact: true }).selectOption({ label: GRID!.name });
	await dialog
		.getByRole('textbox', { name: 'URLs (one per line, at least one)', exact: true })
		.fill(e2eFixtureUrl(E2E_SEED_ARTICLE_PATH));
	await dialog.getByRole('button', { name: 'Add to Brief', exact: true }).click();
	await expect(dialog).toHaveCount(0, { timeout: 30_000 });
	const first = grid.locator('article[id^="story-"]').first();
	await expect(first).toContainText(title, { timeout: 30_000 });
	await first.getByRole('button', { name: title, exact: true }).click();
	await first.getByTestId('seed-remove').click();
	await expect(grid.getByText(title)).toHaveCount(0);
});

test('a shared /latest/… link opens the story on its topic page', async ({ page }) => {
	await logIn(page);
	await page.goto('/latest/world/0');
	await expect(page).toHaveURL(/\/shell\/topics\/[^?]+\?story=/, { timeout: 60_000 });
	await expect(page.locator('article[id^="story-"]').first()).toBeVisible();
});

test('signed out, a shared /latest/… link keeps its story through sign-in, and Back does not loop (NEWS-506)', async ({ page }) => {
	const signIn = /\/shell\/sign-in\?next=%2Flatest%2Fworld%2F0$/;
	await page.goto('/how-it-works');
	await page.goto('/latest/world/0');
	await expect(page).toHaveURL(signIn, { timeout: 60_000 });
	// Giving up: the sign-in page replaced the story link, so Back leaves both.
	await page.goBack();
	await expect(page).toHaveURL(/\/how-it-works$/);

	await page.goto('/latest/world/0');
	await expect(page).toHaveURL(signIn);
	await page.getByLabel('Password', { exact: true }).fill(E2E_MVP_PASSWORD);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/shell\/topics\/[^?]+\?story=/, { timeout: 60_000 });
	await expect(page.locator('article[id^="story-"]').first()).toBeVisible();
});

test('j / k select stories and announce them without moving focus', async ({ page }) => {
	await logIn(page);
	await page.goto(`/shell/topics/${GRID!.id}`);
	const cards = section(page, GRID!.name).locator('article[id^="story-"]');
	await expect(cards.first()).toBeVisible({ timeout: 60_000 });
	const announcer = page.getByTestId('keyboard-selection-announcer');
	await expect(announcer).toHaveAttribute('aria-live', 'polite');
	await page.keyboard.press('j');
	await expect(cards.nth(0)).toHaveAttribute('aria-current', 'true');
	await expect(announcer).not.toHaveText('');
	await page.keyboard.press('j');
	await expect(cards.nth(1)).toHaveAttribute('aria-current', 'true');
	await page.keyboard.press('k');
	await expect(cards.nth(0)).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('body')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(page.locator('article[aria-current]')).toHaveCount(0);
});

for (const path of ['/shell/topics', `/shell/topics/${GRID!.id}`]) {
	test(`${path} does not scroll sideways at 375px with a card open`, async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 800 });
		await logIn(page);
		await page.goto(path);
		const full = card(page, FULL);
		await expect(full).toBeVisible({ timeout: 60_000 });
		await full.getByRole('button', { name: FULL, exact: true }).click();
		await expect(full.getByText(TOPIC_SCENARIO.fullStoryTalkingPoint)).toBeVisible();
		await noSidewaysScroll(page);
	});
}
