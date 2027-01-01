import { expect, test, type Page } from '@playwright/test';

/**
 * The Morning detail page in a real browser (NEWS-368). The API is mocked; no database.
 * At 375, 390 and 1280px the page never scrolls sideways, the controls on a phone are
 * at least 44px tall, and a click on a Morning card opens its page.
 */

const LONG_WORD = 'Supercalifragilisticexpialidocious'.repeat(3);
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const SECTIONS = ['Intel', 'Work', 'Indo-Pacific', 'SOUTHCOM AOR'].map((heading, i) => ({
	heading,
	body: `Judgment line ${i + 1} ${LONG_WORD}.\nSupporting paragraph with detail about the desk's reading ${i + 1}.`,
	sources: [
		{ label: `Long outlet name ${LONG_WORD}`, url: 'https://example.com/a' },
		{ label: 'IRNA' },
	],
}));

const WEATHER_DATA = {
	unit: 'F',
	issuedAt: ago(200),
	days: Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2026, 10, 12 + i)).toISOString().slice(0, 10)),
	locations: Array.from({ length: 12 }, (_, p) => ({
		name: p === 0 ? `Place ${LONG_WORD}` : `Place ${p}`,
		now: { temp: 50 + p, conditions: 'clear', rainChancePct: 10 },
		days: Array.from({ length: 10 }, (_, d) => ({ high: 60 + d, low: 40 + d })),
		...(p === 1 ? { alert: 'Freeze Watch: lows to 29, 2-8 AM Sat' } : {}),
	})),
};

function answer(card: string, data: unknown, over: Record<string, unknown> = {}) {
	return {
		ok: true,
		card,
		requestedDate: '2026-11-12',
		date: '2026-11-12',
		asOf: false,
		item: { id: `grok:morning:${card}:2026-11-12`, body: `The ${card} short version ${LONG_WORD}.`, link: 'https://example.com/post', postedAt: '2026-11-12T12:00:00.000Z', data },
		writtenBy: { name: 'News Desk Bot' },
		prevDate: '2026-11-11',
		nextDate: null,
		sameDay: {},
		recentDays: ['2026-11-09', '2026-11-11', '2026-11-12'],
		...over,
	};
}

const ANSWERS: Record<string, unknown> = {
	osint: answer('osint', { watch: 'whether US aircraft return to UK bases.', sections: SECTIONS }),
	weather: answer('weather', WEATHER_DATA),
	market: answer('market', {
		quotes: ['S&P', 'Nasdaq', 'VIX', 'Dow', 'Russell 2000', '10Y yield', 'Oil (WTI)', 'Gold', 'IBIT', 'ETHA'].map((label, i) => ({ label, value: 1000 + i * 1234.5, changePct: i % 2 ? -0.4 : 0.6 })),
		notes: ['Needs attention: SPG, RSI 79.6, trim candidate.', 'Notable holding: NVDA +3.7% premarket.'],
		sections: SECTIONS.slice(0, 2),
	}),
	bluf: answer('bluf', { sections: [SECTIONS[0]] }, {
		breaking: [1, 2, 3].map((n) => ({ id: `b${n}`, occurredAt: ago(n * 60), headline: `Breaking headline ${n} ${LONG_WORD}`, label: 'reported', sourceName: 'Reuters', via: 'CFP', url: 'https://example.com/b', storyId: null, entryId: null, private: false })),
	}),
};

async function mockApi(page: Page): Promise<void> {
	await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, user: { id: 'reader', email: 'reader@example.com' }, admin: true } }));
	await page.route('**/api/dashboard/updates', (route) => route.fulfill({ json: { ok: true, updates: { storiesAt: ago(30), cfpAt: ago(30), alertsAt: ago(45) } } }));
	await page.route('**/api/brief/overview', (route) => route.fulfill({ json: { ok: true, version: 'e2e', signedIn: true, keysOn: true, refresh: { running: false, runningSince: null, last: null }, topics: [] } }));
	await page.route('**/api/morning/*/*', (route) => {
		const card = new URL(route.request().url()).pathname.split('/')[3] ?? '';
		const body = ANSWERS[card];
		return body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, json: { ok: false } });
	});
}

async function noSidewaysScroll(page: Page): Promise<void> {
	await page.evaluate(async () => {
		await document.fonts.ready;
	});
	const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(over, 'the page scrolls sideways').toBeLessThanOrEqual(0);
}

const TITLES: Record<string, string> = { osint: 'OSINT brief', weather: 'Weather', market: 'Market brief', bluf: 'BLUF' };

for (const width of [375, 390, 1280]) {
	for (const card of ['osint', 'weather', 'market', 'bluf']) {
		test(`/shell/morning/${card} at ${width}px: draws, no sideways scroll`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await mockApi(page);
			await page.goto(`/shell/morning/${card}/2026-11-12`);
			await expect(page.getByRole('heading', { level: 1, name: `${TITLES[card]} · Thu Nov 12` })).toBeVisible();
			await expect(page.getByRole('navigation', { name: 'Recent days' }).getByRole('link')).toHaveCount(7);
			await noSidewaysScroll(page);
			if (width < 640) {
				for (const link of await page.getByRole('navigation', { name: 'Same day' }).getByRole('link').all()) {
					expect((await link.boundingBox())?.height ?? 0, 'pill tap height').toBeGreaterThanOrEqual(44);
				}
			}
		});
	}
}

test('a Morning card on the dashboard opens its page for the day it shows', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await mockApi(page);
	await page.route('**/api/dashboard', (route) =>
		route.fulfill({
			json: {
				ok: true,
				developing: [],
				quiet: [],
				hidden: [],
				categories: [],
				trackers: { stories: [], weather: null },
				morning: {
					bluf: null,
					weather: null,
					market: { id: 'grok:morning:market:2026-11-12', postedAt: ago(120), body: 'Indices slipped at the open.', link: null, data: null },
					osint: { id: 'osint:2026-11-12', postedAt: ago(120), body: 'Washington is pairing diplomacy with force protection.', link: null, data: null },
				},
				breaking: [],
				cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
				updates: { storiesAt: ago(30), cfpAt: ago(30), alertsAt: ago(45) },
			},
		}),
	);
	await page.goto('/');
	await page.getByText('Indices slipped at the open.').click();
	await expect(page).toHaveURL(/\/shell\/morning\/market\/2026-11-12$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Market brief · Thu Nov 12' })).toBeVisible();
});
