import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MorningCards from './MorningCards.svelte';
import type { MarketSeriesView } from './sparkline';

/** The Market card's sparklines (NEWS-385). */

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
}));

const NOW = new Date('2026-11-26T10:00:00.000Z');

const market = {
	id: 'market:2026-11-26',
	postedAt: '2026-11-26T12:00:00.000Z',
	body: 'Markets mixed.',
	link: null,
	data: {
		quotes: [
			{ label: 'S&P', value: 7520.93, changePct: -0.38 },
			{ label: 'Nasdaq', value: 23000, changePct: 0.74 },
			{ label: 'VIX', value: 18.65 },
		],
	},
};

const week: MarketSeriesView = {
	days: ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'],
	quotes: {
		'S&P': [7400, 7420, 7450, 7480, 7500, 7530, 7520.93],
		Nasdaq: [22000, 22100, 22300, 22500, 22700, 22900, 23000],
		VIX: [20, 19, 19.5, 19, 18.9, 18.7, 18.65],
	},
};

function renderCard(props: { strip?: boolean; marketSeries?: MarketSeriesView | null; market?: typeof market | null } = {}) {
	const { market: card = market, ...rest } = props;
	return render(MorningCards, {
		props: { morning: { bluf: null, weather: null, market: card, osint: null }, strip: true, ...rest },
	});
}

function marketBlock() {
	const heading = screen.getByRole('heading', { name: 'Market brief' });
	return within((heading.closest('section') ?? heading.parentElement) as HTMLElement);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('Market sparklines on the Morning strip', () => {
	it('draws a line for S&P, Nasdaq and VIX, each an image that names the quote and the day count', () => {
		renderCard({ marketSeries: week });
		const card = marketBlock();
		expect(card.getByRole('img', { name: 'S&P over the last 7 posted days' })).toBeVisible();
		expect(card.getByRole('img', { name: 'Nasdaq over the last 7 posted days' })).toBeVisible();
		expect(card.getByRole('img', { name: 'VIX over the last 7 posted days' })).toBeVisible();
	});

	it('draws each line about 66 by 18, in blue, with no axes and no up or down colour', () => {
		renderCard({ marketSeries: week });
		for (const svg of marketBlock().getAllByRole('img')) {
			expect(svg).toHaveAttribute('width', '66');
			expect(svg).toHaveAttribute('height', '18');
			const stroked = [...svg.querySelectorAll('path')].filter((path) => path.getAttribute('data-join') === 'solid');
			expect(stroked.length).toBeGreaterThan(0);
			for (const path of stroked) expect(path).toHaveAttribute('stroke', '#8fb3ff');
			expect(svg.querySelector('line, text, g[data-axis]')).toBeNull();
		}
	});

	it('leaves the figures as they were: a down move is red with a true minus, an up move is plain', () => {
		renderCard({ marketSeries: week });
		const card = marketBlock();
		expect(card.getByText('−0.38%')).toHaveAttribute('data-tone', 'down');
		expect(card.getByText('Nasdaq +0.74%')).not.toHaveAttribute('data-tone');
		// A falling series is still blue.
		const vix = card.getByRole('img', { name: /^VIX/ });
		expect(vix.querySelector('path[data-join="solid"]')).toHaveAttribute('stroke', '#8fb3ff');
	});

	it('breaks the line across a day with no post: a dashed grey join between solid pieces', () => {
		renderCard({ marketSeries: week });
		const sp = marketBlock().getByRole('img', { name: /^S&P/ });
		// Fri Nov 20 to Mon Nov 23 has no post.
		const dashed = sp.querySelectorAll('path[data-join="dashed"]');
		expect(dashed).toHaveLength(1);
		expect(dashed[0]).toHaveAttribute('stroke', '#62626a');
		expect(dashed[0]).toHaveAttribute('stroke-dasharray');
		expect(sp.querySelectorAll('path[data-join="solid"]').length).toBe(2);
	});

	it('shows value only, with no line, when the series has fewer than 2 days', () => {
		renderCard({ marketSeries: { days: ['2026-11-26'], quotes: { 'S&P': [7520.93], Nasdaq: [23000], VIX: [18.65] } } });
		const card = marketBlock();
		expect(card.queryByRole('img')).toBeNull();
		expect(card.getByText('VIX 18.65')).toBeVisible();
	});

	it('shows no line for one quote that has fewer than 2 values, and keeps the others', () => {
		renderCard({ marketSeries: { ...week, quotes: { ...week.quotes, Nasdaq: [null, null, null, null, null, null, 23000] } } });
		const card = marketBlock();
		expect(card.queryByRole('img', { name: /^Nasdaq/ })).toBeNull();
		expect(card.getByRole('img', { name: /^S&P/ })).toBeVisible();
		expect(card.getByText('Nasdaq +0.74%')).toBeVisible();
	});

	it('shows value only, with no error text, when the series read failed (null)', () => {
		renderCard({ marketSeries: null });
		const card = marketBlock();
		expect(card.queryByRole('img')).toBeNull();
		expect(card.queryByText(/error|unavailable|failed/i)).toBeNull();
		expect(card.getByText('VIX 18.65')).toBeVisible();
	});

	it('reserves each line\'s box whether or not a line is drawn, so the card never moves', () => {
		const boxes = () => [...document.querySelectorAll<HTMLElement>('[data-spark-box]')];
		renderCard({ marketSeries: null });
		expect(boxes().map((box) => box.dataset.sparkBox)).toEqual(['S&P', 'Nasdaq', 'VIX']);
		for (const box of boxes()) expect(box.style.width).toBe('66px');
		for (const box of boxes()) expect(box.style.height).toBe('18px');
		cleanup();
		renderCard({ marketSeries: week });
		expect(boxes().map((box) => box.dataset.sparkBox)).toEqual(['S&P', 'Nasdaq', 'VIX']);
		for (const box of boxes()) {
			expect(box.style.width).toBe('66px');
			expect(box.style.height).toBe('18px');
		}
	});

	it('has a box only for the quotes the post carries', () => {
		renderCard({
			marketSeries: week,
			market: { ...market, data: { quotes: [{ label: 'VIX', value: 18.65 }] } },
		});
		expect([...document.querySelectorAll<HTMLElement>('[data-spark-box]')].map((box) => box.dataset.sparkBox)).toEqual(['VIX']);
	});

	it('draws nothing on a card that is not the Home strip', () => {
		renderCard({ strip: false, marketSeries: week });
		expect(marketBlock().queryByRole('img')).toBeNull();
		expect(document.querySelector('[data-spark-box]')).toBeNull();
	});

	it('does not animate: no SMIL elements and no CSS transition or animation on the line', () => {
		renderCard({ marketSeries: week });
		expect(document.querySelector('animate, animateTransform, set')).toBeNull();
		const style = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
		expect(style).not.toMatch(/\.spark[^{]*\{[^}]*(animation|transition)/);
	});
});
