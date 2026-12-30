import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-465: the admin Agents and Categories & topics pages (the AdminAgents, AdminCategories and
 * PhoneAdmin drawings) at 1280, 390, 375 and 320, and the old Edit topics address. The API is routed.
 */

const WIDTHS = [1280, 390, 375, 320] as const;
const STATUS = {
	ok: true,
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, nextAt: null, last: { ok: true, completedAt: new Date().toISOString() } },
};
const LONG = 'very-long-agent-name-' + 'x'.repeat(60);
const wireAgent = (over: Record<string, unknown>) => ({
	id: 'a',
	name: 'x',
	enabled: true,
	createdAt: '2026-12-01T12:00:00.000Z',
	lastWroteAt: null,
	...over,
});
const AGENTS = [
	wireAgent({ id: 'a1', name: 'story-desk', lastWroteAt: new Date().toISOString() }),
	wireAgent({ id: 'a2', name: 'claude-runner', lastWroteAt: '2026-12-17T12:00:00.000Z' }),
	wireAgent({ id: 'a3', name: LONG }),
	wireAgent({ id: 'a4', name: 'grok-bot', enabled: false, lastWroteAt: '2026-12-17T12:00:00.000Z' }),
];
const TOPIC = {
	id: 't1',
	name: 'Iran war',
	kind: 'desired',
	level: 'core',
	description: '',
	keywords: [],
	searchQuery: '',
	sections: [],
	notes: '',
	createdAt: '2026-12-01T00:00:00.000Z',
	updatedAt: '2026-12-01T00:00:00.000Z',
};

const source = (over: Record<string, unknown>) => ({
	name: 'BLS',
	publisher: 'U.S. Bureau of Labor Statistics',
	termsUrl: 'https://www.bls.gov/developers/termsOfService.htm',
	checkedOn: '2026-12-30',
	credit: 'Name BLS.gov with the retrieval date, and its sentence that it cannot vouch for the data once retrieved.',
	limits: '25 requests a day without a key.',
	audience: 'all',
	...over,
});
const feed = (over: Record<string, unknown>) => ({
	id: 'eia',
	name: 'EIA figure',
	state: 'ok',
	reportedAt: new Date().toISOString(),
	failingSince: null,
	failureReason: null,
	lastGoodAt: new Date().toISOString(),
	rows: 314,
	atLeast: 52,
	coversTo: '2026-12-25',
	sources: [source({ name: 'EIA' })],
	...over,
});
const FEEDS = [
	feed({ id: 'bls', name: 'BLS figure', state: 'failing', failingSince: '2026-12-17T18:30:00.000Z', failureReason: `BLS did not answer for CUUR0000SA0: ${'x'.repeat(60)}`, rows: 35, atLeast: 13, sources: [source({})] }),
	feed({ id: 'weather', name: 'Weather', state: 'stopped', reportedAt: '2026-12-16T10:05:00.000Z', rows: 4, atLeast: 4 }),
	feed({}),
];
const DASHBOARD = {
	ok: true,
	developing: [],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: {
		bluf: null,
		weather: {
			id: 'weather:2026-12-30',
			postedAt: new Date().toISOString(),
			body: 'Today: Sunny.',
			link: null,
			data: { unit: 'F', days: ['2026-12-30'], locations: [{ name: 'Jefferson', now: { temp: 53, conditions: 'clear', rainChancePct: 16 }, days: [{ high: 58, low: 31 }] }] },
		},
		market: null,
		osint: null,
	},
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

async function install(page: Page, options: { admin: boolean; forbidChanges?: boolean }) {
	const posts: { url: string; body: unknown }[] = [];
	let agents: Record<string, unknown>[] = AGENTS;
	let categories = [
		{ id: 'world', name: 'World', sort: 0 },
		{ id: 'middle-east', name: 'Middle East', sort: 1 },
	];
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'u1', email: 'phil@example.com' }, admin: options.admin } }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: STATUS }));
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: null } }));
	await page.route('**/api/topics', (route) => route.fulfill({ json: { ok: true, topics: [TOPIC] } }));
	await page.route('**/api/brief/mutes', (route) => route.fulfill({ json: { ok: true, rules: [] } }));
	await page.route('**/api/admin/agents**', async (route) => {
		const request = route.request();
		if (request.method() === 'GET') return route.fulfill({ json: { ok: true, agents } });
		const path = new URL(request.url()).pathname;
		posts.push({ url: path, body: request.postDataJSON() });
		if (options.forbidChanges) return route.fulfill({ status: 403, json: { ok: false, error: 'sign in with your email to change agents and categories' } });
		const enabled = path.endsWith('/enable');
		const name = decodeURIComponent(path.split('/')[4]);
		agents = agents.map((agent) => (agent.name === name ? { ...agent, enabled } : agent));
		return route.fulfill({ json: { ok: true, agent: agents.find((agent) => agent.name === name) } });
	});
	await page.route('**/api/admin/categories**', async (route) => {
		const request = route.request();
		if (request.method() === 'GET') return route.fulfill({ json: { ok: true, categories } });
		const body = request.postDataJSON() as { id: string; name: string };
		posts.push({ url: new URL(request.url()).pathname, body });
		if (body.id === 'world') return route.fulfill({ status: 409, json: { ok: false, error: 'a category with id world already exists' } });
		categories = [...categories, { id: body.id, name: body.name, sort: categories.length }];
		return route.fulfill({ status: 201, json: { ok: true, category: categories[categories.length - 1] } });
	});
	return { posts };
}

async function noSideScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of WIDTHS) {
	test.describe(`Admin agents and categories at ${width}`, () => {
		test.beforeEach(async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
		});

		test('Agents: the table, Turn off and Turn on, the CLI note and the Integrations slot', async ({ page }) => {
			const { posts } = await install(page, { admin: true });
			await page.goto('/shell/admin/agents');
			await expect(page.getByRole('heading', { level: 1, name: 'Agents' })).toBeVisible();
			await expect(page.getByText('4 agents · 3 on')).toBeVisible();
			const tabs = page.getByRole('navigation', { name: 'Admin' });
			await expect(tabs.getByRole('link', { name: 'Agents' })).toHaveAttribute('aria-current', 'page');
			await expect(page.locator('[data-agent]')).toHaveCount(4);
			await expect(page.getByText('Making a token and rotating one stay in the CLI')).toBeVisible();
			await expect(page.locator('[data-integrations-slot]')).toBeVisible({ visible: width >= 640 });
			await expect(page.locator('[data-agent="grok-bot"]')).toContainText('OFF');
			if (width < 640) {
				await expect(page.getByRole('columnheader', { name: 'Agent' })).toBeHidden();
				for (const button of await page.locator('[data-agent] button').all()) {
					expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
				}
			} else {
				await expect(page.getByRole('columnheader', { name: 'Last wrote' })).toBeVisible();
			}
			await noSideScroll(page);

			await page.locator('[data-agent="story-desk"]').getByRole('button', { name: 'Turn off' }).click();
			await expect(page.locator('[data-agent="story-desk"]').getByRole('button', { name: 'Turn on' })).toBeVisible();
			await page.locator('[data-agent="grok-bot"]').getByRole('button', { name: 'Turn on' }).click();
			await expect(page.locator('[data-agent="grok-bot"]').getByRole('button', { name: 'Turn off' })).toBeVisible();
			expect(posts.map((post) => post.url)).toEqual(['/api/admin/agents/story-desk/disable', '/api/admin/agents/grok-bot/enable']);
			await noSideScroll(page);
		});

		test('Feeds: a line on Home leads to the box on Agents (NEWS-551)', async ({ page }) => {
			await install(page, { admin: true });
			await page.route('**/api/admin/feeds', (route) => route.fulfill({ json: { ok: true, feeds: FEEDS } }));
			await page.route('**/api/admin/missing-links', (route) => route.fulfill({ json: { ok: true, stories: [] } }));
			await page.route('**/api/dashboard', (route) => route.fulfill({ json: DASHBOARD }));
			await page.goto('/shell');
			const line = page.locator('[data-feeds-line]');
			await expect(line).toContainText('2 feeds have a problem: BLS figure, Weather.');
			const credit = page.getByRole('link', { name: 'Weather data by Open-Meteo.com' });
			await expect(credit).toHaveAttribute('href', 'https://open-meteo.com/');
			await noSideScroll(page);
			if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/feeds-home-${width}.png`, fullPage: true });
			await line.getByRole('link', { name: 'See feeds' }).click();
			await expect(page).toHaveURL(/\/shell\/admin\/agents#feeds$/);
			const box = page.getByRole('region', { name: 'Feeds' });
			await expect(box.locator('[data-feed]')).toHaveCount(3);
			await expect(box.getByRole('heading', { name: 'Feeds' })).toBeInViewport();
			const bls = box.locator('[data-feed="bls"]');
			await expect(bls).toContainText('BLS did not answer');
			await expect(bls.getByRole('link', { name: 'Read the terms' })).toBeHidden();
			await bls.locator('summary').click();
			await expect(bls.getByRole('link', { name: 'Read the terms' })).toBeVisible();
			await noSideScroll(page);
			if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/feeds-agents-${width}.png`, fullPage: true });
		});

		test('Agents: a refused change shows the API words', async ({ page }) => {
			await install(page, { admin: true, forbidChanges: true });
			await page.goto('/shell/admin/agents');
			await page.locator('[data-agent="story-desk"]').getByRole('button', { name: 'Turn off' }).click();
			await expect(page.getByRole('alert').filter({ hasText: 'sign in with your email to change agents and categories' })).toBeVisible();
		});

		test('Categories & topics: the list, the Add form, and the moved Edit topics form', async ({ page }) => {
			const { posts } = await install(page, { admin: true });
			await page.goto('/shell/admin/categories');
			await expect(page.getByRole('heading', { level: 1, name: 'Categories & topics' })).toBeVisible();
			const tabs = page.getByRole('navigation', { name: 'Admin' });
			await expect(tabs.locator('[data-admin-tab="categories"]')).toHaveAttribute('aria-current', 'page');
			await expect(page.locator('[data-category]')).toHaveCount(2);
			await expect(page.getByRole('heading', { name: 'Topics · what the Brief looks for' })).toBeVisible();
			await expect(page.getByRole('article', { name: 'Iran war' })).toBeVisible();
			await expect(page.getByRole('region', { name: 'Add topic' })).toBeVisible();
			const form = page.locator('section', { has: page.getByRole('heading', { name: /^Story categories/ }) }).locator('form');
			if (width < 640) {
				for (const input of await form.locator('input').all()) {
					expect((await input.boundingBox())!.height).toBeGreaterThanOrEqual(44);
				}
				expect((await form.getByRole('button', { name: 'Add' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
			}
			await noSideScroll(page);

			await form.getByLabel('Id').fill('economy');
			await form.getByLabel('Name').fill('Economy');
			await form.getByRole('button', { name: 'Add' }).click();
			await expect(page.locator('[data-category="economy"]')).toBeVisible();
			expect(posts).toEqual([{ url: '/api/admin/categories', body: { id: 'economy', name: 'Economy' } }]);
			await form.getByLabel('Id').fill('world');
			await form.getByLabel('Name').fill('World again');
			await form.getByRole('button', { name: 'Add' }).click();
			await expect(page.getByRole('alert').filter({ hasText: 'a category with id world already exists' })).toBeVisible();
			await noSideScroll(page);
		});

		test('a reader gets not found on both pages, and on the old Edit topics address', async ({ page }) => {
			await install(page, { admin: false });
			for (const path of ['/shell/admin/agents', '/shell/admin/categories', '/shell/topics/edit']) {
				await page.goto(path);
				await expect(page.getByRole('heading', { level: 1, name: '404' })).toBeVisible();
				await expect(page.getByText('Not Found')).toBeVisible();
				await expect(page.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
				expect(new URL(page.url()).pathname).toBe(path);
				await noSideScroll(page);
			}
		});

		test('the old Edit topics address redirects the operator to Categories & topics', async ({ page }) => {
			await install(page, { admin: true });
			await page.goto('/shell/topics/edit');
			await expect(page).toHaveURL(/\/shell\/admin\/categories$/);
			await expect(page.getByRole('heading', { level: 1, name: 'Categories & topics' })).toBeVisible();
			await page.goBack();
			// The old address was replaced in history, so Back does not land on it again.
			expect(new URL(page.url()).pathname).not.toBe('/shell/topics/edit');
		});
	});
}
