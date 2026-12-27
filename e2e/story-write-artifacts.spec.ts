import { expect, test, type Page } from '@playwright/test';

/**
 * Correct on the writing screen keeps an entry's artifacts (NEWS-517): the list's
 * layout and target size, which jsdom cannot measure, and the post it sends.
 * Routes are mocked.
 */

const LONG = `Reimposing certain sanctions with respect to a very long title ${'word '.repeat(20)}${'x'.repeat(90)}`;

const artifacts = [
	{ id: 'a1', type: 'filing', title: LONG, issuer: 'District Court', url: 'https://court.example/1', date: null, reference: null },
	{ id: 'a2', type: 'report', title: 'Report', issuer: 'IAEA', url: 'https://iaea.example/2', date: null, reference: null },
];

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function install(page: Page, posted: unknown[]): Promise<void> {
	const timeline = {
		ok: true,
		id: 'story-1',
		role: 'hub',
		status: 'developing',
		title: 'My watch',
		nowSummary: null,
		nowUpdatedAt: null,
		cadence: null,
		hubId: null,
		hubTitle: null,
		categories: [],
		private: true,
		hasAccount: true,
		followState: null,
		readUpTo: null,
		lastOpenedAt: null,
		unchangedNote: null,
		earlierSummary: null,
		writable: true,
		entries: [
			{
				id: 'e1',
				occurredAt: '2026-11-12',
				occurredUntil: null,
				precision: 'day',
				label: 'reported',
				headline: 'Old headline',
				body: null,
				changes: [],
				citations: [{ outlet: 'Reuters', url: 'https://example.com/r' }],
				artifacts,
				tags: [],
				corrects: null,
				correctedBy: null,
			},
		],
	};
	const details = { id: 'story-1', title: 'My watch', status: 'developing', nowSummary: null, nowUpdatedAt: null, categoryIds: [] };
	await page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: { id: 'u1', email: 'a@b.c' } })));
	await page.route('**/api/stories', (route) => route.fulfill(json({ ok: true, stories: [], hidden: [], categories: [] })));
	await page.route('**/api/my-stories/story-1', (route) => route.fulfill(json({ ok: true, story: details })));
	await page.route('**/api/stories/*/timeline*', (route) => route.fulfill(json(timeline)));
	await page.route('**/api/brief/overview', (route) => route.fulfill(json({ ok: false })));
	await page.route('**/api/my-stories/story-1/entries', (route) => {
		posted.push(route.request().postDataJSON());
		return route.fulfill(json({ ok: true, id: 'e2' }, 201));
	});
}

for (const width of [1280, 390, 320]) {
	test(`at ${width}px Correct lists the artifacts, with no sideways scroll, and posts the ones kept`, async ({ page }) => {
		const posted: unknown[] = [];
		await page.setViewportSize({ width, height: 900 });
		await install(page, posted);
		await page.goto('/shell/story/story-1/write');
		await page.getByRole('button', { name: 'Correct' }).click();
		const form = page.locator('[data-entry-form]');
		await expect(form.getByText('ARTIFACTS', { exact: true })).toBeVisible();
		await expect(form.getByRole('listitem')).toHaveCount(2);
		for (const name of [`Remove ${LONG.trim()}`, 'Remove Report']) {
			const button = form.getByRole('button', { name, exact: true });
			await expect(button).toBeVisible();
			expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		}
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(1);
		const spill = await form.evaluate((node) => node.scrollWidth - node.clientWidth);
		expect(spill).toBeLessThanOrEqual(1);
		await form.getByRole('button', { name: 'Remove Report' }).click();
		await form.getByRole('button', { name: 'Add correction' }).click();
		await expect.poll(() => posted.length).toBe(1);
		expect(posted[0]).toMatchObject({ corrects: 'e1', artifactIds: ['a1'], sources: [{ url: 'https://example.com/r', label: 'Reuters' }] });
	});
}
