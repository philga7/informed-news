import { expect, test, type Page } from '@playwright/test';

/**
 * The top of the story's NOW box (NEWS-523): the state line, the check times, and "How we know"
 * by mouse and keyboard, with nothing scrolling sideways down to 320px. Routes are mocked.
 */

const LONG = 'X'.repeat(200);
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T00:00:00.000Z`;
const cite = (n: number, headline: string) => ({ id: `e${n}`, occurredAt: day(n), precision: 'day', headline, label: 'reported', outlets: ['Reuters', 'The Star (Reuters)', LONG] });

async function open(page: Page): Promise<void> {
	const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
	const entries = Array.from({ length: 28 }, (_, i) => ({
		id: `e${28 - i}`, occurredAt: day(28 - i), occurredUntil: null, precision: 'day', label: 'reported',
		headline: `Headline ${28 - i}`, body: null, changes: ['One change'], citations: [], tags: [],
	}));
	const timeline = {
		ok: true, id: 'story-1', role: 'hub', status: 'active', title: 'Strait of Hormuz escorts',
		nowSummary: 'The strait stays open to escorted tankers while talks wait for a date.', nowUpdatedAt: null, cadence: null,
		hubId: null, hubTitle: null, categories: [], private: false, hasAccount: true, followState: null, readUpTo: day(28),
		lastOpenedAt: null, unchangedNote: null, earlierSummary: null, entries,
	};
	const check = {
		lastCheckedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
		nextCheckAt: new Date(Date.now() + 9 * 3_600_000).toISOString(),
		recorded: { searches: 6, entriesAdded: 3, sites: ['reuters.com', `${'a'.repeat(60)}.example.com`, 'cnn.com'] },
		line: { text: 'The US is weighing a return to major strikes on Iran, with no decision announced. A ship was hit off Fujairah.', label: 'reported', entries: [cite(4, 'Cabinet meets'), cite(27, LONG)] },
		labels: [{ label: 'official', count: 1 }, { label: 'on_record', count: 3 }, { label: 'reported', count: 4 }, { label: 'claim_no_evidence_shown', count: 2 }],
	};
	const rail = { ok: true, seats: [], dates: [], sources: { groups: [], note: null }, related: [], check };
	await page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: { email: 'a@b.c' } })));
	await page.route('**/api/stories/*/timeline', (route) => route.fulfill(json(timeline)));
	await page.route('**/api/stories/*/rail', (route) => route.fulfill(json(rail)));
	await page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false })));
	await page.route('**/api/stories/*/read-marker', (route) => route.fulfill(json({ ok: true })));
	await page.goto('/shell/story/story-1');
}

const button = (page: Page) => page.getByRole('button', { name: 'How we know' });
const drawer = (page: Page) => page.getByRole('region', { name: 'How we know' });
const noSideScroll = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('computer: opens and closes by keyboard, and a link jumps to its entry', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await open(page);
	await expect(drawer(page)).toBeHidden();
	await button(page).focus();
	await page.keyboard.press('Enter');
	await expect(drawer(page)).toBeVisible();
	await expect(drawer(page)).toContainText('Searched the web 6 times and added 3 entries.');
	expect(await noSideScroll(page)).toBe(true);
	await page.keyboard.press('Tab');
	await expect(drawer(page).getByRole('link').first()).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-entry-id="e4"]')).toBeInViewport();
	await expect(page.locator('[data-entry-id="e4"]')).toHaveAttribute('data-highlight', 'true');
	await button(page).press('Space');
	await expect(drawer(page)).toBeHidden();
});

for (const width of [390, 320]) {
	test(`phone ${width}: a full-width 44px button, and nothing scrolls sideways`, async ({ page }) => {
		await page.setViewportSize({ width, height: 844 });
		await open(page);
		const row = (await button(page).boundingBox())!;
		expect(row.height).toBeGreaterThanOrEqual(44);
		expect(row.width).toBeGreaterThan(width * 0.7);
		expect(await noSideScroll(page)).toBe(true);
		await button(page).click();
		await expect(drawer(page)).toBeVisible();
		expect((await drawer(page).getByRole('link').first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
		expect(await noSideScroll(page)).toBe(true);
	});
}
