import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-464 and NEWS-488: the admin Stories page (the AdminStories and PhoneAdmin drawings) with the
 * Feature on landing row action, at 1280, 390, 375 and 320, and NEWS-522's New story and Edit pages.
 * The API is routed.
 */

const WIDTHS = [1280, 390, 375, 320] as const;
const STATUS = {
	ok: true,
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, nextAt: null, last: { ok: true, completedAt: new Date().toISOString() } },
};
const LONG = 'A very long story title that keeps going ' + 'and going '.repeat(8);
const wire = (over: Record<string, unknown>) => ({
	id: 's',
	title: 'x',
	role: 'hub',
	hubId: null,
	status: 'developing',
	visibility: 'shared',
	draft: false,
	owner: null,
	visibilitySetAt: null,
	featured: false,
	agent: { id: 'a1', name: 'story-desk' },
	readerWritten: false,
	branches: 0,
	entries: 3,
	followers: 2,
	lastCheckedAt: null,
	nextCheckAt: new Date(Date.now() + 3_600_000).toISOString(),
	removed: null,
	...over,
});
const STORIES = [
	wire({ id: 'iran', title: 'Iran talks', featured: true, followers: 7, branches: 2 }),
	wire({ id: 'spacex', title: "SpaceX's cell network", agent: { id: 'a2', name: 'claude-runner' } }),
	wire({ id: 'long-one', title: LONG }),
	wire({ id: 'old', title: 'An old story', status: 'closed', nextCheckAt: null }),
	wire({ id: 'riley-own', title: "Riley's notes", visibility: 'private', owner: { id: 'u2', displayName: 'Riley' }, readerWritten: true, agent: null }),
	wire({ id: 'gone', title: 'A duplicate', removed: { at: '2026-12-19T12:00:00.000Z', reason: 'a duplicate of iran', by: null } }),
];

function countsOf(stories: Record<string, unknown>[]) {
	const counts = { public: 0, draft: 0, private: 0, closed: 0, removed: 0 };
	for (const story of stories) {
		if (story.removed !== null) counts.removed += 1;
		else {
			if (story.visibility === 'shared') counts.public += 1;
			else counts.private += 1;
			if (story.status === 'closed') counts.closed += 1;
		}
	}
	return counts;
}

async function install(page: Page, options: { admin: boolean; forbidChanges?: boolean }) {
	const posts: { url: string; body: unknown }[] = [];
	let stories: Record<string, unknown>[] = STORIES.map((story) => ({ ...story }));
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'u1', email: 'phil@example.com' }, admin: options.admin } }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: STATUS }));
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: null } }));
	await page.route('**/api/admin/stories**', async (route) => {
		const request = route.request();
		if (request.method() === 'GET') return route.fulfill({ json: { ok: true, counts: countsOf(stories), stories } });
		const path = new URL(request.url()).pathname;
		posts.push({ url: path, body: request.postDataJSON() });
		if (options.forbidChanges) return route.fulfill({ status: 403, json: { ok: false, error: 'sign in with your email to change stories' } });
		const [, , , , rawId, action] = path.split('/');
		const id = decodeURIComponent(rawId);
		if (action === 'feature') stories = stories.map((story) => ({ ...story, featured: story.id === id }));
		if (action === 'unfeature') stories = stories.map((story) => (story.id === id ? { ...story, featured: false } : story));
		return route.fulfill({ json: { ok: true, story: stories.find((story) => story.id === id) } });
	});
	return { posts };
}

async function noSideScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

const row = (page: Page, id: string) => page.locator(`[data-story="${id}"]`);

/** NEWS-522: Feature on landing sits in the row's More list. */
async function openMore(page: Page, id: string) {
	await row(page, id).getByRole('button', { name: /^More/ }).click();
}

for (const width of WIDTHS) {
	test.describe(`Admin stories at ${width}`, () => {
		test.beforeEach(async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
		});

		test('the filters, the table and the Feature on landing toggle, with no sideways scroll', async ({ page }) => {
			const { posts } = await install(page, { admin: true });
			await page.goto('/shell/admin/stories');
			await expect(page.getByRole('heading', { level: 1, name: 'Stories' })).toBeVisible();
			const tabs = page.getByRole('navigation', { name: 'Admin' });
			await expect(tabs.getByRole('link', { name: 'Stories' })).toHaveAttribute('aria-current', 'page');
			await expect(page.getByRole('button', { name: 'Public 4' })).toHaveAttribute('aria-pressed', 'true');
			await expect(page.locator('[data-story]')).toHaveCount(4);
			if (width < 640) {
				await expect(page.getByRole('columnheader', { name: 'Who sees it' })).toBeHidden();
				for (const button of await page.locator('[data-story] button').all()) {
					expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
				}
			} else {
				await expect(page.getByRole('columnheader', { name: 'Next check' })).toBeVisible();
			}
			await noSideScroll(page);

			await openMore(page, 'spacex');
			await row(page, 'spacex').getByRole('button', { name: /^Feature on landing/ }).click();
			await expect(row(page, 'spacex')).toContainText('FEATURED');
			await expect(row(page, 'iran')).not.toContainText('FEATURED');
			await openMore(page, 'spacex');
			await row(page, 'spacex').getByRole('button', { name: /^Featured · Unfeature/ }).click();
			await expect(row(page, 'spacex')).not.toContainText('FEATURED');
			expect(posts.map((post) => post.url)).toEqual(['/api/admin/stories/spacex/feature', '/api/admin/stories/spacex/unfeature']);

			await row(page, 'iran').getByRole('button', { name: /^More/ }).click();
			await expect(row(page, 'iran').getByRole('button', { name: 'Remove…' })).toBeVisible();
			await noSideScroll(page);
			await row(page, 'iran').getByRole('button', { name: 'Remove…' }).click();
			await expect(page.getByRole('region', { name: /^Remove Iran talks/ })).toBeVisible();
			await noSideScroll(page);

			await page.getByRole('button', { name: 'Private 1' }).click();
			await expect(row(page, 'riley-own')).toContainText('view only');
			await expect(row(page, 'riley-own').getByRole('button')).toHaveCount(0);
			await page.getByRole('button', { name: 'Removed 1' }).click();
			await expect(row(page, 'gone')).toContainText('a duplicate of iran');
			await noSideScroll(page);
		});

		test('a refused feature shows the API words and changes nothing', async ({ page }) => {
			await install(page, { admin: true, forbidChanges: true });
			await page.goto('/shell/admin/stories');
			await openMore(page, 'spacex');
			await row(page, 'spacex').getByRole('button', { name: /^Feature on landing/ }).click();
			await expect(page.getByRole('alert').filter({ hasText: 'sign in with your email to change stories' })).toBeVisible();
			await expect(row(page, 'iran')).toContainText('FEATURED');
		});

		test('a reader gets not found', async ({ page }) => {
			await install(page, { admin: false });
			await page.goto('/shell/admin/stories');
			await expect(page.getByRole('heading', { level: 1, name: '404' })).toBeVisible();
			await expect(page.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
			await noSideScroll(page);
		});
	});
}

/** NEWS-522: New story, the Edit page and the draft bar, on a laptop and on the narrowest phone. */
const EDITABLE = {
	id: 's1',
	title: LONG,
	status: 'active',
	nowSummary: 'The states met. The bill goes to committee next week.',
	categoryIds: ['law', 'state'],
	cadence: 'Weekly, Mondays 9 AM',
	watchInstructions: 'Bill numbers and committee votes only.',
	kept: ['title'],
	draft: true,
	hub: null,
	agentName: 'Claude runner',
	nextCheckAt: null,
	writers: { e1: 'Phil' },
};
const CATEGORIES = ['law', 'state', 'gas', 'metro', 'courts', 'budget', 'schools', 'water'].map((id) => ({ id, name: `${id} news`, count: 0 }));
const ENTRY = {
	id: 'e1', occurredAt: '2026-12-07T14:00:00.000Z', occurredUntil: null, precision: 'time', label: 'official',
	headline: 'The commission met', body: null, changes: [], tags: [], corrects: null, correctedBy: null,
	citations: [{ outlet: 'Example.gov', url: `https://example.gov/${'a'.repeat(120)}` }],
};

async function installEditing(page: Page) {
	const { posts } = await install(page, { admin: true });
	let story = { ...EDITABLE };
	await page.route('**/api/stories', (route) => route.fulfill({ json: { ok: true, stories: [], hidden: [], categories: CATEGORIES } }));
	await page.route('**/api/stories/s1/timeline**', (route) =>
		route.fulfill({
			json: {
				ok: true, id: 's1', role: 'hub', status: story.status, title: story.title, nowSummary: story.nowSummary, nowUpdatedAt: null,
				cadence: story.cadence, hubId: null, hubTitle: null, categories: [], private: story.draft, ...(story.draft ? { draft: true } : {}),
				hasAccount: true, followState: null, readUpTo: null, lastOpenedAt: null, unchangedNote: null, earlierSummary: null, entries: [ENTRY],
			},
		}),
	);
	await page.route('**/api/admin/stories', async (route) => {
		if (route.request().method() === 'GET') return route.fallback();
		posts.push({ url: '/api/admin/stories', body: route.request().postDataJSON() });
		return route.fulfill({ status: 201, json: { ok: true, id: 's1' } });
	});
	await page.route(/\/api\/admin\/stories\/s1(\/publish)?$/, async (route) => {
		const request = route.request();
		if (request.method() !== 'GET') posts.push({ url: new URL(request.url()).pathname, body: request.postDataJSON() });
		if (request.method() === 'PATCH') story = { ...story, ...request.postDataJSON() };
		if (request.method() === 'POST') story = { ...story, draft: false };
		return route.fulfill({ json: { ok: true, story } });
	});
	return { posts };
}

for (const width of [1280, 320]) {
	test(`New story makes a draft, which is edited and then published, at ${width}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		const { posts } = await installEditing(page);
		const shot = async (name: string) => {
			if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}.png`, fullPage: true });
		};
		await page.goto('/shell/admin/stories');
		await page.getByRole('link', { name: 'New story' }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'New story' })).toBeVisible();
		await page.getByLabel('TITLE · REQUIRED').fill('The compact');
		await page.getByLabel('CHECK SCHEDULE').selectOption({ label: 'Custom…' });
		await page.getByLabel('Custom schedule').fill('Every 6 hours');
		await noSideScroll(page);
		await shot('new');
		await page.getByRole('button', { name: 'Create draft' }).click();

		const bar = page.getByRole('region', { name: 'Draft' });
		await expect(bar).toContainText('Only you can see this');
		await noSideScroll(page);
		await shot('draft');
		await bar.getByRole('link', { name: 'Edit' }).click();

		await expect(page.getByText('KEPT: BOTS CAN’T CHANGE IT')).toBeVisible();
		await page.getByLabel('NOW SUMMARY').fill('New words.');
		if (width < 640) {
			for (const control of await page.locator('.write-page button:visible, .write-page a.btn:visible, .write-page input:visible, .write-page select:visible').all()) {
				expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
			}
		}
		await noSideScroll(page);
		await shot('edit');
		await page.getByRole('button', { name: 'Save details' }).click();
		await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Publish' }).click();
		await expect(page.getByText('EVERYONE SEES THIS')).toBeVisible();
		expect(posts.map((post) => post.url)).toEqual(['/api/admin/stories', '/api/admin/stories/s1', '/api/admin/stories/s1/publish']);
		expect(posts[1].body).toEqual({ nowSummary: 'New words.' });
	});
}
