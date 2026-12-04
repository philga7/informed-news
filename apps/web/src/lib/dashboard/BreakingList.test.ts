import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BreakingList, { isBreakingList, type BreakingItem } from './BreakingList.svelte';
import { ENTRY_LABELS, entryLabelChip } from './entryLabels';

/** Wed 2 Dec 2026, 3 PM local. Times are built from local fields, so no zone matters. */
const NOW = new Date(2026, 11, 2, 15, 0, 0, 0);

function local(dayOffset: number, hour: number, minute = 0): string {
	return new Date(2026, 11, 2 + dayOffset, hour, minute, 0, 0).toISOString();
}

function item(id: string, partial: Partial<BreakingItem> = {}): BreakingItem {
	return {
		id,
		occurredAt: local(0, 9),
		headline: `Headline ${id}`,
		label: 'reported',
		sourceName: null,
		via: null,
		url: null,
		storyId: null,
		entryId: null,
		private: false,
		...partial,
	};
}

function renderList(items: BreakingItem[]) {
	return render(BreakingList, { props: { breaking: items } });
}

function row(index = 0): HTMLElement {
	return screen.getAllByRole('listitem')[index];
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('BreakingList heading and empty state', () => {
	it('has the heading and says nothing yet with no items', () => {
		renderList([]);
		expect(screen.getByRole('heading', { name: 'Breaking · last 24 h' })).toBeVisible();
		expect(screen.getByText('nothing yet')).toBeVisible();
		expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
		expect(screen.queryByText(/Telegram/)).not.toBeInTheDocument();
	});
});

describe('BreakingList rows', () => {
	it('shows all fields of a row', () => {
		renderList([
			item('a', {
				occurredAt: local(0, 21),
				headline: 'Missile test',
				label: 'official',
				sourceName: 'Reuters',
				via: 'Grok Bot',
				url: 'https://example.com/x',
				storyId: 's1',
			}),
		]);
		const r = within(row());
		expect(r.getByText('9:00 PM')).toBeVisible();
		expect(r.getByRole('link', { name: 'Missile test' })).toHaveAttribute('href', '/shell/story/s1');
		expect(r.getByText('OFFICIAL')).toBeVisible();
		expect(r.getByRole('link', { name: 'Reuters' })).toHaveAttribute('href', 'https://example.com/x');
		expect(row().textContent).toContain('via Grok Bot');
		expect(r.queryByText('Private')).not.toBeInTheDocument();
	});

	it('keeps the order served and shows more than 10 items with no Show all', () => {
		const items = Array.from({ length: 12 }, (_, i) =>
			item(`i${i}`, { occurredAt: local(0, i % 2 === 0 ? 8 : 14, i) }),
		);
		renderList(items);
		const rows = screen.getAllByRole('listitem');
		expect(rows).toHaveLength(12);
		expect(rows.map((r) => within(r).getByText(/^Headline/).textContent?.trim())).toEqual(
			items.map((i) => i.headline),
		);
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
	});

	it('shows today as a clock time and another day with the weekday', () => {
		renderList([
			item('a', { occurredAt: local(0, 12) }),
			item('b', { occurredAt: local(-1, 21) }),
		]);
		expect(within(row(0)).getByText('12:00 PM')).toBeVisible();
		expect(within(row(1)).getByText('Tue 9:00 PM')).toBeVisible();
	});

	it('shows Private on a private row only', () => {
		renderList([item('a', { private: true }), item('b')]);
		expect(within(row(0)).getByText('Private')).toBeVisible();
		expect(within(row(1)).queryByText('Private')).not.toBeInTheDocument();
	});

	it.each(ENTRY_LABELS)('shows the chip for %s', (label) => {
		renderList([item('a', { label })]);
		const chip = entryLabelChip(label);
		const el = within(row()).getByText(chip.text);
		expect(el).toBeVisible();
		expect(el).toHaveAttribute('data-tone', chip.tone);
	});
});

describe('BreakingList headline links', () => {
	it('links to the story', () => {
		renderList([item('a', { storyId: 's1' })]);
		expect(screen.getByRole('link', { name: 'Headline a' })).toHaveAttribute('href', '/shell/story/s1');
	});

	it('adds the entry when set', () => {
		renderList([item('a', { storyId: 's1', entryId: 'e1' })]);
		expect(screen.getByRole('link', { name: 'Headline a' })).toHaveAttribute(
			'href',
			'/shell/story/s1?entry=e1',
		);
	});

	it('encodes ids', () => {
		renderList([item('a', { storyId: 'a/b c', entryId: 'x&y=z' })]);
		expect(screen.getByRole('link', { name: 'Headline a' })).toHaveAttribute(
			'href',
			'/shell/story/a%2Fb%20c?entry=x%26y%3Dz',
		);
	});

	it('is plain text with no story, even with an entry id', () => {
		renderList([item('a', { entryId: 'e1' })]);
		expect(screen.getByText('Headline a')).toBeVisible();
		expect(screen.queryByRole('link')).not.toBeInTheDocument();
	});
});

describe('BreakingList source', () => {
	it('shows source via, source only, via only, and neither', () => {
		renderList([
			item('a', { sourceName: 'Reuters', via: 'Grok Bot' }),
			item('b', { sourceName: 'Reuters' }),
			item('c', { via: 'Grok Bot' }),
			item('d'),
		]);
		const text = (i: number) => row(i).querySelector('[data-source]')?.textContent?.trim();
		expect(text(0)).toBe('Reuters via Grok Bot');
		expect(text(1)).toBe('Reuters');
		expect(text(2)).toBe('via Grok Bot');
		expect(row(3).querySelector('[data-source]')).toBeNull();
		expect(row(3).textContent).not.toMatch(/via/);
	});

	it('links only the source name, with and without a story', () => {
		renderList([
			item('a', { sourceName: 'Reuters', via: 'Grok Bot', url: 'http://example.com/a', storyId: 's1' }),
			item('b', { sourceName: 'AP', url: 'https://example.com/b' }),
		]);
		const link = within(row(0)).getByRole('link', { name: 'Reuters' });
		expect(link).toHaveAttribute('href', 'http://example.com/a');
		expect(link.textContent).toBe('Reuters');
		expect(within(row(0)).queryByText('↗')).not.toBeInTheDocument();
		expect(within(row(1)).getByRole('link', { name: 'AP' })).toHaveAttribute('href', 'https://example.com/b');
	});

	it('uses an arrow link with a name when there is a url and no source name', () => {
		renderList([item('a', { via: 'Grok Bot', url: 'https://example.com/x' })]);
		const link = within(row()).getByRole('link', { name: 'Open source' });
		expect(link).toHaveAttribute('href', 'https://example.com/x');
		expect(link.textContent).toBe('↗');
		expect(row().textContent).toContain('via Grok Bot');
	});

	it('does not link a non-http url', () => {
		renderList([
			item('a', { sourceName: 'Reuters', url: 'javascript:alert(1)' }),
			item('b', { url: 'ftp://example.com/x' }),
		]);
		expect(screen.queryByRole('link')).not.toBeInTheDocument();
		expect(within(row(0)).getByText('Reuters')).toBeVisible();
	});

	it('opens a source link as CFP does (no target attribute)', () => {
		renderList([item('a', { sourceName: 'Reuters', url: 'https://example.com/x' })]);
		expect(within(row()).getByRole('link', { name: 'Reuters' })).not.toHaveAttribute('target');
	});
});

describe('isBreakingList', () => {
	it('accepts a list and rejects bad shapes', () => {
		expect(isBreakingList([])).toBe(true);
		expect(isBreakingList([item('a')])).toBe(true);
		expect(isBreakingList(undefined)).toBe(false);
		expect(isBreakingList({})).toBe(false);
		expect(isBreakingList([{ title: 'Missile test headline' }])).toBe(false);
		expect(isBreakingList([item('a', { label: 'nope' as never })])).toBe(false);
		expect(isBreakingList([item('a', { occurredAt: 'not a date' })])).toBe(false);
		expect(isBreakingList([item('a', { private: 'no' as never })])).toBe(false);
		expect(isBreakingList([item('a', { url: 5 as never })])).toBe(false);
		expect(isBreakingList([{ ...item('a'), storyId: undefined }])).toBe(false);
	});
});

describe('operator removal mark (NEWS-338)', () => {
	it('shows the server line above a removed item, and nothing on a live one', () => {
		renderList([
			item('gone', { headline: 'Gone item', removed: { text: 'Removed on 2026-12-02: wrong story' } } as never),
			item('live', { headline: 'Live item' }),
		]);
		const mark = screen.getByText('Removed on 2026-12-02: wrong story');
		const headline = screen.getByText('Gone item');
		expect(mark.compareDocumentPosition(headline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(row(0)).toContainElement(mark);
		expect(row(1).textContent).not.toContain('Removed on');
	});
});

describe('Telegram note (NEWS-333)', () => {
	const NOTE = 'Telegram pings open the story at the new entry';

	it('shows the note when Breaking has items', () => {
		renderList([item('a')]);
		expect(screen.getByText(NOTE)).toBeVisible();
	});

	it('leaves the note off an empty block', () => {
		renderList([]);
		expect(screen.queryByText(NOTE)).toBeNull();
	});
});
