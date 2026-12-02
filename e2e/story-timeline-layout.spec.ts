import { expect, test, type Page } from '@playwright/test';

/**
 * Story timeline layout (NEWS-298). Computed styles that jsdom cannot check.
 * The routes are mocked, as in story-timeline-clear.spec.ts.
 */

function entry(id: string, occurredAt: string): Record<string, unknown> {
	return {
		id,
		occurredAt,
		occurredUntil: null,
		precision: 'time',
		label: 'reported',
		headline: id,
		body: null,
		changes: [],
		citations: [],
		tags: [],
	};
}

async function installStory(page: Page, readUpTo: string | null): Promise<void> {
	const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
	const payload = {
		ok: true,
		id: 'story-1',
		role: 'hub',
		status: 'developing',
		title: 'Iran talks',
		nowSummary: null,
		nowUpdatedAt: null,
		cadence: null,
		hubId: null,
		hubTitle: null,
		categories: [],
		private: false,
		hasAccount: true,
		followState: null,
		readUpTo,
		lastOpenedAt: null,
		unchangedNote: null,
		earlierSummary: null,
		entries: [
			entry('a', '2026-11-26T14:00:00.000Z'),
			entry('b', '2026-11-26T13:00:00.000Z'),
			entry('c', '2026-11-26T12:00:00.000Z'),
		],
	};
	await page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: null })));
	await page.route('**/api/stories/*/timeline', (route) => route.fulfill(json(payload)));
	await page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false })));
	await page.route('**/api/stories/*/read-marker', (route) => route.fulfill(json({ ok: true })));
}

async function borders(page: Page, id: string): Promise<{ top: string; left: string }> {
	return page.locator(`[data-entry-id="${id}"]`).evaluate((el) => {
		const style = getComputedStyle(el);
		return { top: style.borderTopColor, left: style.borderLeftColor };
	});
}

test('a highlighted entry inside the new block keeps its box on all four sides', async ({ page }) => {
	await installStory(page, null);
	await page.goto('/shell/story/story-1?entry=b');
	await expect(page.locator('[data-entry-id="b"]')).toHaveAttribute('data-highlight', 'true');
	await expect(page.locator('[data-entry-id="a"]')).toHaveAttribute('data-new', 'true');

	const highlighted = await borders(page, 'b');
	expect(highlighted.top).not.toBe('rgba(0, 0, 0, 0)');
	expect(highlighted.top).toBe(highlighted.left);
	// The row after it, still in the new block, has no rule above it.
	expect((await borders(page, 'c')).top).toBe('rgba(0, 0, 0, 0)');
});

test('below 640px each entry is one column with the date above it', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await installStory(page, '2026-11-26T13:30:00.000Z');
	await page.goto('/shell/story/story-1');
	const row = page.locator('[data-entry-id="c"]');
	await expect(row).toBeVisible();
	const when = await row.locator('.when').boundingBox();
	const main = await row.locator('.entry').boundingBox();
	expect(when && main).toBeTruthy();
	expect(when!.y + when!.height).toBeLessThanOrEqual(main!.y + 1);
	expect(Math.abs(when!.x - main!.x)).toBeLessThan(2);
});
