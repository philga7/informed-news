import { fireEvent, screen, within } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { renderOpen } from './openCards';
import StoryRail from './StoryRail.svelte';
import { readStoryRail, storyRailVisible, type RailCfpItem, type RailCfpStub, type StoryRail as Rail } from './storyRail';

const NOW = new Date('2026-12-20T18:00:00');
const empty: Rail = { seats: [], dates: [], sources: { groups: [], note: null }, related: [] };

const item = (index: number, extra: Partial<RailCfpItem> = {}): RailCfpItem => ({
	id: `c${index}`,
	roundupAt: new Date(2026, 11, 20, 12, 0 - index).toISOString(),
	title: `Headline ${index}`,
	url: `https://example.com/${index}`,
	sourceName: `site${index}.com`,
	...extra,
});

function draw(cfp: (RailCfpItem | RailCfpStub)[], extra: Partial<Rail> = {}) {
	return renderOpen(StoryRail, {
		props: { rail: { ...empty, cfp, ...extra }, entries: [], now: NOW, storyId: 's' },
	});
}

const heading = () => screen.queryByRole('heading', { name: /cfp about this story/i });

describe('CFP about this story (NEWS-489)', () => {
	it('shows 5 of 12 rows with a count, and Show all 12 toggles to every row and back', async () => {
		draw(Array.from({ length: 12 }, (_, i) => item(i)));
		const panel = screen.getByRole('region', { name: /cfp about this story/i });
		expect(within(panel).getAllByRole('listitem')).toHaveLength(5);
		expect(within(panel).getByText('5 of 12')).toBeVisible();
		const toggle = within(panel).getByRole('button', { name: 'Show all 12' });
		expect(toggle).toHaveAttribute('aria-expanded', 'false');
		expect(toggle).toHaveAttribute('aria-controls', 'rail-cfp-rows');
		await fireEvent.click(toggle);
		expect(within(panel).getAllByRole('listitem')).toHaveLength(12);
		expect(within(panel).getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
		expect(within(panel).queryByText('5 of 12')).not.toBeInTheDocument();
		await fireEvent.click(within(panel).getByRole('button', { name: 'Show fewer' }));
		expect(within(panel).getAllByRole('listitem')).toHaveLength(5);
		expect(within(panel).getByText('5 of 12')).toBeVisible();
	});

	it('starts closed on another story, and stays open on a new read of the same one (NEWS-496)', async () => {
		const cfp = Array.from({ length: 12 }, (_, i) => item(i));
		const view = draw(cfp);
		const rows = () =>
			within(screen.getByRole('region', { name: /cfp about this story/i })).getAllByRole('listitem').length;
		await fireEvent.click(screen.getByRole('button', { name: 'Show all 12' }));
		await view.rerender({ rail: { ...empty, cfp: [...cfp] }, storyId: 's' });
		expect(rows()).toBe(12);
		await view.rerender({ rail: { ...empty, cfp }, storyId: 'other' });
		expect(rows()).toBe(5);
		expect(screen.getByRole('button', { name: 'Show all 12' })).toBeVisible();
	});

	it('shows no count and no button for 5 or fewer', () => {
		draw([item(0), item(1)]);
		const panel = screen.getByRole('region', { name: /cfp about this story/i });
		expect(within(panel).getAllByRole('listitem')).toHaveLength(2);
		expect(within(panel).queryByRole('button')).not.toBeInTheDocument();
		expect(within(panel).queryByText(/ of /)).not.toBeInTheDocument();
	});

	it('draws time, headline and a source link that opens the url', () => {
		draw([item(0), item(1, { roundupAt: new Date(2026, 11, 17, 9, 5).toISOString() })]);
		expect(screen.getByText('Headline 0')).toBeVisible();
		const link = screen.getByRole('link', { name: /site0\.com/ });
		expect(link).toHaveAttribute('href', 'https://example.com/0');
		expect(link).toHaveTextContent('site0.com↗');
		expect(screen.getByText('12 PM')).toBeVisible();
		expect(screen.getByText('Thu 9:05 AM')).toBeVisible();
	});

	it('shows the plain source name when there is no http(s) url', () => {
		draw([item(0, { url: 'javascript:alert(1)' }), item(1, { url: null })]);
		expect(screen.queryByRole('link')).not.toBeInTheDocument();
		expect(screen.getByText('site0.com')).toBeVisible();
		expect(screen.getByText('site1.com')).toBeVisible();
	});

	it('keeps a removed item as its one-line stub', () => {
		draw([item(0), { id: 'gone', removed: { text: 'Removed on 2026-12-19: duplicate' } }, item(1)]);
		expect(screen.getByText('Removed on 2026-12-19: duplicate')).toBeVisible();
		expect(screen.getAllByRole('listitem')).toHaveLength(3);
	});

	it('leaves the panel out with an empty list', () => {
		draw([], { breaking: [{ id: 'b', occurredAt: '2026-11-18T10:00:00Z', headline: 'B', label: 'on_record', storyId: null, entryId: null }] });
		expect(heading()).not.toBeInTheDocument();
		expect(screen.queryByText(/no cfp/i)).not.toBeInTheDocument();
	});

	it('sits directly under Breaking', () => {
		draw([item(0)], { breaking: [{ id: 'b', occurredAt: '2026-11-18T10:00:00Z', headline: 'B', label: 'on_record', storyId: null, entryId: null }] });
		const order = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
		expect(order).toEqual(['BREAKING ABOUT THIS STORY', 'CFP ABOUT THIS STORY']);
	});
});

describe('reading the CFP part of the rail (NEWS-489)', () => {
	const base = { ok: true, ...empty };

	it('reads items and stubs, drops the unreadable, and defaults to none', () => {
		expect(readStoryRail(base)?.cfp).toEqual([]);
		const rail = readStoryRail({
			...base,
			cfp: [
				{ id: 'a', roundupAt: '2026-12-20T10:00:00Z', title: 'T', url: null, topic: 'x', sourceName: 'ap.com', status: null, storyId: 's' },
				{ id: 'b', removed: { text: 'Removed' } },
				{ id: 'c', roundupAt: 'soon', title: 'Bad time', url: null, sourceName: null },
				{ id: 'd', removed: true, text: 'home shape' },
			],
		});
		expect(rail?.cfp).toEqual([
			{ id: 'a', roundupAt: '2026-12-20T10:00:00Z', title: 'T', url: null, sourceName: 'ap.com' },
			{ id: 'b', removed: { text: 'Removed' } },
		]);
	});

	it('makes the rail visible on its own', () => {
		expect(storyRailVisible({ ...empty, cfp: [{ id: 'b', removed: { text: 'x' } }] }, [])).toBe(true);
		expect(storyRailVisible({ ...empty, cfp: [] }, [])).toBe(false);
	});
});
