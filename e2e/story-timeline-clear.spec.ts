import { expect, test, type Page, type Route } from '@playwright/test';
import { openCards } from './open-cards';

/**
 * Scroll clearing on /shell/story/:id. The hermetic stack serves the built shell.
 * These routes are mocked so the cases do not depend on a stored story.
 */

type MarkerBody = { openedAt?: string; readUpTo?: string };

type MarkerPut = { body: MarkerBody; at: number };

type TimelineEntry = {
	id: string;
	occurredAt: string;
	occurredUntil: null;
	precision: 'time';
	label: 'reported';
	headline: string;
	body: string | null;
	changes: string[];
	citations: [];
	tags: [];
};

const LOADED_OPEN = '2026-11-25T18:30:00.000Z';
const RESPONSE_OPEN = '2030-05-05T08:15:00.000Z';
const MARK = '2026-11-26T12:00:00.000Z';
const NEWEST = '2026-11-26T14:00:00.000Z';
const FILLER = 'The envoy waited through another round of talks. '.repeat(6);

function entry(id: string, occurredAt: string, headline: string, body: string | null = null): TimelineEntry {
	return {
		id,
		occurredAt,
		occurredUntil: null,
		precision: 'time',
		label: 'reported',
		headline,
		body,
		changes: [],
		citations: [],
		tags: [],
	};
}

function timeline(entries: TimelineEntry[], readUpTo: string | null): Record<string, unknown> {
	return {
		ok: true,
		id: 'story-1',
		role: 'hub',
		status: 'developing',
		title: 'Iran talks',
		nowSummary: 'Envoy is in Muscat',
		nowUpdatedAt: '2026-11-26T14:40:00.000Z',
		cadence: null,
		hubId: null,
		hubTitle: null,
		categories: [],
		private: false,
		hasAccount: true,
		followState: null,
		readUpTo,
		lastOpenedAt: LOADED_OPEN,
		unchangedNote: null,
		earlierSummary: null,
		entries,
	};
}

function markerBody(route: Route): MarkerBody {
	const raw: unknown = route.request().postDataJSON();
	const body: MarkerBody = {};
	if (typeof raw !== 'object' || raw === null) return body;
	const record = raw as Record<string, unknown>;
	if (typeof record.openedAt === 'string') body.openedAt = record.openedAt;
	if (typeof record.readUpTo === 'string') body.readUpTo = record.readUpTo;
	return body;
}

async function installStory(page: Page, payload: Record<string, unknown>, puts: MarkerPut[]): Promise<void> {
	await page.route('**/api/me', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ ok: true, user: { id: 'u1', email: 'a@b.c' } }),
		}),
	);
	await page.route('**/api/stories/*/timeline', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(payload),
		}),
	);
	await page.route('**/api/brief/overview', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				ok: true,
				keysOn: true,
				signedIn: true,
				version: 'test',
				refresh: {
					running: false,
					last: {
						ok: true,
						startedAt: '2026-11-26T14:00:00.000Z',
						completedAt: '2026-11-26T14:05:00.000Z',
						error: null,
					},
				},
			}),
		}),
	);
	await page.route('**/api/stories/*/read-marker', async (route) => {
		const body = markerBody(route);
		puts.push({ body, at: Date.now() });
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				ok: true,
				readUpTo: body.readUpTo ?? null,
				lastOpenedAt: RESPONSE_OPEN,
			}),
		});
	});
}

function tallEntries(newest: string): TimelineEntry[] {
	const rows = [
		entry('n1', newest, 'Newer one'),
		entry('n2', '2026-11-26T13:30:00.000Z', 'Newer two'),
		entry('n3', '2026-11-26T13:00:00.000Z', 'Newer three'),
	];
	for (let index = 0; index < 28; index += 1) {
		const at = new Date(Date.parse('2026-11-20T12:00:00.000Z') - index * 3_600_000).toISOString();
		rows.push(entry(`old-${index}`, at, `Older ${index}`, FILLER));
	}
	return rows;
}

async function openedLines(page: Page): Promise<string[]> {
	return page.getByText(/you last opened/).allInnerTexts();
}

test('a tall timeline clears after a wheel passes the oldest new entry', async ({ page }) => {
	const puts: MarkerPut[] = [];
	await installStory(page, timeline(tallEntries(NEWEST), MARK), puts);
	await page.goto('/shell/story/story-1');
	await expect(page.getByRole('heading', { name: 'Iran talks' })).toBeVisible();
	await expect.poll(() => puts.length).toBeGreaterThan(0);
	expect(puts[0]?.body).toEqual({ openedAt: expect.any(String) });
	expect(puts[0]?.body).not.toHaveProperty('readUpTo');
	await page.waitForTimeout(300);
	const factsBefore = await openedLines(page);
	expect(factsBefore.length).toBeGreaterThan(0);
	expect(puts.every((put) => put.body.readUpTo === undefined)).toBe(true);

	const oldest = page.locator('[data-entry-id="n3"]');
	await page.mouse.move(480, 360);
	let bottom = await oldest.evaluate((el) => el.getBoundingClientRect().bottom);
	for (let step = 0; step < 60 && bottom > 0; step += 1) {
		await page.mouse.wheel(0, 800);
		bottom = await oldest.evaluate((el) => el.getBoundingClientRect().bottom);
	}
	expect(bottom).toBeLessThanOrEqual(0);

	await expect
		.poll(() => puts.find((put) => put.body.readUpTo !== undefined)?.body.readUpTo, { timeout: 8_000 })
		.toBe(NEWEST);
	expect(puts.filter((put) => put.body.readUpTo !== undefined).map((put) => put.body)).toEqual([
		{ readUpTo: NEWEST },
	]);
	await expect(
		page.getByText('\u2713 Caught up. The +3 is cleared.'),
	).toBeVisible();
	await expect(page.getByText('NEW', { exact: true })).toHaveCount(3);
	expect(await openedLines(page)).toEqual(factsBefore);
});

test('an entry query does not send readUpTo after the jump or five seconds', async ({ page }) => {
	const puts: MarkerPut[] = [];
	await installStory(page, timeline(tallEntries(NEWEST), MARK), puts);
	await page.goto('/shell/story/story-1?entry=old-24');
	const target = page.locator('[data-entry-id="old-24"]');
	await expect(target).toHaveAttribute('data-highlight', 'true');
	await expect.poll(async () => target.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
	const oldestNewBottom = await page
		.locator('[data-entry-id="n3"]')
		.evaluate((el) => el.getBoundingClientRect().bottom);
	expect(oldestNewBottom).toBeLessThanOrEqual(0);
	await expect.poll(() => puts.some((put) => put.body.openedAt !== undefined)).toBe(true);
	await page.waitForTimeout(6_000);
	expect(puts.filter((put) => put.body.readUpTo !== undefined)).toEqual([]);
	expect(puts.filter((put) => put.body.openedAt !== undefined && put.body.readUpTo === undefined)).toHaveLength(1);
});

async function wheelUntil(page: Page, id: string, deltaY: number, seen: (top: number, bottom: number, height: number) => boolean): Promise<void> {
	const target = page.locator(`[data-entry-id="${id}"]`);
	await page.mouse.move(480, 360);
	for (let step = 0; step < 80; step += 1) {
		const box = await target.evaluate((el) => {
			const rect = el.getBoundingClientRect();
			return { top: rect.top, bottom: rect.bottom, height: document.documentElement.clientHeight };
		});
		if (seen(box.top, box.bottom, box.height)) return;
		await page.mouse.wheel(0, deltaY);
		await page.waitForTimeout(30);
	}
	throw new Error(`never reached ${id}`);
}

const fullyIn = (top: number, bottom: number, height: number) => top >= 0 && bottom <= height;

test('NEWS-300: a long page opened below the new block clears after scrolling up over it', async ({ page }) => {
	const puts: MarkerPut[] = [];
	await installStory(page, timeline(tallEntries(NEWEST), MARK), puts);
	await page.goto('/shell/story/story-1?entry=old-24');
	await expect(page.locator('[data-entry-id="old-24"]')).toHaveAttribute('data-highlight', 'true');
	await expect.poll(() => puts.some((put) => put.body.openedAt !== undefined)).toBe(true);
	await page.waitForTimeout(400);
	expect(puts.some((put) => put.body.readUpTo !== undefined)).toBe(false);
	// Up past the oldest new entry, then on to the newest.
	await wheelUntil(page, 'n1', -500, fullyIn);
	await expect
		.poll(() => puts.find((put) => put.body.readUpTo !== undefined)?.body.readUpTo, { timeout: 4_000 })
		.toBe(NEWEST);
	await expect(page.getByText('\u2713 Caught up. The +3 is cleared.')).toBeVisible();
});

test('NEWS-300: a first visit opened at an entry clears once both ends were on screen after a scroll', async ({ page }) => {
	const puts: MarkerPut[] = [];
	const entries = tallEntries(NEWEST);
	await installStory(page, timeline(entries, null), puts);
	await page.goto('/shell/story/story-1?entry=old-12');
	await expect(page.locator('[data-entry-id="old-12"]')).toHaveAttribute('data-highlight', 'true');
	await expect(page.getByText('NEW', { exact: true })).toHaveCount(entries.length);
	await wheelUntil(page, 'old-27', 700, (top, bottom, height) => bottom > 0 && top < height);
	await page.waitForTimeout(400);
	expect(puts.some((put) => put.body.readUpTo !== undefined)).toBe(false);
	await wheelUntil(page, 'n1', -700, (top, bottom, height) => bottom > 0 && top < height);
	await expect
		.poll(() => puts.find((put) => put.body.readUpTo !== undefined)?.body.readUpTo, { timeout: 4_000 })
		.toBe(NEWEST);
	await expect(page.getByText(`\u2713 Caught up. The +${entries.length} is cleared.`)).toBeVisible();
});

test('NEWS-300: the jump alone never clears, even with the whole new block on screen', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	const puts: MarkerPut[] = [];
	await installStory(page, timeline(tallEntries(NEWEST), MARK), puts);
	await page.goto('/shell/story/story-1?entry=n2');
	await expect(page.locator('[data-entry-id="n2"]')).toHaveAttribute('data-highlight', 'true');
	const both = await page.evaluate(() =>
		['n1', 'n3'].every((id) => {
			const rect = document.querySelector(`[data-entry-id="${id}"]`)!.getBoundingClientRect();
			return rect.bottom > 0 && rect.top < document.documentElement.clientHeight;
		}),
	);
	expect(both).toBe(true);
	await page.waitForTimeout(6_000);
	expect(puts.some((put) => put.body.readUpTo !== undefined)).toBe(false);
	await page.mouse.move(480, 360);
	await page.mouse.wheel(0, 120);
	await expect
		.poll(() => puts.find((put) => put.body.readUpTo !== undefined)?.body.readUpTo, { timeout: 4_000 })
		.toBe(NEWEST);
});

test('a short timeline under a taller rail still clears after about five seconds', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
	const puts: MarkerPut[] = [];
	await installStory(
		page,
		timeline([entry('only', NEWEST, 'Only row', 'One short paragraph.')], MARK),
		puts,
	);
	const related = Array.from({ length: 14 }, (_, index) => ({
		id: `rel-${index}`,
		title: `Related story ${index}`,
		note: 'A note long enough that the rail hangs below the one timeline row.',
	}));
	await page.route('**/api/stories/*/rail', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				ok: true,
				seats: [],
				dates: [],
				sources: { groups: [], note: null },
				related,
			}),
		}),
	);
	await page.goto('/shell/story/story-1?entry=only');
	await openCards(page);
	await expect(page.getByRole('heading', { name: 'RELATED', exact: true })).toBeVisible();
	const span = await page.evaluate(() => {
		const root = document.scrollingElement ?? document.documentElement;
		return root.scrollHeight - root.clientHeight;
	});
	expect(span).toBeGreaterThan(1);
	await page.waitForTimeout(3_500);
	expect(puts.some((put) => put.body.readUpTo !== undefined)).toBe(false);
	await expect
		.poll(() => puts.find((put) => put.body.readUpTo !== undefined)?.body.readUpTo, { timeout: 4_000 })
		.toBe(NEWEST);
});

test('a short timeline with no entry query clears after about five seconds', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 1400 });
	const puts: MarkerPut[] = [];
	await installStory(
		page,
		timeline([entry('only', NEWEST, 'Only row', 'One short paragraph.')], MARK),
		puts,
	);
	await page.goto('/shell/story/story-1');
	await expect(page.getByRole('heading', { name: 'Iran talks' })).toBeVisible();
	const fit = await page.evaluate(() => {
		const el = document.querySelector('[data-entry-id="only"]');
		const root = document.scrollingElement ?? document.documentElement;
		const bottom = el instanceof HTMLElement ? el.getBoundingClientRect().bottom : -1;
		return { bottom, scrollRoom: root.scrollHeight - root.clientHeight - root.scrollTop };
	});
	expect(fit.bottom).toBeGreaterThan(0);
	expect(fit.scrollRoom).toBeLessThan(fit.bottom);
	const scrollBefore = await page.evaluate(() => window.scrollY);
	await page.waitForTimeout(3_500);
	expect(puts.some((put) => put.body.readUpTo !== undefined)).toBe(false);
	await expect
		.poll(() => puts.find((put) => put.body.readUpTo !== undefined)?.body.readUpTo, { timeout: 4_000 })
		.toBe(NEWEST);
	const opened = puts.find((put) => put.body.openedAt !== undefined);
	const cleared = puts.find((put) => put.body.readUpTo !== undefined);
	expect(opened).toBeTruthy();
	expect(cleared).toBeTruthy();
	const gap = (cleared?.at ?? 0) - (opened?.at ?? 0);
	expect(gap).toBeGreaterThanOrEqual(4_500);
	expect(gap).toBeLessThan(8_000);
	expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
	await expect(
		page.getByText('\u2713 Caught up. The +1 is cleared.'),
	).toBeVisible();
});

for (const [name, query, readUpTo, newCount] of [
	['no read place', '', null, 2],
	['no read place and an entry query', '?entry=second', null, 2],
	['a stored read place and an entry query', '?entry=second', MARK, 2],
] as const) {
	test(`a short timeline with ${name} marks new entries and clears after about five seconds`, async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 1400 });
		const puts: MarkerPut[] = [];
		await installStory(
			page,
			timeline(
				[
					entry('first', NEWEST, 'First row', 'One short paragraph.'),
					entry('second', '2026-11-26T13:00:00.000Z', 'Second row', 'Another short paragraph.'),
				],
				readUpTo,
			),
			puts,
		);
		await page.goto(`/shell/story/story-1${query}`);
		await expect(page.getByRole('heading', { name: 'Iran talks' })).toBeVisible();
		await expect(page.getByText('NEW', { exact: true })).toHaveCount(newCount);
		if (readUpTo === null) await expect(page.getByText(/you last opened this story/)).toHaveCount(0);
		await page.waitForTimeout(3_500);
		expect(puts.some((put) => put.body.readUpTo !== undefined)).toBe(false);
		await expect
			.poll(() => puts.find((put) => put.body.readUpTo !== undefined)?.body.readUpTo, { timeout: 4_000 })
			.toBe(NEWEST);
		await expect(
			page.getByText('✓ Caught up. The +2 is cleared.'),
		).toBeVisible();
	});
}

const SHORT_ROWS = (): TimelineEntry[] => [
	entry('first', NEWEST, 'First row', 'One short paragraph.'),
	entry('second', '2026-11-26T13:00:00.000Z', 'Second row', 'Another short paragraph.'),
];

test('a mouse drag on a short timeline does not clear early', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 1400 });
	const puts: MarkerPut[] = [];
	await installStory(page, timeline(SHORT_ROWS(), null), puts);
	await page.goto('/shell/story/story-1');
	await expect(page.getByRole('heading', { name: 'Iran talks' })).toBeVisible();
	await expect.poll(() => puts.some((put) => put.body.openedAt !== undefined)).toBe(true);
	await page.mouse.move(100, 300);
	await page.mouse.down();
	await page.mouse.move(600, 320, { steps: 10 });
	await page.mouse.up();
	await page.waitForTimeout(1_500);
	expect(puts.some((put) => put.body.readUpTo !== undefined)).toBe(false);
});

test.describe('touch swipe', () => {
	test.use({ hasTouch: true, viewport: { width: 1280, height: 1400 } });

	test('a tap that moves 8px on a short timeline does not clear early', async ({ page }) => {
		const puts: MarkerPut[] = [];
		await installStory(page, timeline(SHORT_ROWS(), null), puts);
		await page.goto('/shell/story/story-1');
		await expect(page.getByRole('heading', { name: 'Iran talks' })).toBeVisible();
		await expect.poll(() => puts.some((put) => put.body.openedAt !== undefined)).toBe(true);
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 400, y: 600 }] });
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 400, y: 608 }] });
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await page.waitForTimeout(1_800);
		expect(puts.some((put) => put.body.readUpTo !== undefined)).toBe(false);
	});

	test('a touch swipe on a short timeline clears at once', async ({ page }) => {
		const puts: MarkerPut[] = [];
		await installStory(page, timeline(SHORT_ROWS(), null), puts);
		await page.goto('/shell/story/story-1');
		await expect(page.getByRole('heading', { name: 'Iran talks' })).toBeVisible();
		await expect.poll(() => puts.some((put) => put.body.openedAt !== undefined)).toBe(true);
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Input.synthesizeScrollGesture', {
			x: 400,
			y: 600,
			yDistance: -300,
			gestureSourceType: 'touch',
		});
		await expect
			.poll(() => puts.find((put) => put.body.readUpTo !== undefined)?.body.readUpTo, { timeout: 3_000 })
			.toBe(NEWEST);
	});
});
