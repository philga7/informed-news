import { expect, test, type Page } from '@playwright/test';

/**
 * Telegram links on /shell/story/:id (NEWS-301): the banner, Dismiss, the badge,
 * and the address after Dismiss. The routes are mocked.
 */

const BANNER = 'Opened from Telegram · jumped to the entry it was about';

function entry(id: string, occurredAt: string): Record<string, unknown> {
	return {
		id,
		occurredAt,
		occurredUntil: null,
		precision: 'time',
		label: 'official_ruling',
		headline: `Headline ${id}`,
		body: 'One short paragraph.',
		changes: [],
		citations: [],
		tags: [],
	};
}

async function installStory(page: Page): Promise<void> {
	const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
	await page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: null })));
	await page.route('**/api/stories/*/timeline', (route) =>
		route.fulfill(
			json({
				ok: true,
				id: 'story-1',
				role: 'hub',
				status: 'developing',
				title: 'Israel election',
				nowSummary: 'Certified result stands.',
				nowUpdatedAt: '2026-11-13T02:00:00.000Z',
				cadence: 'twice daily, 9 AM and 9 PM',
				hubId: null,
				hubTitle: null,
				categories: [
					{ id: 'elections', name: 'Elections' },
					{ id: 'me', name: 'Middle East' },
				],
				private: false,
				hasAccount: true,
				followState: null,
				readUpTo: '2026-11-12T00:00:00.000Z',
				lastOpenedAt: '2026-11-12T03:00:00.000Z',
				unchangedNote: null,
				earlierSummary: null,
				entries: [entry('e1', '2026-11-13T02:00:00.000Z'), entry('e2', '2026-11-12T14:00:00.000Z')],
			}),
		),
	);
	await page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false })));
	await page.route('**/api/stories/*/read-marker', (route) => route.fulfill(json({ ok: true })));
}

test('Dismiss hides the banner, keeps the badge, and a reload brings no banner back', async ({ page }) => {
	await installStory(page);
	await page.goto('/shell/story/story-1?entry=e2&from=telegram');
	const banner = page.locator('[data-telegram-banner]');
	await expect(banner).toContainText(BANNER);
	const badge = page.locator('[data-entry-id="e2"]').getByText('From Telegram', { exact: true });
	await expect(badge).toBeVisible();
	await expect(page.locator('[data-entry-id="e2"]')).toHaveAttribute('data-highlight', 'true');

	await banner.getByRole('button', { name: 'Dismiss' }).click();
	await expect(banner).toHaveCount(0);
	await expect(badge).toBeVisible();
	await expect.poll(() => new URL(page.url()).search).toBe('?entry=e2');

	await page.reload();
	await expect(page.locator('[data-entry-id="e2"]')).toHaveAttribute('data-highlight', 'true');
	await expect(page.locator('[data-telegram-banner]')).toHaveCount(0);
	await expect(page.getByText('From Telegram', { exact: true })).toHaveCount(0);
});

test('an entry link without from=telegram shows the highlight only', async ({ page }) => {
	await installStory(page);
	await page.goto('/shell/story/story-1?entry=e2');
	await expect(page.locator('[data-entry-id="e2"]')).toHaveAttribute('data-highlight', 'true');
	await expect(page.locator('[data-telegram-banner]')).toHaveCount(0);
	await expect(page.getByText('From Telegram', { exact: true })).toHaveCount(0);
});
