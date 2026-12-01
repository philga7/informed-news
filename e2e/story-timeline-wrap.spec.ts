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
		readUpTo: '2026-11-26T09:00:00.000Z',
		lastOpenedAt: '2026-11-26T09:30:00.000Z',
		unchangedNote: null,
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
		await page.goto('/shell/story/story-1');
		await expect(page.locator('[data-entry-id="label"]')).toBeVisible();
		await expect(page.locator('.now')).toBeVisible();

		const overflow = await page.evaluate(() => ({
			scrollWidth: document.documentElement.scrollWidth,
			clientWidth: document.documentElement.clientWidth,
		}));
		expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

		const rights = await page.evaluate(() => {
			const cardRight = document.querySelector('.timeline')!.getBoundingClientRect().right;
			const viewRight = document.documentElement.clientWidth;
			const right = (el: Element) => el.getBoundingClientRect().right;
			const row = (id: string) => document.querySelector(`[data-entry-id="${id}"]`)!;
			return [
				{ name: '.now', right: right(document.querySelector('.now')!), limit: viewRight },
				{ name: 'body', right: right(row('body').querySelector('.body')!), limit: cardRight },
				{ name: 'headline', right: right(row('headline').querySelector('.headline')!), limit: cardRight },
				{ name: 'change bullet', right: right(row('changes').querySelector('li')!), limit: cardRight },
				{ name: 'tag', right: right(row('tag').querySelector('.tag')!), limit: cardRight },
				{ name: 'cite', right: right(row('cite').querySelector('.cite')!), limit: cardRight },
				{ name: 'label chip', right: right(row('label').querySelector('.chip')!), limit: cardRight },
			];
		});
		for (const r of rights) {
			expect(r.right, `${r.name} stays inside its box`).toBeLessThanOrEqual(r.limit + 0.5);
		}
	});
}
