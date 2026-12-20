import { expect, test, type Page } from '@playwright/test';

/**
 * Topics and Filtered out in the shell (NEWS-311). The routes are mocked, as in
 * story-timeline-wrap.spec.ts. jsdom has no layout, hence Playwright for the
 * phone widths: long text must wrap, so the page never scrolls sideways.
 */

const LONG = 'https://example.com/' + 'a'.repeat(180);

type Topic = Record<string, unknown>;

function topic(id: string, name: string, over: Record<string, unknown> = {}): Topic {
	return {
		id,
		name,
		kind: 'desired',
		level: 'core',
		description: '',
		keywords: [],
		searchQuery: '',
		sections: [],
		notes: '',
		createdAt: '2026-12-01T00:00:00.000Z',
		updatedAt: '2026-12-01T00:00:00.000Z',
		...over,
	};
}

const json = (body: unknown, status = 200) => ({
	status,
	contentType: 'application/json',
	body: JSON.stringify(body),
});

async function installApi(page: Page, topics: Topic[]): Promise<{ topics: Topic[] }> {
	const state = { topics };
	// NEWS-445: topic and mute forms are the admin's.
	await page.route('**/api/me', (route) => route.fulfill(json({ ok: true, user: null, admin: true })));
	// NEWS-465: Edit topics lives in the admin Categories & topics tab, which also lists the categories.
	await page.route('**/api/admin/categories', (route) =>
		route.fulfill(json({ ok: true, categories: [{ id: 'world', name: 'World', sort: 0 }] })),
	);
	await page.route('**/api/topics', async (route) => {
		if (route.request().method() === 'POST') {
			const body = route.request().postDataJSON() as Record<string, unknown>;
			state.topics = [...state.topics, topic(`t${state.topics.length + 1}`, String(body.name), body)];
		}
		await route.fulfill(json({ ok: true, topics: state.topics }));
	});
	await page.route('**/api/topics/*', async (route) => {
		const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop()!);
		if (route.request().method() === 'DELETE') state.topics = state.topics.filter((t) => t.id !== id);
		await route.fulfill(json({ ok: true, topics: state.topics }));
	});
	await page.route('**/api/brief/mutes', (route) =>
		route.fulfill(
			json({
				ok: true,
				rules: [{ id: 'm1', keyword: LONG, source: LONG, createdAt: '2026-12-01T00:00:00.000Z' }],
			}),
		),
	);
	await page.route('**/api/triage/filtered**', (route) =>
		route.fulfill(
			json({
				ok: true,
				scope: 'last',
				run: null,
				counts: { clickbait: 1 },
				items: [
					{
						articleId: 'a1',
						title: LONG,
						url: LONG,
						publisherDomain: LONG,
						publishedAt: null,
						sourceKind: 'search',
						reason: 'clickbait',
						group: 'clickbait',
						final: true,
						stage: 'headline',
						mutedBy: null,
						topics: [{ id: 't1', name: LONG }],
						duplicateOf: null,
						triagedAt: '2026-12-01T12:05:00.000Z',
					},
				],
			}),
		),
	);
	return state;
}

test('add a topic, then remove it', async ({ page }) => {
	await installApi(page, [topic('t1', 'Iran')]);
	await page.goto('/shell/admin/categories');
	await expect(page.getByRole('article', { name: 'Iran' })).toBeVisible();

	const add = page.getByRole('region', { name: 'Add topic' });
	await add.getByLabel('Name').fill('Semiconductors');
	await add.getByRole('button', { name: 'Add topic' }).click();
	await expect(page.getByRole('article', { name: 'Semiconductors' })).toBeVisible();

	page.once('dialog', (dialog) => void dialog.accept());
	await page.getByRole('article', { name: 'Semiconductors' }).getByRole('button', { name: 'Remove' }).click();
	await expect(page.getByRole('article', { name: 'Semiconductors' })).toHaveCount(0);
});

for (const width of [375, 390]) {
	for (const path of ['/shell/admin/categories', '/shell/filtered']) {
		test(`${path} does not scroll sideways at ${width}px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 800 });
			await installApi(page, [
				topic('t1', LONG, { description: LONG, keywords: [LONG], searchQuery: LONG, notes: LONG }),
			]);
			await page.goto(path);
			await expect(page.getByRole('heading', { level: 1, name: path === '/shell/admin/categories' ? 'Categories & topics' : 'Filtered out' })).toBeVisible();
			if (path === '/shell/admin/categories') await expect(page.getByRole('article', { name: LONG })).toBeVisible();
			else await expect(page.getByTestId('filtered-item')).toBeVisible();

			const overflow = await page.evaluate(() => ({
				scrollWidth: document.documentElement.scrollWidth,
				clientWidth: document.documentElement.clientWidth,
			}));
			expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
		});
	}
}
