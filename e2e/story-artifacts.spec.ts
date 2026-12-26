import { expect, test, type Page } from '@playwright/test';

/**
 * Artifacts (NEWS-515): the rail panel's place and layout and the timeline links,
 * which jsdom cannot measure. Routes are mocked.
 */

function install(page: Page): Promise<void> {
	const json = (body: unknown) => ({
		status: 200,
		contentType: 'application/json',
		body: JSON.stringify(body),
	});
	const artifacts = Array.from({ length: 7 }, (_, index) => ({
		id: `a${index}`,
		type: index % 2 === 0 ? 'executive_order' : 'document',
		title: `Reimposing certain sanctions with respect to a very long title ${index} ${'word '.repeat(12)}`,
		issuer: 'A rather long issuing body, Office of the Secretary',
		url: `https://example.gov/${index}/${'x'.repeat(80)}`,
		date: `20${25 - index}-05-31`,
		reference: `EO 1384${index}`,
	}));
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
				citations: [{ outlet: 'Reuters', url: 'https://example.com/r' }],
				artifacts: [artifacts[0], { ...artifacts[1], reference: null }, { id: 'gone', removed: { text: 'Removed on 2026-12-26: withdrawn' } }],
				tags: [],
			},
		],
	};
	const rail = {
		ok: true,
		seats: [],
		dates: [],
		sources: { groups: [{ label: null, outlets: [{ name: 'Reuters', count: 6, url: 'https://example.com/r' }] }], note: null },
		related: [],
		modules: [],
		branches: [],
		breaking: [],
		cfp: [],
		artifacts,
		alsoIn: [],
	};
	return Promise.all([
		page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: { email: 'a@b.c' } }))),
		page.route('**/api/stories/*/timeline', (route) => route.fulfill(json(timeline))),
		page.route('**/api/stories/*/rail', (route) => route.fulfill(json(rail))),
		page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false }))),
		page.route('**/api/stories/*/read-marker', (route) => route.fulfill(json({ ok: true }))),
	]).then(() => undefined);
}

for (const width of [1280, 390, 320]) {
	test(`at ${width}px ARTIFACTS sits just above Sources, with no sideways scroll`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page);
		await page.goto('/shell/story/story-1');
		const panel = page.getByRole('region', { name: 'ARTIFACTS' });
		await expect(panel).toBeVisible();
		const phone = width < 640;
		if (phone) {
			const closed = page.locator('.story-rail details:not([open]) > summary');
			while ((await closed.count()) > 0) await closed.first().click();
		}
		const headings = await page.locator('.story-rail').getByRole('heading', { level: 3 }).allTextContents();
		expect(headings.slice(-2)).toEqual(['ARTIFACTS', 'SOURCES - CITED IN THESE ENTRIES']);
		await expect(panel.getByText('5 of 7')).toBeVisible();
		const button = panel.getByRole('button', { name: 'Show all 7' });
		if (phone) {
			for (const target of [button, panel.getByRole('link').first()]) {
				expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
			}
		}
		await button.click();
		await expect(panel.getByRole('listitem')).toHaveCount(7);
		await expect(page.locator('.cites > *')).toHaveCount(4);
		await expect(page.locator('.cites > *').first()).toContainText('Order EO 13840');
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(1);
	});
}
