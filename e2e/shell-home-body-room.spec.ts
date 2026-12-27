import { expect, test, type Page } from '@playwright/test';

/**
 * NEWS-410: on a signed-in reload of Home, nothing in the CFP or Quiet sections moves once the page
 * has painted. The dashboard read is held back so it lands after the overview (as on a real reload),
 * the stream is a stand-in that connects and stays up, and the reader's topic states come last.
 * Every layout-shift entry whose source sits in the CFP or Quiet section fails the check, not a sum.
 */

const HOLD_MS = 800;
const STATES_MS = 1200;
const NOW = Date.now();
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();
const ahead = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const story = (n: number, minutes: number, newCount: number) => ({
	id: `story-${n}`,
	title: `Story ${n}: talks in Doha resume after the envoy's visit`,
	role: 'hub',
	status: 'developing',
	nowSummary: `Now line ${n}: talks resume in Doha.`,
	latestEntryAt: ago(minutes),
	latestEntryPrecision: 'time',
	newCount,
	readUpTo: ago(24 * 60),
	categories: [],
	followState: null,
	hubTitle: null,
	hubId: null,
	private: false,
});

const cfpItem = (n: number) => ({
	id: `cfp-${n}`,
	roundupAt: ago(30 + n),
	title: `CFP roundup item ${n}: a ministry statement on the ceasefire talks`,
	url: null,
	topic: null,
	sourceName: null,
	status: 'confirmed',
});

/** Ten topics, one hidden by the reader: nine tiles, more than the six loading tiles. */
const TOPICS = ['Iran', 'Israel', 'Gaza', 'Lebanon', 'Syria', 'Ukraine', 'Russia', 'China', 'Taiwan', 'Hidden'].map(
	(name, i) => ({
		topicId: name.toLowerCase(),
		name,
		level: i % 2 === 0 ? 'core' : 'watch',
		shown: (i * 3) % 10,
		filteredOut: 10 + i,
		lastNewAt: null,
		keywords: [],
	}),
);

const STATUS = {
	ok: true,
	version: 'test',
	signedIn: true,
	keysOn: true,
	refresh: { running: false, runningSince: null, nextAt: ahead(20 * 60), last: { ok: true, completedAt: ago(60) } },
	topics: TOPICS,
};

const dashboard = () => ({
	ok: true,
	developing: [story(1, 30, 2), story(2, 90, 1)],
	quiet: [story(3, 600, 0), story(4, 900, 0)],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [],
	cfp: { items: [1, 2, 3, 4].map(cfpItem), newCount: 0, readUpTo: ago(5), footer: null },
	updates: { storiesAt: ago(30), cfpAt: ago(31), alertsAt: null },
});

async function watchBodyShifts(page: Page) {
	await page.addInitScript(() => {
		const shifts: { value: number; sources: string[] }[] = [];
		(window as unknown as { __bodyShift: typeof shifts }).__bodyShift = shifts;
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries() as unknown as Array<{
				value: number;
				hadRecentInput: boolean;
				sources?: Array<{ node?: Node | null }>;
			}>) {
				if (entry.hadRecentInput) continue;
				const sections = (entry.sources ?? [])
					.map((source) => (source.node instanceof Element ? source.node : source.node?.parentElement ?? null))
					.map((el) => el?.closest('[data-area="cfp"], [data-area="quiet"]')?.getAttribute('data-area') ?? null)
					.filter((area): area is string => area !== null);
				if (sections.length > 0) shifts.push({ value: entry.value, sources: sections });
			}
		}).observe({ type: 'layout-shift', buffered: true });
	});
}

async function serve(page: Page, states: 'ok' | 'fail' = 'ok') {
	// A stream that connects and stays up, so the live chip holds LIVE through the window.
	await page.addInitScript(() => {
		class StandIn {
			onopen: ((event: Event) => void) | null = null;
			onerror: ((event: Event) => void) | null = null;
			onmessage: ((event: MessageEvent) => void) | null = null;
			readyState = 0;
			constructor() {
				setTimeout(() => {
					this.readyState = 1;
					this.onopen?.(new Event('open'));
				}, 50);
			}
			addEventListener() {}
			removeEventListener() {}
			close() {
				this.readyState = 2;
			}
		}
		(window as unknown as { EventSource: unknown }).EventSource = StandIn;
	});
	await page.route('**/api/me', (route) =>
		route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' } } }),
	);
	// Quiet is opt-in (NEWS-518); on here, so its place is checked too.
	await page.route('**/api/me/settings', (route) =>
		route.fulfill({ json: { ok: true, panels: { trackers: true, moving: true, stories: true, topics: true, cfp: true, quiet: true } } }),
	);
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: STATUS }));
	await page.route('**/api/dashboard/updates', (route) =>
		route.fulfill({ json: { ok: true, updates: dashboard().updates } }),
	);
	await page.route('**/api/dashboard', async (route) => {
		await delay(HOLD_MS);
		await route.fulfill({ json: dashboard() });
	});
	await page.route('**/api/topic-states', async (route) => {
		await delay(STATES_MS);
		if (states === 'fail') await route.fulfill({ status: 500, json: { ok: false } });
		else await route.fulfill({ json: { ok: true, states: [{ topicId: 'hidden', state: 'hide' }] } });
	});
	await page.route('**/api/read-markers/**', (route) => route.fulfill({ json: { ok: true } }));
}

for (const width of [1280, 390]) {
	for (const states of ['ok', 'fail'] as const) {
		test(`Home at ${width}, signed in, topic states ${states}: nothing in CFP or Quiet moves after the first paint (NEWS-410)`, async ({ page }) => {
			// Tall enough that CFP and Quiet are in view: a shift below the fold has no entry.
			await page.setViewportSize({ width, height: width < 640 ? 3200 : 900 });
			await watchBodyShifts(page);
			await serve(page, states);
			await page.goto('/');
			await expect(page.locator('[data-area="cfp"]').getByText('CFP roundup item 1', { exact: false })).toBeVisible({
				timeout: 10_000,
			});
			const heatmap = page.getByTestId('topics-heatmap');
			if (states === 'ok') await expect(heatmap.getByRole('list', { name: 'Topics' }).getByRole('listitem')).toHaveCount(9);
			else await expect(heatmap).toContainText('My topics could not be loaded.');
			await page.waitForTimeout(400);
			const shifts = await page.evaluate(() => (window as unknown as { __bodyShift: unknown[] }).__bodyShift);
			expect(shifts).toEqual([]);
		});
	}
}
