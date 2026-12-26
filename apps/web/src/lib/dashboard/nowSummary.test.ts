import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DevelopingList, { type DashboardStory } from './DevelopingList.svelte';
import MovingFeed from './MovingFeed.svelte';
import StoryTimeline, { type Timeline } from './StoryTimeline.svelte';

/**
 * NEWS-508: NOW summaries fold with More / Less: to 3 lines in What's moving and the story lists,
 * to 4 on the story page. jsdom has no layout, so one stand-in rule plays the browser: a folded
 * summary box is `--fold-lines` lines tall and its text needs `linesNeeded` lines of 20px.
 */
const LINE = 20;
const SHORT = 'Talks resume in Doha.';
const LONG = 'Envoys met for a third day and left without a text. '.repeat(8).trim();

let linesNeeded: (text: string) => number;
let resizeCallbacks: Set<() => void>;

function stubLayout(name: 'scrollHeight' | 'clientHeight', read: (el: HTMLElement) => number): void {
	Object.defineProperty(HTMLElement.prototype, name, {
		configurable: true,
		get(this: HTMLElement) {
			return read(this);
		},
	});
}

beforeEach(() => {
	linesNeeded = (text) => (text.includes(LONG) ? 6 : 1);
	resizeCallbacks = new Set();
	const lines = (el: HTMLElement): number => linesNeeded(el.textContent ?? '');
	stubLayout('scrollHeight', (el) => lines(el) * LINE);
	const fold = (el: HTMLElement): number => Number(el.style.getPropertyValue('--fold-lines'));
	stubLayout('clientHeight', (el) => (el.classList.contains('clamped') ? Math.min(fold(el), lines(el)) : lines(el)) * LINE);
	vi.stubGlobal(
		'ResizeObserver',
		class {
			constructor(private readonly callback: () => void) {}
			observe(): void {
				resizeCallbacks.add(this.callback);
			}
			unobserve(): void {}
			disconnect(): void {
				resizeCallbacks.delete(this.callback);
			}
		},
	);
});

afterEach(() => {
	cleanup();
	const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
	delete proto.scrollHeight;
	delete proto.clientHeight;
	vi.unstubAllGlobals();
});

function story(id: string, partial: Partial<DashboardStory> = {}): DashboardStory {
	return {
		id,
		title: `Story ${id}`,
		role: 'hub',
		status: 'developing',
		nowSummary: LONG,
		latestEntryAt: new Date(Date.now() - 60_000).toISOString(),
		latestEntryPrecision: 'time',
		newCount: 2,
		readUpTo: null,
		categories: [],
		followState: null,
		hubTitle: null,
		hubId: null,
		private: false,
		...partial,
	};
}

const listProps = (developing: DashboardStory[], quiet: DashboardStory[] = []) => ({
	developing,
	quiet,
	categories: [],
	hidden: [],
	hasAccount: false,
	onReload: () => {},
	variant: 'stories' as const,
});

const views = [
	{
		name: "What's moving",
		draw: (rows: DashboardStory[]) => {
			const { rerender } = render(MovingFeed, { props: { breaking: [], developing: rows } });
			return (next: DashboardStory[]) => rerender({ breaking: [], developing: next });
		},
	},
	{
		name: 'the Stories list',
		draw: (rows: DashboardStory[]) => {
			const { rerender } = render(DevelopingList, { props: listProps(rows) });
			return (next: DashboardStory[]) => rerender(listProps(next));
		},
	},
];

const summary = (text: string): HTMLElement => screen.getByText((_, el) => el?.hasAttribute('data-now-text') === true && el.textContent === `NOW ${text}`);
const more = () => screen.queryByRole('button', { name: /^More/ });
const less = () => screen.queryByRole('button', { name: /^Less/ });
const open = () => screen.queryByRole('link', { name: /^Open story/ });

for (const view of views) {
	describe(`NOW summary in ${view.name} (NEWS-508)`, () => {
		it('a summary of 3 lines or fewer is clamped with no More and no Open story', async () => {
			linesNeeded = () => 3;
			view.draw([story('a', { nowSummary: SHORT })]);
			await tick();
			expect(summary(SHORT)).toHaveClass('clamped');
			expect(more()).toBeNull();
			expect(open()).toBeNull();
		});

		it('More unfolds a longer summary in the row, and Less folds it again', async () => {
			view.draw([story('a/b c')]);
			await tick();
			expect(summary(LONG)).toHaveClass('clamped');
			const button = more();
			expect(button).toHaveTextContent('More');
			expect(button).toHaveAttribute('aria-expanded', 'false');
			expect(document.getElementById(button?.getAttribute('aria-controls') ?? '')).toBe(summary(LONG));
			expect(open()).toBeNull();

			await fireEvent.click(button as HTMLElement);
			expect(summary(LONG)).not.toHaveClass('clamped');
			// The same button, so keyboard focus stays on it.
			expect(less()).toBe(button);
			expect(button).toHaveTextContent('Less');
			expect(button).toHaveAttribute('aria-expanded', 'true');
			expect(open()).toHaveTextContent('Open story ›');
			expect(open()).toHaveAttribute('href', '/shell/story/a%2Fb%20c');
			expect(screen.getByRole('link', { name: 'Story a/b c' })).toHaveAttribute('href', '/shell/story/a%2Fb%20c');

			await fireEvent.click(button as HTMLElement);
			expect(summary(LONG)).toHaveClass('clamped');
			expect(more()).toHaveAttribute('aria-expanded', 'false');
			expect(open()).toBeNull();
		});

		it('each row unfolds on its own, and stays unfolded across a background refresh', async () => {
			const redraw = view.draw([story('a'), story('b')]);
			await tick();
			await fireEvent.click(screen.getByRole('button', { name: 'More on Story a' }));
			expect(screen.getByRole('button', { name: 'More on Story b' })).toBeVisible();

			await redraw([]);
			expect(less()).toBeNull();
			await redraw([story('b'), story('a', { newCount: 3 })]);
			expect(screen.getByRole('button', { name: 'Less on Story a' })).toBeVisible();
			expect(screen.getByRole('button', { name: 'More on Story b' })).toBeVisible();
		});

		it('More comes and goes as the width or the text changes', async () => {
			linesNeeded = () => 3;
			const redraw = view.draw([story('a')]);
			await tick();
			expect(more()).toBeNull();
			linesNeeded = (text) => (text.includes(LONG) ? 4 : 1);
			for (const callback of resizeCallbacks) callback();
			await tick();
			expect(more()).toBeVisible();
			await redraw([story('a', { nowSummary: SHORT })]);
			expect(more()).toBeNull();
		});
	});
}

describe('NOW summary in the other places (NEWS-508)', () => {
	it('a closed story keeps FINAL, and a Quiet row keeps no word', async () => {
		render(DevelopingList, {
			props: listProps([story('done', { status: 'closed' })], [story('still', { newCount: 0 })]),
		});
		await tick();
		const done = within(screen.getByRole('article', { name: 'Story done' }));
		expect(done.getByText('FINAL')).toBeVisible();
		expect(done.getByRole('button', { name: 'More on Story done' })).toBeVisible();
		const still = screen.getByRole('article', { name: 'Story still' });
		expect(still).not.toHaveTextContent('NOW');
		expect(within(still).getByRole('button', { name: 'More on Story still' })).toBeVisible();
	});

	it('the clamp follows the fold height', () => {
		const source = readFileSync(join(import.meta.dirname, 'NowSummary.svelte'), 'utf8');
		expect(source).toMatch(/\.clamped\s*\{[^}]*-webkit-line-clamp:\s*var\(--fold-lines\);/);
	});
});

function timeline(partial: Partial<Timeline> = {}): Timeline {
	return {
		id: 's1',
		role: 'hub',
		status: 'developing',
		title: 'Harbor talks',
		nowSummary: LONG,
		nowUpdatedAt: null,
		cadence: null,
		hubId: null,
		hubTitle: null,
		categories: [],
		private: false,
		hasAccount: false,
		followState: null,
		readUpTo: null,
		lastOpenedAt: null,
		unchangedNote: null,
		earlierSummary: null,
		entries: [],
		...partial,
	};
}

describe('NOW and FINAL on the story page', () => {
	const drawPage = (first: Timeline) => {
		const { rerender } = render(StoryTimeline, { props: { timeline: first, highlightId: null } });
		return (next: Timeline) => rerender({ timeline: next, highlightId: null });
	};
	const box = (): HTMLElement => document.querySelector('[data-now-text]') as HTMLElement;

	for (const { word, partial } of [
		{ word: 'NOW', partial: {} },
		{ word: 'FINAL', partial: { status: 'closed', closedAt: '2026-12-13T12:00:00.000Z' } },
	] satisfies Array<{ word: string; partial: Partial<Timeline> }>) {
		it(`a long ${word} summary is folded, More unfolds it and Less folds it again`, async () => {
			drawPage(timeline(partial));
			await tick();
			expect(box()).toHaveTextContent(`${word} ${LONG}`);
			expect(box()).toHaveClass('clamped');
			const button = screen.getByRole('button', { name: 'More on Harbor talks' });
			expect(button).toHaveAttribute('aria-expanded', 'false');

			await fireEvent.click(button);
			expect(box()).not.toHaveClass('clamped');
			expect(button).toHaveAttribute('aria-expanded', 'true');
			expect(button).toHaveTextContent('Less');
			// The reader is already on the story.
			expect(open()).toBeNull();

			await fireEvent.click(button);
			expect(box()).toHaveClass('clamped');
			expect(button).toHaveAttribute('aria-expanded', 'false');
		});
	}

	it('a summary of 4 lines has no More, and one of 5 lines does', async () => {
		linesNeeded = () => 4;
		drawPage(timeline());
		await tick();
		expect(more()).toBeNull();
		linesNeeded = () => 5;
		for (const callback of resizeCallbacks) callback();
		await tick();
		expect(more()).toBeVisible();
	});

	it('another story starts folded, and so does the first one on return', async () => {
		const go = drawPage(timeline());
		await tick();
		await fireEvent.click(more() as HTMLElement);
		await go(timeline({ id: 's2', title: 'Border talks' }));
		expect(screen.getByRole('button', { name: 'More on Border talks' })).toBeVisible();
		await go(timeline());
		expect(screen.getByRole('button', { name: 'More on Harbor talks' })).toBeVisible();
	});

	it('a refresh of the same story keeps it unfolded', async () => {
		const go = drawPage(timeline());
		await tick();
		await fireEvent.click(more() as HTMLElement);
		await go(timeline({ nowUpdatedAt: '2026-12-26T12:00:00.000Z' }));
		expect(less()).toBeVisible();
	});
});
