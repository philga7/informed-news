import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import TopicsHeatmap from './TopicsHeatmap.svelte';
import type { MyTopicsData, TopicState, TopicSummary } from './myTopics';
import { HEAT_STEPS } from './topicsHeatmap';

function summary(topicId: string, fields: Partial<TopicSummary> = {}): TopicSummary {
	return { topicId, name: topicId, level: 'core', shown: 0, filteredOut: 0, lastNewAt: null, keywords: [], ...fields };
}

const NOW = new Date('2026-12-12T15:00:00Z');

function data(fields: Partial<MyTopicsData> = {}): MyTopicsData {
	return {
		summaries: [
			summary('israel', { name: 'Israel politics', shown: 6, filteredOut: 41, keywords: ['Knesset', 'Eisenkot', 'Netanyahu', 'CEC', 'Lapid'] }),
			summary('iran', { name: 'Iran war', shown: 9, filteredOut: 63 }),
			summary('fed', { name: 'Fed & rates', level: 'watch', filteredOut: 12, lastNewAt: '2026-12-08T12:00:00Z' }),
		],
		states: new Map<string, TopicState>(),
		signedIn: true,
		canFollow: true,
		...fields,
	};
}

function tiles(): HTMLElement[] {
	return within(screen.getByRole('list', { name: 'Topics' })).getAllByRole('listitem');
}

afterEach(cleanup);

describe('TopicsHeatmap (NEWS-386)', () => {
	it('draws one tile per visible topic with its name and "N shown · M out", shaded by shown', () => {
		render(TopicsHeatmap, { props: { data: data(), loaded: true, now: NOW } });
		expect(screen.getByRole('heading', { name: /^Topics · (last )?2 days$/ })).toBeInTheDocument();
		const list = tiles();
		expect(list).toHaveLength(3);
		expect(list[0]?.textContent).toContain('Israel politics');
		expect(list[0]?.textContent).toContain('6 shown · 41 out');
		expect(list[0]?.dataset.heat).toBe('3');
		expect(list[1]?.dataset.heat).toBe('5');
		expect(list[2]?.dataset.heat).toBe('0');
		expect(list[0]?.style.background).not.toBe('');
		expect(HEAT_STEPS).toContain(list[0]?.dataset.bg);
	});

	it('links "All topics ›" to All topics and each tile to its topic page', () => {
		render(TopicsHeatmap, { props: { data: data(), loaded: true, now: NOW } });
		expect(screen.getByRole('link', { name: 'All topics ›' })).toHaveAttribute('href', '/shell/topics');
		expect(screen.getByRole('link', { name: 'Open Israel politics' })).toHaveAttribute('href', '/shell/topics/israel');
		expect(screen.getByRole('link', { name: 'Open Fed & rates' })).toHaveAttribute('href', '/shell/topics/fed');
	});

	it('leaves hidden topics out and puts followed topics first', () => {
		const states = new Map<string, TopicState>([
			['fed', 'follow'],
			['iran', 'hide'],
		]);
		const { container } = render(TopicsHeatmap, { props: { data: data({ states }), loaded: true, now: NOW } });
		expect(tiles().map((t) => t.querySelector('.name')?.textContent)).toEqual(['Fed & rates', 'Israel politics']);
		expect(container.textContent).not.toContain('Iran war');
	});

	it('opens one "why shown" line under the grid on a tap and closes it on a second tap', async () => {
		render(TopicsHeatmap, { props: { data: data(), loaded: true, now: NOW } });
		const israel = screen.getByRole('button', { name: /^Israel politics/ });
		expect(israel).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByTestId('topics-why')).toBeNull();

		await fireEvent.click(israel);
		expect(israel).toHaveAttribute('aria-expanded', 'true');
		const why = screen.getByTestId('topics-why');
		expect(why.textContent).toContain('Israel politics · 6 shown · 41 filtered out · why shown');
		// The same wording as My topics: level, up to four keywords.
		expect(why.textContent).toContain('Core · keywords Knesset, Eisenkot, Netanyahu, CEC');
		expect(why.textContent).not.toContain('Lapid');

		// Another tile swaps the line; only one is open.
		const fed = screen.getByRole('button', { name: /^Fed & rates/ });
		await fireEvent.click(fed);
		expect(israel).toHaveAttribute('aria-expanded', 'false');
		expect(screen.getByTestId('topics-why').textContent).toContain('Watch · nothing new since Tue');

		await fireEvent.click(fed);
		expect(fed).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByTestId('topics-why')).toBeNull();
	});

	it('announces the line politely and forgets an open tile whose topic drops out', async () => {
		const { rerender } = render(TopicsHeatmap, { props: { data: data(), loaded: true, now: NOW } });
		expect(screen.getByTestId('topics-why-live')).toHaveAttribute('aria-live', 'polite');
		await fireEvent.click(screen.getByRole('button', { name: /^Israel politics/ }));
		expect(screen.getByTestId('topics-why-live').textContent).toContain('Israel politics');

		const hidden = data({ states: new Map<string, TopicState>([['israel', 'hide']]) });
		await rerender({ data: hidden, loaded: true, now: NOW });
		expect(screen.queryByTestId('topics-why')).toBeNull();
		// Shown again later: it comes back closed.
		await rerender({ data: data(), loaded: true, now: NOW });
		expect(screen.getByRole('button', { name: /^Israel politics/ })).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByTestId('topics-why')).toBeNull();
	});

	it('says nothing new when no visible topic has shown an item in 2 days', () => {
		const quiet = data({ summaries: [summary('fed', { name: 'Fed & rates', filteredOut: 12 })] });
		render(TopicsHeatmap, { props: { data: quiet, loaded: true, now: NOW } });
		expect(screen.getByText('Nothing new: no topic shown an item in 2 days.')).toBeVisible();
		expect(screen.queryByRole('list', { name: 'Topics' })).toBeNull();
		expect(screen.getByRole('link', { name: 'All topics ›' })).toBeInTheDocument();
	});

	it('is quiet when the only topic with news is hidden', () => {
		const states = new Map<string, TopicState>([['iran', 'hide']]);
		const quiet = data({
			summaries: [summary('iran', { name: 'Iran war', shown: 9 }), summary('fed', { name: 'Fed & rates' })],
			states,
		});
		const { container } = render(TopicsHeatmap, { props: { data: quiet, loaded: true, now: NOW } });
		expect(screen.getByText('Nothing new: no topic shown an item in 2 days.')).toBeVisible();
		expect(container.textContent).not.toContain('Iran war');
	});

	it('says My topics could not be loaded when the read failed', () => {
		render(TopicsHeatmap, { props: { data: null, loaded: true, now: NOW } });
		expect(screen.getByText('My topics could not be loaded.')).toBeVisible();
		expect(screen.queryByRole('list', { name: 'Topics' })).toBeNull();
	});

	it('says My topics could not be loaded when the reader topic states are unknown, so hidden topics stay out', () => {
		const { container } = render(TopicsHeatmap, { props: { data: data({ canFollow: false, statesUnknown: true }), loaded: true, now: NOW } });
		expect(screen.getByText('My topics could not be loaded.')).toBeVisible();
		expect(container.textContent).not.toMatch(/Israel|Iran|Fed/);
	});

	it('shows tiles with no account (no states to read), as before', () => {
		render(TopicsHeatmap, { props: { data: data({ canFollow: false }), loaded: true, now: NOW } });
		expect(tiles()).toHaveLength(3);
	});

	it('draws neutral tiles with no names while it loads', () => {
		const { container } = render(TopicsHeatmap, { props: { data: null, loaded: false, now: NOW } });
		expect(container.querySelectorAll('[data-skeleton="tile"]').length).toBeGreaterThan(0);
		expect(container.textContent).not.toMatch(/Israel|Iran|Fed/);
		expect(screen.queryByText('My topics could not be loaded.')).toBeNull();
	});
});

describe('TopicsHeatmap tile names wrap at word boundaries (NEWS-398)', () => {
	it('puts each word of a name in its own unbreakable box, with the full name kept', () => {
		const one = data({ summaries: [summary('gov', { name: 'Government Shutdown', shown: 2 })] });
		const { container } = render(TopicsHeatmap, { props: { data: one, loaded: true, now: NOW } });
		const name = container.querySelector('.name') as HTMLElement;
		expect([...name.querySelectorAll('.word')].map((el) => el.textContent)).toEqual(['Government', 'Shutdown']);
		expect(name.getAttribute('title')).toBe('Government Shutdown');
		// The button's accessible name still reads the whole name (and the counts).
		expect(screen.getByRole('button', { name: /^Government Shutdown/ })).toBeInTheDocument();
	});

	it('never breaks inside a word: a word too long for the tile ends in an ellipsis', async () => {
		const { readFileSync } = await import('node:fs');
		const { dirname, join } = await import('node:path');
		const { fileURLToPath } = await import('node:url');
		const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'TopicsHeatmap.svelte'), 'utf8');
		const nameRule = css.match(/\n\t\.name \{[^}]*\}/)?.[0] ?? '';
		expect(nameRule).not.toMatch(/overflow-wrap:\s*anywhere/);
		const wordRule = css.match(/\n\t\.word \{[^}]*\}/)?.[0] ?? '';
		expect(wordRule).toMatch(/white-space:\s*nowrap/);
		expect(wordRule).toMatch(/text-overflow:\s*ellipsis/);
		expect(wordRule).toMatch(/overflow:\s*hidden/);
		expect(wordRule).toMatch(/max-width:\s*100%/);
	});
});
