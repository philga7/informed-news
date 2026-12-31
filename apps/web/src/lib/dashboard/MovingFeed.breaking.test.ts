import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isBreakingList, type BreakingItem } from './breakingItem';
import MovingFeed from './MovingFeed.svelte';
import { ENTRY_LABELS, entryLabelChip } from './entryLabels';

/**
 * The Breaking rows of the "What's moving" feed (NEWS-383): the Breaking block's rules, carried over
 * from BreakingList (NEWS-323, NEWS-338).
 */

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
	return render(MovingFeed, { props: { breaking: items, developing: [] } });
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

describe('feed heading and empty state', () => {
	it('has the heading and says nothing yet with no items', () => {
		renderList([]);
		expect(screen.getByRole('heading', { name: "What's moving" })).toBeVisible();
		expect(screen.getByText('nothing yet')).toBeVisible();
		expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
		expect(screen.queryByText(/Telegram/)).not.toBeInTheDocument();
	});
});

describe('feed Breaking rows', () => {
	it('shows all fields of a row', () => {
		renderList([
			item('a', {
				// 9 PM would be after now (3 PM), so the feed would leave it out until then.
				occurredAt: local(0, 13),
				headline: 'Missile test',
				label: 'official',
				sourceName: 'Reuters',
				via: 'Grok Bot',
				url: 'https://example.com/x',
				storyId: 's1',
			}),
		]);
		const r = within(row());
		expect(r.getByText('1:00 PM')).toBeVisible();
		expect(r.getByText('2 h ago')).toBeVisible();
		expect(r.getByRole('link', { name: 'Missile test' })).toHaveAttribute('href', '/shell/story/s1');
		expect(r.getByText('OFFICIAL')).toBeVisible();
		expect(r.getByRole('link', { name: 'Reuters' })).toHaveAttribute('href', 'https://example.com/x');
		expect(row().textContent).toContain('via Grok Bot');
		expect(r.queryByText('Private')).not.toBeInTheDocument();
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

describe('feed Breaking label explainer (NEWS-461)', () => {
	it('counts a linked second report as a source (NEWS-553)', async () => {
		renderList([item('a', { label: 'working', sourceName: 'Reuters', url: 'https://r.example/a', via: 'Also reported by AP', viaUrl: 'https://ap.example/1' })]);
		await fireEvent.click(within(row()).getByRole('button', { name: /WORKING/ }));
		expect(within(row()).getByText('This update: 2 sources.')).toBeVisible();
	});

	it('opens the same explainer from the chip, counting the one source', async () => {
		renderList([item('a', { label: 'working', sourceName: 'Reuters', url: 'https://r.example/a' })]);
		await fireEvent.click(within(row()).getByRole('button', { name: /WORKING/ }));
		expect(within(row()).getByText('This update: 1 source.')).toBeVisible();
		expect(within(row()).getByRole('link', { name: /How labels are set/ })).toHaveAttribute(
			'href',
			'/how-it-works#label-working',
		);
	});

	// NEWS-469: the count matches what the row shows, not just any url field.
	it('counts no source when the row shows none (no name, url not a web address)', async () => {
		renderList([item('a', { label: 'working', url: 't.me/somechannel/1' })]);
		expect(row().querySelector('[data-source]')).toBeNull();
		await fireEvent.click(within(row()).getByRole('button', { name: /WORKING/ }));
		expect(within(row()).queryByText(/This update:/)).not.toBeInTheDocument();
	});

	it('counts no source for a "via" alone: it names the channel, not a source', async () => {
		renderList([item('a', { label: 'working', via: 'CFP' })]);
		expect(within(row()).getByText('via CFP')).toBeVisible();
		await fireEvent.click(within(row()).getByRole('button', { name: /WORKING/ }));
		expect(within(row()).queryByText(/This update:/)).not.toBeInTheDocument();
	});

	it('counts one source for a web link with no name', async () => {
		renderList([item('a', { label: 'working', url: 'https://r.example/a' })]);
		await fireEvent.click(within(row()).getByRole('button', { name: /WORKING/ }));
		expect(within(row()).getByText('This update: 1 source.')).toBeVisible();
	});

	it('counts one source for a name with a url that is not a web address', async () => {
		renderList([item('a', { label: 'working', sourceName: 'Reuters', url: 'not a url' })]);
		await fireEvent.click(within(row()).getByRole('button', { name: /WORKING/ }));
		expect(within(row()).getByText('This update: 1 source.')).toBeVisible();
	});
});

describe('feed Breaking headline links', () => {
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

describe('feed Breaking source', () => {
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

	it('links a second report beside the source and counts it, and marks an item only the admin gets (NEWS-552, NEWS-553)', () => {
		const via = 'Also reported by AP';
		renderList([
			item('a', { sourceName: 'Reuters', url: 'https://r.example/a', via, viaUrl: 'https://ap.example/1', adminOnly: true }),
			item('b', { sourceName: 'AP', via, viaUrl: 'javascript:alert(1)' }),
		]);
		expect(within(row(0)).getByRole('link', { name: 'Reuters' })).toHaveAttribute('href', 'https://r.example/a');
		expect(within(row(0)).getByRole('link', { name: via })).toHaveAttribute('href', 'https://ap.example/1');
		expect(row(0).textContent).not.toMatch(/\bvia\b/);
		expect(within(row(0)).getByText('Only you')).toBeVisible();
		expect(within(row(1)).queryByRole('link')).not.toBeInTheDocument();
		expect(within(row(1)).queryByText('Only you')).not.toBeInTheDocument();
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
