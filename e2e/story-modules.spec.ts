import { expect, test, type Page } from '@playwright/test';

/**
 * Story page modules (NEWS-456): the lead module above the timeline, the rest in the
 * rail, Breaking and Also in. Layout that jsdom cannot measure. Routes are mocked.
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
			title: '26th Knesset',
			segments: [
				{ name: 'Coalition', value: 58 },
				{ name: 'Opposition', value: 52 },
			],
			threshold: 61,
			total: 120,
			note: null,
		},
	],
	dates: [],
	sources: { groups: [], note: null },
	related: [],
	modules: [
		{
			id: 'm-fronts',
			kind: 'fronts',
			title: 'Where things stand',
			lead: true,
			payload: {
				rows: [
					{ front: 'US posture', summary: LONG, branchId: 'branch-us' },
					{ front: 'Hormuz', summary: 'ADNOC ship hit; mine claims unconfirmed' },
					{ front: LONG, summary: LONG },
					{ front: 'Israel', summary: 'Mossad chief in Washington' },
					{ front: 'Nuclear', summary: 'No IAEA access' },
					{ front: 'Houthis', summary: 'Missile damages a Riyadh tower' },
				],
			},
		},
		{ id: 'm-watch', kind: 'watch', title: 'What to watch', payload: { items: [LONG, 'Two', 'Three'] } },
		{
			id: 'm-claims',
			kind: 'claims',
			title: 'Claims to watch',
			payload: { rows: [{ claim: LONG, who: 'IRGC', date: '2026-11-19', label: 'claim_no_evidence_shown', entryId: 'a' }] },
		},
		{
			id: 'm-figures',
			kind: 'figures',
			title: 'Casualties and costs',
			payload: {
				rows: [
					{ row: LONG, value: '3,468+', source: LONG, asOf: '2026-05-01' },
					{ row: 'Crude oil stocks', value: '423.3M barrels', source: 'EIA', asOf: '2026-05-01', url: 'https://www.example.gov/report', staleAfterDays: 14, note: LONG },
				],
			},
		},
		{ id: 'm-actors', kind: 'actors', title: 'Key actors', payload: { rows: [{ group: 'Iran', names: [LONG] }] } },
	],
	branches: [{ id: 'branch-us', title: 'US strike decision', status: 'active', nowSummary: LONG, nowUpdatedAt: null }],
	breaking: [
		{ id: 'b1', occurredAt: '2026-11-18T10:00:00.000Z', headline: LONG, label: 'on_record', sourceName: null, via: null, url: null, storyId: 'story-1', entryId: 'a', private: false },
	],
	alsoIn: [{ tag: { slug: 'israel', name: 'Israel' }, stories: [{ id: 'story-2', title: LONG }] }],
};

const entries = [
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
		tags: [{ slug: 'hormuz', name: 'Hormuz' }],
	},
	{
		id: 'b',
		occurredAt: '2026-11-11',
		occurredUntil: null,
		precision: 'day',
		label: 'reported',
		headline: 'Talks entry',
		body: null,
		changes: [],
		citations: [],
		tags: [{ slug: 'talks', name: 'Talks' }],
	},
];

for (const width of [1280, 390, 375, 320]) {
	test(`at ${width}px the lead module sits above the timeline, with no sideways scroll`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await install(page, rail, entries);
		await page.goto('/shell/story/story-1');
		const lead = page.locator('[data-lead="fronts"]');
		await expect(lead).toBeVisible();
		const leadBox = await lead.boundingBox();
		const timelineBox = await page.locator('section.timeline').boundingBox();
		if (!leadBox || !timelineBox) throw new Error('missing lead or timeline');
		expect(leadBox.y + leadBox.height).toBeLessThanOrEqual(timelineBox.y + 1);
		await expect(lead.getByRole('button', { name: 'All 6 ›' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'What to watch' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'BREAKING ABOUT THIS STORY' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'ALSO IN' })).toBeVisible();
		// Open every folded rail card on a phone, then measure.
		if (width < 640) {
			const closed = page.locator('.story-rail details:not([open]) > summary');
			while ((await closed.count()) > 0) await closed.first().click();
		}
		await lead.getByRole('button', { name: 'All 6 ›' }).click();
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(1);
	});
}

test('a tap on a front filters the timeline to its tag', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await install(page, rail, entries);
	await page.goto('/shell/story/story-1');
	await page.getByRole('button', { name: /^Hormuz: ADNOC/ }).click();
	await expect(page.getByRole('button', { name: /^Hormuz/, pressed: true })).toBeVisible();
	const timeline = page.locator('section.timeline');
	await expect(timeline.getByText('Talks entry')).toHaveCount(0);
	await expect(timeline.getByText('Hormuz entry')).toBeVisible();
});
