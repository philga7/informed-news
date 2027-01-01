import { expect, test, type Page } from '@playwright/test';
import { openCards } from './open-cards';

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
		await openCards(page);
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
		await openCards(page);
		await expect(page.getByRole('heading', { name: 'Seats - 26th Knesset' })).toBeVisible();
		const box = await boxes(page);
		expect(box.rail.y).toBeGreaterThanOrEqual(box.timeline.bottom - 1);
	});
}

test('a long unspaced string does not widen a 375px page, and a reload keeps the rail', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 800 });
	await install(page, rail, entries);
	await page.goto('/shell/story/story-1');
	await openCards(page);
	await expect(page.getByRole('heading', { name: 'Seats - 26th Knesset' })).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(1);
	await page.reload();
	await openCards(page);
	await expect(page.getByRole('heading', { name: 'Seats - 26th Knesset' })).toBeVisible();
});

/** NEWS-571: every card starts closed, says what is inside, and opens by mouse or keyboard. */
for (const width of [1280, 390]) {
	test(`at ${width}px the rail is closed cards that open in place and never mark the story read`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		const reads: string[] = [];
		await install(page, rail, entries);
		page.on('request', (request) => {
			if (request.url().includes('/read-marker') && (request.postData() ?? '').includes('readUpTo')) reads.push(request.postData()!);
		});
		await page.goto('/shell/story/story-1');
		const headings = page.locator('.story-rail summary');
		await expect(headings).toHaveCount(4);
		await expect(page.locator('.story-rail details[open]')).toHaveCount(0);
		await expect(headings.first()).toContainText('Seats - 26th Knesset');
		for (const heading of await headings.all()) expect((await heading.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await headings.first().focus();
		await page.keyboard.press('Space');
		await expect(page.getByRole('heading', { name: 'Seats - 26th Knesset' })).toBeVisible();
		await headings.nth(1).click();
		await expect(page.locator('.story-rail details[open]')).toHaveCount(2);
		await headings.nth(1).click();
		await expect(page.locator('.story-rail details[open]')).toHaveCount(1);
		expect(reads).toEqual([]);
	});
}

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
		await openCards(page);
		const heading = page.getByRole('heading', { name: 'Seats - 26th Knesset' });
		await expect(heading).toBeVisible();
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

/** NEWS-443: a bloc lists its parties; the chamber shades them, the legend lists them, the bar stays blocs only. */
const partyRail = {
	...rail,
	seats: [
		{
			title: 'Seats - 26th Knesset',
			segments: [
				{
					name: 'Coalition',
					value: 58,
					parties: [
						{ name: 'Party A', value: 32 },
						{ name: 'Party B', value: 11 },
						{ name: 'Party C', value: 8 },
						{ name: 'Party D', value: 7 },
					],
				},
				{
					name: 'Opposition',
					value: 52,
					parties: [
						{ name: 'Party E', value: 24 },
						{ name: 'Party F', value: 12 },
						{ name: 'Party G', value: 10 },
						{ name: 'Party H', value: 6 },
					],
				},
			],
			threshold: 61,
			total: 120,
			note: null,
		},
	],
};

for (const [width, kind] of [
	[1280, 'chamber'],
	[390, 'chamber'],
	[375, 'chamber'],
	[320, 'bar'],
] as const) {
	test(`at ${width}px the party seats draw as a ${kind} with the parties in the legend, no sideways scroll`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page, partyRail, entries);
		await page.goto('/shell/story/story-1');
		await openCards(page);
		const heading = page.getByRole('heading', { name: 'Seats - 26th Knesset' });
		await expect(heading).toBeVisible();
		await expect(page.locator(`[data-seats="${kind}"]`)).toBeVisible();
		if (kind === 'chamber') {
			await expect(page.locator('[data-seat]')).toHaveCount(120);
			const fills = await page.locator('circle[data-seat]').evaluateAll((seats) => seats.map((seat) => seat.getAttribute('fill')));
			expect(new Set(fills.slice(0, 58)).size).toBe(4);
			expect(new Set(fills.slice(68)).size).toBe(4);
		} else {
			await expect(page.locator('.seat-fill .seg')).toHaveCount(3);
		}
		const coalition = page.locator('[data-parties="0"]');
		await expect(coalition).toBeVisible();
		await expect(coalition.locator('li')).toHaveCount(4);
		await expect(coalition).toContainText('Party A');
		await expect(coalition).toContainText('32');
		if (width < 640) {
			// One line of parties under the bloc's total (a wrapped line at 320 is allowed to take two).
			const rows = await coalition.locator('li').evaluateAll((items) => new Set(items.map((item) => Math.round(item.getBoundingClientRect().top))).size);
			expect(rows).toBeLessThanOrEqual(width < 360 ? 2 : 1);
		}
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(1);
	});
}
