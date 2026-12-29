import { expect, test, type Page } from '@playwright/test';

/**
 * CFP about this story (NEWS-489): the rail panel's place and layout, which jsdom
 * cannot measure. Routes are mocked.
 */

function install(page: Page): Promise<void> {
	const json = (body: unknown) => ({
		status: 200,
		contentType: 'application/json',
		body: JSON.stringify(body),
	});
	const timeline = {
		ok: true,
		id: 'story-1',
		role: 'hub',
		status: 'developing',
		title: 'Iran talks',
		nowSummary: 'Talks stalled',
		nowUpdatedAt: null,
		cadence: null,
		hubId: null,
		hubTitle: null,
		categories: [],
		private: false,
		hasAccount: true,
		followState: null,
		readUpTo: '2026-11-01T00:00:00.000Z',
		lastOpenedAt: null,
		unchangedNote: null,
		earlierSummary: null,
		entries: [
			{
				id: 'a',
				occurredAt: '2026-11-12',
				occurredUntil: null,
				precision: 'day',
				label: 'reported',
				headline: 'Hormuz entry',
				body: null,
				changes: [],
				citations: [],
				tags: [],
			},
		],
	};
	const cfp = Array.from({ length: 12 }, (_, index) => ({
		id: `c${index}`,
		roundupAt: new Date(Date.UTC(2026, 10, 20, 12, 0) - index * 3_600_000).toISOString(),
		title: `Iranian drones shot down over a very long headline number ${index} ${'word '.repeat(12)}`,
		url: `https://example.com/${index}`,
		topic: null,
		sourceName: `a-rather-long-source-name-${index}.example.com`,
		status: null,
		storyId: 'story-1',
		// NEWS-534: the site matched this one.
		...(index === 0 ? { matched: true } : {}),
	}));
	const rail = {
		ok: true,
		seats: [],
		dates: [],
		sources: { groups: [], note: null },
		related: [],
		modules: [],
		branches: [],
		breaking: [
			{ id: 'b1', occurredAt: '2026-11-18T10:00:00.000Z', headline: 'Drones intercepted', label: 'on_record', storyId: 'story-1', entryId: 'a' },
		],
		cfp,
		alsoIn: [],
	};
	return Promise.all([
		page.route('**/api/me', (route) => route.fulfill(json({ ok: true, admin: true, user: { email: 'a@b.c' } }))),
		page.route('**/api/stories/*/timeline', (route) => route.fulfill(json(timeline))),
		page.route('**/api/stories/*/rail', (route) => route.fulfill(json(rail))),
		page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false }))),
		page.route('**/api/stories/*/read-marker', (route) => route.fulfill(json({ ok: true }))),
	]).then(() => undefined);
}

for (const width of [1280, 390, 375, 320]) {
	test(`at ${width}px the CFP panel sits under Breaking and the timeline, with no sideways scroll`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page);
		await page.goto('/shell/story/story-1');
		const breaking = page.getByRole('heading', { name: 'BREAKING ABOUT THIS STORY' });
		const heading = page.getByRole('heading', { name: 'CFP ABOUT THIS STORY' });
		await expect(heading).toBeVisible();
		const breakingBox = await breaking.boundingBox();
		const headingBox = await heading.boundingBox();
		const timelineBox = await page.locator('section.timeline').boundingBox();
		if (!breakingBox || !headingBox || !timelineBox) throw new Error('missing box');
		expect(headingBox.y).toBeGreaterThan(breakingBox.y);
		if (width >= 640) {
			// Rail beside the timeline: the panel is in the right column, under Breaking.
			expect(headingBox.x).toBeGreaterThan(timelineBox.x + timelineBox.width - 1);
		} else {
			// Rail folded under the timeline.
			expect(headingBox.y).toBeGreaterThan(timelineBox.y + timelineBox.height - 1);
		}
		const panel = page.getByRole('region', { name: /cfp about this story/i });
		if (width < 640) {
			const closed = page.locator('.story-rail details:not([open]) > summary');
			while ((await closed.count()) > 0) await closed.first().click();
		}
		await expect(panel.getByText('5 of 12')).toBeVisible();
		const button = panel.getByRole('button', { name: 'Show all 12' });
		await expect(button).toBeVisible();
		await expect(panel.getByText('matched automatically')).toHaveCount(1);
		const unlink = panel.getByRole('button', { name: /^Unlink:/ });
		if (width < 640) expect((await unlink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
		await unlink.click();
		await expect(panel.getByRole('button', { name: /^Unlink for good:/ })).toBeVisible();
		if (process.env.SHOT_DIR) await panel.screenshot({ path: `${process.env.SHOT_DIR}/cfp-${width}.png` });
		if (width < 640) {
			const box = await button.boundingBox();
			const panelBox = await panel.boundingBox();
			if (!box || !panelBox) throw new Error('missing button');
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(box.width).toBeGreaterThan(panelBox.width - 40);
		}
		await button.click();
		await expect(panel.getByRole('listitem')).toHaveCount(12);
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(1);
	});
}
