import type { Page } from '@playwright/test';

/** Open every closed card on the story page (NEWS-571). Waits for the rail first. */
export async function openCards(page: Page): Promise<void> {
	await page.locator('.story-rail').waitFor();
	const closed = page.locator('.branches details:not([open]) > summary, .story-rail details:not([open]) > summary');
	while ((await closed.count()) > 0) await closed.first().click();
}
