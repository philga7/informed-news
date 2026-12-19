import { expect, test, type Page } from '@playwright/test';

/**
 * Story page right rail (NEWS-281). Layout that jsdom cannot measure.
 * Routes are mocked, as in story-timeline-layout.spec.ts.
 */

const LONG = 'X'.repeat(200);

function install(page: Page, rail: Record<string, unknown>, entries: unknown[]): Promise<void> {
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
		nowSummary: LONG,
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
		entries,
	};
	return Promise.all([
		page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: { email: 'a@b.c' } }))),
		page.route('**/api/stories/*/timeline', (route) => route.fulfill(json(timeline))),
		page.route('**/api/stories/*/rail', (route) => route.fulfill(json({ ok: true, ...rail }))),
		page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false }))),
		page.route('**/api/stories/*/read-marker', (route) => route.fulfill(json({ ok: true }))),
	]).then(() => undefined);
}

const rail = {
	seats: [
		{
			title: 'Seats - 26th Knesset',
			segments: [
				{ name: 'Coalition', value: 58 },
				{ name: LONG, value: 52 },
			],
			threshold: 61,
			note: '61 to govern - neither bloc has it',
		},
	],
	dates: [{ startsOn: '2026-12-09', endsOn: '2026-12-11', label: LONG }],
	sources: {
		groups: [{ label: 'Israeli outlets', outlets: [{ name: LONG, count: 4, url: 'https://toi.example/1' }] }],
		note: null,
	},
	related: [{ id: 'hub-1', title: 'Iran war', note: 'part of Iran war' }],
};

const entries = [
	{
		id: 'a',
		occurredAt: '2026-11-12',
		occurredUntil: null,
		precision: 'day',
		label: 'reported',
		headline: 'Latest',
		body: null,
		changes: [],
		citations: [],
		tags: [],
	},
];

async function boxes(page: Page): Promise<{ rail: { x: number; y: number }; timeline: { x: number; y: number; bottom: number } }> {
	const railBox = await page.locator('.story-rail').boundingBox();
	const timelineBox = await page.locator('section.timeline').boundingBox();
	if (!railBox || !timelineBox) throw new Error('missing rail or timeline');
	return {
		rail: { x: railBox.x, y: railBox.y },
		timeline: { x: timelineBox.x, y: timelineBox.y, bottom: timelineBox.y + timelineBox.height },
	};
}

for (const width of [1280, 833]) {
	test(`at ${width}px the rail is to the right of the timeline`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page, rail, entries);
		await page.goto('/shell/story/story-1');
		await expect(page.getByRole('heading', { name: 'Seats - 26th Knesset' })).toBeVisible();
		const box = await boxes(page);
		expect(box.rail.x).toBeGreaterThan(box.timeline.x);
	});
}

for (const width of [640, 390, 375]) {
	test(`at ${width}px the rail sits under the timeline`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page, rail, entries);
		await page.goto('/shell/story/story-1');
		await expect(page.getByRole('heading', { name: 'Seats - 26th Knesset' })).toBeVisible();
		const box = await boxes(page);
		expect(box.rail.y).toBeGreaterThanOrEqual(box.timeline.bottom - 1);
	});
}

test('a long unspaced string does not widen a 375px page, and a reload keeps the rail', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 800 });
	await install(page, rail, entries);
	await page.goto('/shell/story/story-1');
	await expect(page.getByRole('heading', { name: 'Seats - 26th Knesset' })).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(1);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Seats - 26th Knesset' })).toBeVisible();
});

/** NEWS-456: the seats panel draws as a chamber at 360px and wider, the bar below. */
const chamberRail = {
	...rail,
	seats: [
		{
			title: 'Seats - 26th Knesset',
			segments: [
				{ name: 'Coalition', value: 58 },
				{ name: LONG, value: 52 },
			],
			threshold: 61,
			total: 120,
			note: '61 to govern - neither bloc has it',
		},
	],
};

for (const [width, kind] of [
	[1280, 'chamber'],
	[390, 'chamber'],
	[375, 'chamber'],
	[320, 'bar'],
] as const) {
	test(`at ${width}px the seats draw as a ${kind}, with no sideways scroll`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page, chamberRail, entries);
		await page.goto('/shell/story/story-1');
		const heading = page.getByRole('heading', { name: 'Seats - 26th Knesset' });
		await expect(heading).toBeVisible();
		// A phone folds the rail: open the seats card.
		if (width < 640) await heading.click();
		await expect(page.locator(`[data-seats="${kind}"]`)).toBeVisible();
		if (kind === 'chamber') {
			await expect(page.locator('[data-seat]')).toHaveCount(120);
			await expect(page.locator('[data-threshold-label="true"]')).toHaveText('61');
			const chart = await page.locator('[data-seats="chamber"]').boundingBox();
			const card = await page.locator('[data-seats="chamber"]').locator('xpath=ancestor::section[1]').boundingBox();
			if (!chart || !card) throw new Error('missing chamber');
			expect(chart.x + chart.width).toBeLessThanOrEqual(card.x + card.width + 1);
		}
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(1);
	});
}
