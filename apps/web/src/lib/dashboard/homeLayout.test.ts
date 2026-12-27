import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { installBriefFetchMock, jsonResponse, optedInSettings } from '$lib/brief/fetchMock';
import DashboardHome from './DashboardHome.svelte';
import { firstSentences } from './MorningCards.svelte';

/**
 * NEWS-382: Home as the Round 4 feed-first panel layout. jsdom applies no component CSS, so
 * the grid is read from the DOM (areas and columns) and from the style block (template areas).
 */

const root = join(import.meta.dirname, '..', '..');

function styleOf(file: string): string {
	const source = readFileSync(join(root, file), 'utf8');
	return source.slice(source.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Top-level pieces of a style block: plain rules and `@media` blocks with their inner CSS. */
function topLevel(css: string): Array<{ prelude: string; body: string }> {
	const pieces: Array<{ prelude: string; body: string }> = [];
	let depth = 0;
	let start = 0;
	let bodyStart = 0;
	for (let i = 0; i < css.length; i += 1) {
		if (css[i] === '{') {
			if (depth === 0) bodyStart = i + 1;
			depth += 1;
		} else if (css[i] === '}') {
			depth -= 1;
			if (depth === 0) {
				pieces.push({ prelude: css.slice(start, bodyStart - 1).trim(), body: css.slice(bodyStart, i) });
				start = i + 1;
			}
		}
	}
	return pieces;
}

function ruleBody(css: string, selector: string): string | null {
	for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if (selectors.split(',').map((part) => part.trim().replace(/\s+/g, ' ')).includes(selector)) return body;
	}
	return null;
}

function areasOf(body: string | null): string[] {
	const match = body?.match(/grid-template-areas:\s*([^;]+);/);
	return match ? [...match[1].matchAll(/'([^']+)'/g)].map(([, row]) => row.trim()) : [];
}

const story = {
	id: 's1',
	title: 'Iran talks',
	role: 'hub' as const,
	status: 'developing' as const,
	nowSummary: 'Talks resume in Doha.',
	latestEntryAt: null,
	latestEntryPrecision: null,
	newCount: 2,
	readUpTo: '2026-11-12T03:00:00.000Z',
	categories: [],
	followState: null,
	hubTitle: null,
	hubId: null,
	private: false,
};

// NEWS-458: an account that follows nothing sees the "Your stories" box in place of the Stories panel,
// so these layout tests follow one quiet story.
const calm = { ...story, id: 'q1', title: 'Fed rates', nowSummary: 'Waiting.', newCount: 0, followState: 'follow' as const };

const dashboard = {
	ok: true,
	developing: [story],
	quiet: [calm],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

let restore: (() => void) | null = null;

function serve(body: Record<string, unknown> = dashboard): void {
	const mock = installBriefFetchMock(({ url }) => {
		if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'user-1' }, admin: true });
		if (url === '/api/me/settings') return optedInSettings({ morning: true });
		if (url === '/api/dashboard') return jsonResponse(200, body);
		return jsonResponse(404, { ok: false });
	});
	restore = mock.restore;
}

afterEach(() => {
	cleanup();
	restore?.();
	restore = null;
});

const PHONE_ORDER = ['trackers', 'moving', 'morning', 'developing', 'topics', 'cfp', 'quiet'];

describe('Home grid areas (NEWS-382)', () => {
	it('draws the areas in the phone order in the DOM, with Topics, CFP and Quiet in the rail (NEWS-391)', async () => {
		serve();
		const { container } = render(DashboardHome);
		await screen.findByRole('heading', { name: /Stories · following first/ });

		// NEWS-391: DOM order (tab and screen-reader order) equals the phone's visual order.
		const areas = [...container.querySelectorAll<HTMLElement>('[data-area]')].map((el) => el.dataset.area);
		expect(areas).toEqual(PHONE_ORDER);

		expect(container.querySelector('[data-column="left"]')).toBeNull();
		const right = container.querySelector('[data-column="right"]');
		expect([...(right?.querySelectorAll<HTMLElement>('[data-area]') ?? [])].map((el) => el.dataset.area)).toEqual([
			'topics',
			'cfp',
			'quiet',
		]);
	});

	it('lays out 1280 as trackers, the Morning strip, then the feed and Developing beside the rail', () => {
		const pieces = topLevel(styleOf('lib/dashboard/DashboardHome.svelte'));
		const base = pieces.filter((piece) => !piece.prelude.startsWith('@')).map((p) => `${p.prelude}{${p.body}}`).join('\n');
		const grid = ruleBody(base, '.grid');
		expect(grid).toMatch(/grid-template-columns:\s*minmax\(0,\s*1\.65fr\)\s+minmax\(0,\s*1fr\)/);
		expect(areasOf(grid)).toEqual(['trackers trackers', 'morning morning', 'moving right', 'developing right']);
		// The last row takes any extra height, so a tall rail never opens a gap between the feed and Developing.
		expect(grid).toMatch(/grid-template-rows:\s*var\(--rows-wide,\s*auto\s+auto\s+auto\s+1fr\)/);
	});

	it('takes the phone order in one column below 960px: trackers, feed, Morning, Developing, Topics, CFP', () => {
		const pieces = topLevel(styleOf('lib/dashboard/DashboardHome.svelte'));
		const narrow = pieces.find((piece) => /^@media\s*\(\s*max-width:\s*59\.99rem\s*\)$/.test(piece.prelude));
		expect(narrow).toBeDefined();
		// The fallback is for the skeleton, which leaves out Quiet: it starts off (NEWS-518).
		expect(areasOf(ruleBody(narrow?.body ?? '', '.grid'))).toEqual(PHONE_ORDER.filter((area) => area !== 'quiet'));
		expect(ruleBody(narrow?.body ?? '', '.column')).toMatch(/display:\s*contents/);
	});

	it('folds Quiet, closed, with its count', async () => {
		serve();
		const { container } = render(DashboardHome);
		await screen.findByRole('heading', { name: /Stories · following first/ });
		const fold = container.querySelector('[data-area="quiet"] details');
		expect(fold).not.toBeNull();
		expect(fold?.hasAttribute('open')).toBe(false);
		expect(fold?.querySelector('summary')?.textContent).toMatch(/Quiet · no change since you read them · 1/);
	});

	it('draws each Developing story on one line: chip, title, +N, Follow and Hide, no NOW line', async () => {
		serve();
		const { container } = render(DashboardHome);
		await screen.findByRole('heading', { name: /Stories · following first/ });
		const area = container.querySelector<HTMLElement>('[data-area="developing"]');
		if (!area) throw new Error('no developing area');
		const row = within(area).getByRole('article', { name: 'Iran talks' });
		expect(row).toHaveAttribute('data-layout', 'line');
		expect(within(row).getByText('+2 new')).toBeVisible();
		expect(within(row).getByRole('button', { name: 'Follow Iran talks' })).toBeVisible();
		expect(within(row).getByRole('button', { name: 'Hide Iran talks' })).toBeVisible();
		expect(within(row).queryByText(/Talks resume in Doha/)).not.toBeInTheDocument();
		expect(within(row).queryByText(/read up to/)).not.toBeInTheDocument();
	});

	it('puts the What\'s moving feed in the feed slot, with the story that has news (NEWS-383)', async () => {
		serve({ ...dashboard, developing: [{ ...story, followState: 'follow' as const, latestEntryAt: '2026-11-12T02:00:00.000Z', latestEntryPrecision: 'time' }] });
		const { container } = render(DashboardHome);
		await screen.findByRole('heading', { name: /Stories · following first/ });
		const moving = container.querySelector<HTMLElement>('[data-area="moving"]');
		if (!moving) throw new Error('no moving area');
		expect(within(moving).getByRole('heading', { name: "What's moving · yours" })).toBeVisible();
		expect(within(moving).queryByRole('heading', { name: /^Breaking/ })).not.toBeInTheDocument();
		const row = within(moving).getByRole('listitem');
		expect(row).toHaveAttribute('data-kind', 'story');
		expect(within(row).getByRole('link', { name: 'Iran talks' })).toBeVisible();
		expect(within(row).getByText('+2 new')).toBeVisible();
		expect(row.textContent).toContain('NOW Talks resume in Doha.');
	});

	it('marks the Morning cards as the slim strip', async () => {
		serve();
		const { container } = render(DashboardHome);
		await screen.findByRole('heading', { name: /Stories · following first/ });
		expect(container.querySelector('[data-area="morning"] [data-strip="true"]')).not.toBeNull();
	});
});

describe('the Morning strip text (NEWS-382)', () => {
	it('keeps the first two sentences', () => {
		expect(firstSentences('One. Two! Three? Four.', 2)).toBe('One. Two!');
		expect(firstSentences('Only one sentence here', 2)).toBe('Only one sentence here');
		expect(firstSentences('  Spaced.   Out.  Text. ', 2)).toBe('Spaced. Out.');
	});

	it('does not end a sentence after an initial or a short form', () => {
		expect(firstSentences('Per the U.S. Dept. of State, talks resume. More here. Last.', 2)).toBe(
			'Per the U.S. Dept. of State, talks resume. More here.',
		);
		expect(firstSentences('Gen. Smith spoke on Jan. 5 in Doha. Talks resume. Third.', 1)).toBe(
			'Gen. Smith spoke on Jan. 5 in Doha.',
		);
	});

	it('caps a body with no sentence ends at about 220 characters', () => {
		const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
		const out = firstSentences(long, 2);
		expect(out.length).toBeLessThanOrEqual(221);
		expect(out.endsWith('…')).toBe(true);
	});
});
