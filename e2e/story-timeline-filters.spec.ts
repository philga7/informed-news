import { expect, test, type Page } from '@playwright/test';

/**
 * Chips, "New only" and paging on /shell/story/:id (NEWS-280): clearing in a real
 * layout, at a desktop and a phone width. The routes are mocked.
 */

const NEWEST = '2026-11-26T14:00:00.000Z';
const MARK = '2026-11-26T12:30:00.000Z';
const FILLER = 'The envoy waited through another round of talks. '.repeat(6);
const CAUGHT = '✓ Caught up. The +2 cleared when you scrolled past the new entries.';

function entry(id: string, occurredAt: string, tags: string[], body: string | null): Record<string, unknown> {
	return {
		id,
		occurredAt,
		occurredUntil: null,
		precision: 'time',
		label: 'reported',
		headline: id,
		body,
		changes: [],
		citations: [],
		tags: tags.map((slug) => ({ slug, name: slug })),
	};
}

/** Two new entries (only the first tagged `talks`), then `older` read ones tagged `talks`. */
function rows(older: number, body: string | null): Record<string, unknown>[] {
	const list = [
		entry('n1', NEWEST, ['talks'], body),
		entry('n2', '2026-11-26T13:00:00.000Z', ['sanctions'], body),
	];
	for (let index = 0; index < older; index += 1) {
		const at = new Date(Date.parse('2026-11-20T12:00:00.000Z') - index * 3_600_000).toISOString();
		list.push(entry(`old-${index}`, at, ['talks'], body));
	}
	return list;
}

async function installStory(page: Page, entries: Record<string, unknown>[]): Promise<string[]> {
	const reads: string[] = [];
	const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
	await page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: null })));
	await page.route('**/api/stories/*/timeline', (route) =>
		route.fulfill(
			json({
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
				readUpTo: MARK,
				lastOpenedAt: MARK,
				unchangedNote: null,
				earlierSummary: 'the first round',
				entries,
			}),
		),
	);
	await page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false })));
	await page.route('**/api/stories/*/read-marker', async (route) => {
		const body = route.request().postDataJSON() as { readUpTo?: string };
		if (typeof body.readUpTo === 'string') reads.push(body.readUpTo);
		await route.fulfill(json({ ok: true }));
	});
	return reads;
}

const chip = (page: Page, name: RegExp) =>
	page.getByRole('group', { name: 'Filter entries' }).getByRole('button', { name });
const shownRows = (page: Page) => page.locator('[data-entry-id]');
const footer = (page: Page) => page.getByRole('button', { name: /^Showing / });

async function wheelToEnd(page: Page): Promise<void> {
	await page.mouse.move(200, 400);
	for (let step = 0; step < 30; step += 1) {
		await page.mouse.wheel(0, 900);
		const room = await page.evaluate(() => {
			const root = document.scrollingElement ?? document.documentElement;
			return root.scrollHeight - root.clientHeight - root.scrollTop;
		});
		if (room <= 1) return;
		await page.waitForTimeout(50);
	}
}

for (const [width, height] of [
	[1280, 800],
	[390, 844],
] as const) {
	test.describe(`at ${width}px`, () => {
		test.use({ viewport: { width, height } });

		test('a chip that hides a new entry pauses clearing until All shows it again', async ({ page }) => {
			const reads = await installStory(page, rows(14, FILLER));
			await page.goto('/shell/story/story-1');
			await expect(shownRows(page)).toHaveCount(10);
			await chip(page, /^Talks/).click();
			await expect(shownRows(page)).toHaveCount(9);
			await wheelToEnd(page);
			await page.waitForTimeout(1_500);
			expect(reads).toEqual([]);
			await page.evaluate(() => window.scrollTo(0, 0));
			await chip(page, /^All/).click();
			await page.waitForTimeout(500);
			expect(reads).toEqual([]);
			await wheelToEnd(page);
			await expect.poll(() => reads).toEqual([NEWEST]);
			await expect(page.getByText(CAUGHT)).toBeVisible();
		});

		test('the footer shows 10 more and a click on it never clears, even with a jitter', async ({ page }) => {
			const reads = await installStory(page, rows(24, FILLER));
			await page.goto('/shell/story/story-1');
			await expect(shownRows(page)).toHaveCount(10);
			await expect(footer(page)).toContainText('Showing 10 of 26 entries · earlier: the first round (');
			// Reach the end with no gesture, so only the click could clear.
			await page.waitForTimeout(300);
			await footer(page).scrollIntoViewIfNeeded();
			const box = (await footer(page).boundingBox())!;
			await page.mouse.move(box.x + 20, box.y + box.height / 2);
			await page.mouse.down();
			await page.mouse.move(box.x + 23, box.y + box.height / 2 + 1, { steps: 3 });
			await page.mouse.up();
			await expect(shownRows(page)).toHaveCount(20);
			await page.waitForTimeout(1_500);
			expect(reads).toEqual([]);
			await footer(page).click();
			await expect(shownRows(page)).toHaveCount(26);
			await expect(footer(page)).toHaveCount(0);
			// The footer is gone, so focus moves to the first newly shown entry (NEWS-326).
			await expect(page.locator('[data-entry-id="old-18"]')).toBeFocused();
			await page.waitForTimeout(1_500);
			expect(reads).toEqual([]);
		});

		test('Enter on the last footer moves focus to the first new row and never clears (NEWS-326)', async ({ page }) => {
			const reads = await installStory(page, rows(14, FILLER));
			await page.goto('/shell/story/story-1');
			await expect(shownRows(page)).toHaveCount(10);
			await footer(page).focus();
			await page.keyboard.press('Enter');
			await expect(shownRows(page)).toHaveCount(16);
			await expect(page.locator('[data-entry-id="old-8"]')).toBeFocused();
			await page.waitForTimeout(1_500);
			expect(reads).toEqual([]);
		});

		test('New only on a long page leaves a short one, which clears after about five seconds', async ({ page }) => {
			const reads = await installStory(page, rows(14, null).map((row, index) => (index < 2 ? row : { ...row, body: FILLER })));
			await page.setViewportSize({ width, height: 1400 });
			await page.goto('/shell/story/story-1');
			const canScroll = () =>
				page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
			await expect(shownRows(page)).toHaveCount(10);
			expect(await canScroll()).toBeGreaterThan(1);
			await page.getByRole('switch', { name: 'New only' }).click();
			await expect(shownRows(page)).toHaveCount(2);
			await expect(footer(page)).toHaveCount(0);
			expect(await canScroll()).toBeLessThanOrEqual(1);
			await page.waitForTimeout(3_500);
			expect(reads).toEqual([]);
			await expect.poll(() => reads, { timeout: 4_000 }).toEqual([NEWEST]);
		});
	});
}

for (const width of [375, 390, 640, 1280]) {
	test(`long tag names and a long earlier summary do not scroll the page sideways at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		const entries = rows(14, null).map((row) => ({
			...row,
			tags: [{ slug: 'x'.repeat(200), name: 'x'.repeat(200) }],
		}));
		await installStory(page, entries);
		await page.goto('/shell/story/story-1');
		await expect(footer(page)).toBeVisible();
		const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(over).toBeLessThanOrEqual(0);
	});
}
