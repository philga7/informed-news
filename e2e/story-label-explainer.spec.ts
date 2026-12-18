import { expect, test, type Page } from '@playwright/test';

/**
 * Label explainer and Report link on the story page (NEWS-461). Sizes and overflow that
 * jsdom cannot check. The routes are mocked, as in story-timeline-layout.spec.ts.
 */

function entry(id: string, label: string): Record<string, unknown> {
	return {
		id,
		occurredAt: '2026-11-26T14:00:00.000Z',
		occurredUntil: null,
		precision: 'time',
		label,
		headline: `Headline ${id}`,
		body: null,
		changes: [],
		citations: [{ outlet: 'KAN via Al Jazeera', url: 'https://kan.example/a' }],
		tags: [],
	};
}

async function installStory(page: Page): Promise<void> {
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
		readUpTo: null,
		lastOpenedAt: null,
		unchangedNote: null,
		earlierSummary: null,
		entries: [entry('a', 'single_outlet'), entry('b', 'claim_no_evidence_shown')],
	};
	await page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: null })));
	await page.route('**/api/stories/*/timeline', (route) => route.fulfill(json(payload)));
	await page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false })));
	await page.route('**/api/stories/*/read-marker', (route) => route.fulfill(json({ ok: true })));
}

for (const width of [1280, 390, 375, 320]) {
	test(`label explainer and Report link at ${width}px`, async ({ page }) => {
		const phone = width < 640;
		await page.setViewportSize({ width, height: 800 });
		await installStory(page);
		await page.goto('/shell/story/story-1');
		const entryA = page.locator('[data-entry-id="a"]');
		const chip = entryA.getByRole('button', { name: /SINGLE OUTLET/ });
		await expect(chip).toHaveAttribute('aria-expanded', 'false');
		if (phone) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);

		// Keyboard: Tab to the chip, Enter opens, Space toggles it shut, Enter opens again.
		await chip.focus();
		await page.keyboard.press('Enter');
		await expect(chip).toHaveAttribute('aria-expanded', 'true');
		await page.keyboard.press('Space');
		await expect(chip).toHaveAttribute('aria-expanded', 'false');
		await page.keyboard.press('Enter');
		await expect(chip).toHaveAttribute('aria-expanded', 'true');
		await expect(entryA.getByText('one outlet, not yet confirmed by anyone else.')).toBeVisible();
		await expect(entryA.getByText('This update: 1 source.')).toBeVisible();
		const how = entryA.getByRole('link', { name: /How labels are set/ });
		await expect(how).toHaveAttribute('href', '/how-it-works#label-single_outlet');
		if (phone) expect((await how.boundingBox())!.height).toBeGreaterThanOrEqual(44);

		// The longest label, open, still fits the screen.
		const longChip = page.locator('[data-entry-id="b"]').getByRole('button', { name: /NO EVIDENCE SHOWN/ });
		await longChip.click();
		await expect(chip).toHaveAttribute('aria-expanded', 'false');
		const noSideways = await page.evaluate(
			() => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
		);
		expect(noSideways).toBe(true);

		await page.keyboard.press('Escape');
		await expect(longChip).toHaveAttribute('aria-expanded', 'false');
		await expect(longChip).toBeFocused();

		await chip.click();
		await page.mouse.click(2, 2);
		await expect(chip).toHaveAttribute('aria-expanded', 'false');

		const report = entryA.getByRole('link', { name: 'Report' });
		await expect(report).toHaveAttribute('href', /^mailto:informednewsbugs\+informedcrewbot@mail\.grokbot\.com\?subject=/);
		if (phone) expect((await report.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	});
}
