import { expect, test, type Page } from '@playwright/test';

/**
 * Story timeline wrapping (NEWS-306). A long unbroken string must wrap inside the
 * card, so a phone never scrolls sideways. jsdom has no layout, hence Playwright.
 * The routes are mocked, as in story-timeline-layout.spec.ts.
 */

const LONG = 'https://example.com/' + 'a'.repeat(180);

function entry(id: string, occurredAt: string, over: Record<string, unknown> = {}): Record<string, unknown> {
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
		...over,
	};
}

async function installStory(page: Page): Promise<void> {
	const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
	const payload = {
		ok: true,
		id: 'story-1',
		status: 'developing',
		title: `Iran talks ${LONG}`,
		nowSummary: LONG,
		nowUpdatedAt: null,
		cadence: LONG,
		role: 'branch',
		hubId: 'hub-1',
		hubTitle: LONG,
		categories: [{ id: 'long', name: LONG }],
		private: false,
		hasAccount: true,
		followState: null,
		readUpTo: '2026-11-26T09:00:00.000Z',
		lastOpenedAt: '2026-11-26T09:30:00.000Z',
		unchangedNote: null,
		earlierSummary: null,
		entries: [
			entry('body', '2026-11-26T14:00:00.000Z', { body: LONG }),
			entry('headline', '2026-11-26T13:00:00.000Z', { headline: LONG }),
			entry('changes', '2026-11-26T12:00:00.000Z', { changes: [LONG] }),
			entry('tag', '2026-11-26T11:00:00.000Z', { tags: [{ slug: 'a'.repeat(200), name: 'Long tag' }] }),
			entry('cite', '2026-11-26T10:00:00.000Z', {
				citations: [{ outlet: 'o'.repeat(200), url: 'https://example.com/source' }],
			}),
			entry('label', '2026-11-26T09:45:00.000Z', { label: 'claim_no_evidence_shown' }),
		],
	};
	await page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: null })));
	await page.route('**/api/stories/*/timeline', (route) => route.fulfill(json(payload)));
	await page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false })));
	await page.route('**/api/stories/*/read-marker', (route) => route.fulfill(json({ ok: true })));
}

for (const width of [375, 390]) {
	test(`long unbroken text wraps inside the card at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 800 });
		await installStory(page);
		await page.goto('/shell/story/story-1?entry=body&from=telegram');
		await expect(page.locator('[data-entry-id="label"]')).toBeVisible();
		await expect(page.locator('[data-telegram-banner]')).toBeVisible();
		await expect(page.locator('.now')).toBeVisible();

		const overflow = await page.evaluate(() => ({
			scrollWidth: document.documentElement.scrollWidth,
			clientWidth: document.documentElement.clientWidth,
		}));
		expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

		await expect(page.getByRole('heading', { name: /What changed/i })).toBeVisible();

		const rights = await page.evaluate(() => {
			const cardRight = document.querySelector('.timeline')!.getBoundingClientRect().right;
			const viewRight = document.documentElement.clientWidth;
			const measure = (name: string, el: Element, limit: number) => ({
				name,
				right: el.getBoundingClientRect().right,
				spill: el.scrollWidth - el.clientWidth,
				limit,
			});
			const row = (id: string) => document.querySelector(`[data-entry-id="${id}"]`)!;
			const digestTexts = Array.from(document.querySelectorAll('.digest .text')).map((el, i) =>
				measure(`digest text ${i + 1}`, el, cardRight),
			);
			const one = (selector: string) => document.querySelector(selector)!;
			return [
				// Header parts NEWS-306 left alone, and the NEWS-301 additions.
				measure('title', one('h2'), viewRight),
				measure('hub line', one('.part'), viewRight),
				measure('facts', one('.facts'), viewRight),
				measure('header line', one('.header-line'), viewRight),
				measure('breadcrumb', one('.crumbs'), viewRight),
				measure('breadcrumb trail', one('.trail'), viewRight),
				measure('telegram banner', one('[data-telegram-banner]'), viewRight),
				measure('telegram banner text', one('[data-telegram-banner] p'), viewRight),
				measure('NOW box', one('.now-box'), viewRight),
				measure('.now', document.querySelector('.now')!, viewRight),
				measure('body', row('body').querySelector('.body')!, cardRight),
				measure('headline', row('headline').querySelector('.headline')!, cardRight),
				measure('change bullet', row('changes').querySelector('li')!, cardRight),
				measure('tag', row('tag').querySelector('.tag')!, cardRight),
				measure('cite', row('cite').querySelector('.cite')!, cardRight),
				measure('label chip', row('label').querySelector('.chip:not(.new)')!, cardRight),
				measure('.digest', document.querySelector('.digest')!, viewRight),
				...digestTexts,
			];
		});
		expect(rights.some((r) => r.name.startsWith('digest text'))).toBe(true);
		for (const r of rights) {
			expect(r.right, `${r.name} stays inside its box`).toBeLessThanOrEqual(r.limit + 0.5);
			expect(r.spill, `${r.name} text stays inside its box`).toBeLessThanOrEqual(1);
		}
	});
}
