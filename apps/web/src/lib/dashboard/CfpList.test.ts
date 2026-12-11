import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CfpList from './CfpList.svelte';

/** Wed 2 Dec 2026, 3 PM local. Every time below is built from local fields, so no zone matters. */
const NOW = new Date(2026, 11, 2, 15, 0, 0, 0);

function local(dayOffset: number, hour: number, minute = 0): string {
	return new Date(2026, 11, 2 + dayOffset, hour, minute, 0, 0).toISOString();
}

type Item = {
	id: string;
	roundupAt: string;
	title: string;
	url: string | null;
	topic: string | null;
	sourceName: string | null;
	status: 'working' | 'unconfirmed' | 'confirmed' | null;
};

function item(id: string, partial: Partial<Item> = {}): Item {
	return {
		id,
		roundupAt: local(0, 9),
		title: `Title ${id}`,
		url: null,
		topic: null,
		sourceName: null,
		status: null,
		...partial,
	};
}

type Cfp = {
	items: Item[];
	newCount: number;
	readUpTo: string | null;
	footer: { day: string; stillWorking: string | null; dropped: string | null } | null;
};

function cfp(partial: Partial<Cfp> = {}): Cfp {
	return { items: [], newCount: 0, readUpTo: null, footer: null, ...partial };
}

/** n items, newest first, one per minute back from 2 PM today. */
function many(n: number): Item[] {
	return Array.from({ length: n }, (_, i) => item(`i${i}`, { roundupAt: local(0, 14, 59 - i) }));
}

function renderList(value: Cfp, hasAccount = true) {
	return render(CfpList, { props: { cfp: value, hasAccount } });
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
	vi.setSystemTime(NOW);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('CfpList rows', () => {
	it('shows every field of a row with a source link', () => {
		renderList(
			cfp({
				items: [
					item('a', {
						roundupAt: local(0, 21),
						title: 'Headline',
						url: 'https://example.com/x',
						topic: 'Iran',
						sourceName: 'Reuters',
						status: 'working',
					}),
				],
			}),
		);
		const row = screen.getByRole('listitem');
		expect(within(row).getByText('9 PM')).toBeVisible();
		expect(within(row).getByText('Iran')).toBeVisible();
		expect(within(row).getByText('Headline')).toBeVisible();
		expect(within(row).getByText('working')).toBeVisible();
		const link = within(row).getByRole('link', { name: /Reuters/ });
		expect(link).toHaveAttribute('href', 'https://example.com/x');
		expect(link.textContent).toContain('↗');
	});

	it('leaves out each null field with no placeholder', () => {
		renderList(cfp({ items: [item('a', { title: 'Only title' })] }));
		const row = screen.getByRole('listitem');
		expect(row.textContent?.replace(/\s+/g, ' ').trim()).toBe('9 AM Only title');
		expect(within(row).queryByRole('link')).toBeNull();
	});

	it('draws each status in its own colour class', () => {
		renderList(
			cfp({
				items: [
					item('a', { status: 'working' }),
					item('b', { status: 'unconfirmed' }),
					item('c', { status: 'confirmed' }),
				],
			}),
		);
		expect(screen.getByText('working')).toHaveClass('status-working');
		expect(screen.getByText('unconfirmed')).toHaveClass('status-unconfirmed');
		expect(screen.getByText('confirmed')).toHaveClass('status-confirmed');
	});

	it('keeps the API order', () => {
		renderList(
			cfp({
				items: [
					item('a', { title: 'First', roundupAt: local(0, 8) }),
					item('b', { title: 'Second', roundupAt: local(0, 12) }),
				],
			}),
		);
		const titles = screen.getAllByRole('listitem').map((li) => li.textContent);
		expect(titles[0]).toContain('First');
		expect(titles[1]).toContain('Second');
	});

	it('plain source text with no url or a non-http url', () => {
		renderList(
			cfp({
				items: [
					item('a', { sourceName: 'NoUrl', title: 'A' }),
					item('b', { sourceName: 'Bad', title: 'B', url: 'javascript:alert(1)' }),
				],
			}),
		);
		expect(screen.queryByRole('link')).toBeNull();
		expect(screen.getByText('NoUrl')).toBeVisible();
		expect(screen.getByText('Bad')).toBeVisible();
		expect(screen.queryByText('↗')).toBeNull();
	});

	it('url with no source name makes the arrow the link, with an accessible name', () => {
		renderList(cfp({ items: [item('a', { url: 'http://example.com/y', title: 'Headline' })] }));
		const link = screen.getByRole('link');
		expect(link).toHaveAttribute('href', 'http://example.com/y');
		expect(link.textContent).toBe('↗');
		expect(link).toHaveAccessibleName(/\S/);
	});
});

describe('CfpList time labels', () => {
	it('labels today, another weekday and an old day', () => {
		renderList(
			cfp({
				items: [
					item('a', { roundupAt: local(0, 21, 5), title: 'T0' }),
					item('b', { roundupAt: local(-1, 21), title: 'T1' }),
					item('c', { roundupAt: local(-6, 0), title: 'T6' }),
					item('d', { roundupAt: local(-20, 21), title: 'T20' }),
				],
			}),
		);
		const rows = screen.getAllByRole('listitem');
		expect(rows[0].textContent).toContain('9:05 PM');
		expect(rows[1].textContent).toContain('Tue 9 PM');
		expect(rows[2].textContent).toContain('Thu 12 AM');
		expect(rows[3].textContent).toContain('Nov 12 9 PM');
	});

	it('seven days old uses the month and day', () => {
		renderList(cfp({ items: [item('a', { roundupAt: local(-7, 9) })] }));
		expect(screen.getByRole('listitem').textContent).toContain('Nov 25 9 AM');
	});
});

describe('CfpList heading', () => {
	it('says today when every row is from today, with +N', () => {
		renderList(cfp({ items: [item('a')], newCount: 11 }));
		expect(screen.getByRole('heading', { name: 'CFP · today, newest first · +11' })).toBeVisible();
	});

	it('drops +N when it is 0 and today when a row is older', () => {
		renderList(cfp({ items: [item('a'), item('b', { roundupAt: local(-1, 9) })] }));
		expect(screen.getByRole('heading', { name: 'CFP · newest first' })).toBeVisible();
	});

	it('says only newest first with no items', () => {
		renderList(cfp());
		expect(screen.getByRole('heading', { name: 'CFP · newest first' })).toBeVisible();
	});
});

describe('CfpList new rows and the read-up-to line', () => {
	const items = [
		item('a', { roundupAt: local(0, 14), title: 'A' }),
		item('b', { roundupAt: local(0, 13), title: 'B' }),
		item('c', { roundupAt: local(0, 12, 15), title: 'C' }),
		item('d', { roundupAt: local(0, 11), title: 'D' }),
	];

	it('marks rows after the place as new and draws the line between', () => {
		renderList(cfp({ items, newCount: 2, readUpTo: local(0, 12, 15) }));
		const rows = screen.getAllByRole('listitem');
		expect(rows[0]).toHaveAttribute('data-new', 'true');
		expect(rows[1]).toHaveAttribute('data-new', 'true');
		expect(rows[2]).not.toHaveAttribute('data-new');
		expect(rows[3]).not.toHaveAttribute('data-new');
		const line = screen.getByText('read up to 12:15 PM');
		expect(rows[1].compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(line.compareDocumentPosition(rows[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(
			screen.getByText(
				"New items first. The +2 clears once you've scrolled past the read-up-to line.",
			),
		).toBeVisible();
	});

	it('names a weekday on the line when the place is not today', () => {
		const older = [
			item('a', { roundupAt: local(0, 14), title: 'A' }),
			item('b', { roundupAt: local(-1, 12), title: 'B' }),
			item('c', { roundupAt: local(-1, 9), title: 'C' }),
		];
		renderList(cfp({ items: older, newCount: 2, readUpTo: local(-1, 9) }));
		expect(screen.getByText('read up to Tue 9:00 AM')).toBeVisible();
	});

	it('with an account and no place, all rows are new and there is no line', () => {
		renderList(cfp({ items, newCount: 4 }));
		for (const row of screen.getAllByRole('listitem')) expect(row).toHaveAttribute('data-new', 'true');
		expect(screen.queryByText(/read up to/)).toBeNull();
		expect(screen.queryByText(/New items first/)).toBeNull();
	});

	it('with no account nothing is new and there is no +N', () => {
		renderList(cfp({ items, newCount: 0 }), false);
		expect(screen.queryAllByRole('listitem').filter((r) => r.hasAttribute('data-new'))).toHaveLength(0);
		expect(screen.queryByText(/\+\d/)).toBeNull();
	});

	it('with nothing new there is no line', () => {
		renderList(cfp({ items, newCount: 0, readUpTo: local(0, 14) }));
		expect(screen.queryByText(/read up to/)).toBeNull();
	});
});

describe('CfpList show all', () => {
	it('shows 10 rows and a button when there are more', async () => {
		renderList(cfp({ items: many(14) }));
		expect(screen.getAllByRole('listitem')).toHaveLength(10);
		await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
		expect(screen.getAllByRole('listitem')).toHaveLength(14);
		await fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
		expect(screen.getAllByRole('listitem')).toHaveLength(10);
	});

	it('shows every new row and the first read row', () => {
		const list = many(30);
		renderList(cfp({ items: list, newCount: 15, readUpTo: list[15].roundupAt }));
		// 15 new rows + 1 read row.
		expect(screen.getAllByRole('listitem')).toHaveLength(16);
		expect(screen.getByRole('button', { name: 'Show all' })).toBeVisible();
	});

	it('has no button with 10 rows or fewer', () => {
		renderList(cfp({ items: many(10) }));
		expect(screen.queryByRole('button')).toBeNull();
	});
});

describe('CfpList footer and empty state', () => {
	it('shows both parts', () => {
		renderList(
			cfp({
				items: [item('a')],
				footer: { day: '2026-12-02', stillWorking: 'Iran talks', dropped: 'Rumour' },
			}),
		);
		expect(screen.getByText("Still working: Iran talks. Dropped, couldn't confirm: Rumour.")).toBeVisible();
	});

	it('leaves out a null part and does not double a full stop', () => {
		renderList(
			cfp({
				items: [item('a')],
				footer: { day: '2026-12-02', stillWorking: 'Iran talks.', dropped: null },
			}),
		);
		expect(screen.getByText('Still working: Iran talks.')).toBeVisible();
		cleanup();
		renderList(
			cfp({ items: [item('a')], footer: { day: '2026-12-02', stillWorking: null, dropped: 'Rumour' } }),
		);
		expect(screen.getByText("Dropped, couldn't confirm: Rumour.")).toBeVisible();
	});

	it('shows nothing for both null or a null footer', () => {
		renderList(
			cfp({ items: [item('a')], footer: { day: '2026-12-02', stillWorking: null, dropped: null } }),
		);
		expect(screen.queryByText(/Still working|Dropped/)).toBeNull();
		cleanup();
		renderList(cfp({ items: [item('a')] }));
		expect(screen.queryByText(/Still working|Dropped/)).toBeNull();
	});

	it('names the day when the footer is from an earlier day, without a zone shift', () => {
		renderList(
			cfp({
				items: [item('a')],
				footer: { day: '2026-12-01', stillWorking: 'X', dropped: null },
			}),
		);
		expect(screen.getByText('Tue · Still working: X.')).toBeVisible();
		cleanup();
		renderList(
			cfp({
				items: [item('a')],
				footer: { day: '2026-11-12', stillWorking: 'X', dropped: null },
			}),
		);
		expect(screen.getByText('Nov 12 · Still working: X.')).toBeVisible();
	});

	it('says nothing yet with no items and still shows the footer', () => {
		renderList(cfp({ footer: { day: '2026-12-02', stillWorking: 'X', dropped: null } }));
		expect(screen.getByText('nothing yet')).toBeVisible();
		expect(screen.getByText('Still working: X.')).toBeVisible();
	});
});

describe('CfpList clearing +N', () => {
	const rows = [
		item('a', { roundupAt: local(0, 14), title: 'A' }),
		item('b', { roundupAt: local(0, 13), title: 'B' }),
		item('c', { roundupAt: local(0, 12), title: 'C' }),
	];
	const read = rows[2].roundupAt;

	type FetchMock = ReturnType<typeof vi.fn>;

	function stubFetch(ok = true): FetchMock {
		const fn = vi.fn(async () => new Response('{}', { status: ok ? 200 : 500 }));
		vi.stubGlobal('fetch', fn);
		return fn;
	}

	/** jsdom has no layout. Fake the geometry the scroll check reads. */
	function layout(span: number, scrollTop: () => number, bottomOf: (index: number) => number) {
		const root = document.documentElement;
		Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => span + 800 });
		Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 800 });
		Object.defineProperty(root, 'scrollTop', { configurable: true, get: scrollTop });
		const lis = () => screen.getAllByRole('listitem');
		for (const [i, li] of lis().entries()) {
			li.getBoundingClientRect = () => ({ bottom: bottomOf(i) }) as DOMRect;
		}
		const line = document.querySelector('[data-cfp-line]');
		if (line) line.getBoundingClientRect = () => ({ bottom: bottomOf(1) }) as DOMRect;
	}

	async function userScrollTo(top: number, setTop: (v: number) => void) {
		await fireEvent.wheel(window);
		setTop(top);
		await fireEvent.scroll(window);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
	}

	afterEach(() => {
		const root = document.documentElement as unknown as Record<string, unknown>;
		delete root.scrollHeight;
		delete root.clientHeight;
		delete root.scrollTop;
	});

	it('sends nothing on load', async () => {
		const fetchMock = stubFetch();
		renderList(cfp({ items: rows, newCount: 2, readUpTo: read }));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1000);
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('writes readUpTo of the newest item after the reader scrolls past the line, then drops +N', async () => {
		const fetchMock = stubFetch();
		let top = 0;
		renderList(cfp({ items: rows, newCount: 2, readUpTo: read }));
		layout(5000, () => top, () => 300 - top);
		// Capture the starting edge with a programmatic-looking scroll event.
		await fireEvent.scroll(window);
		await userScrollTo(400, (v) => (top = v));
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('/api/cfp/read-marker');
		expect(init.method).toBe('PUT');
		expect(JSON.parse(init.body as string)).toEqual({ readUpTo: rows[0].roundupAt });
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(screen.queryByText(/\+2/)).toBeNull();
		expect(screen.queryByText(/New items first/)).toBeNull();
		// Marks and the line stay.
		expect(screen.getByText(/read up to/)).toBeVisible();
		expect(screen.getAllByRole('listitem')[0]).toHaveAttribute('data-new', 'true');
	});

	it('a scroll with no user gesture sends nothing', async () => {
		const fetchMock = stubFetch();
		let top = 0;
		renderList(cfp({ items: rows, newCount: 2, readUpTo: read }));
		layout(5000, () => top, () => 300 - top);
		await fireEvent.scroll(window);
		top = 400;
		await fireEvent.scroll(window);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('clears after 5 seconds on a page that cannot scroll', async () => {
		const fetchMock = stubFetch();
		const root = document.documentElement;
		Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => 800 });
		Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 800 });
		renderList(cfp({ items: rows, newCount: 3 }));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(4900);
		});
		expect(fetchMock).not.toHaveBeenCalled();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(200);
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const init = fetchMock.mock.calls[0][1] as RequestInit;
		expect(JSON.parse(init.body as string)).toEqual({ readUpTo: rows[0].roundupAt });
	});

	it('sends nothing with no account or nothing new', async () => {
		const fetchMock = stubFetch();
		const root = document.documentElement;
		Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => 800 });
		Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 800 });
		renderList(cfp({ items: rows, newCount: 3 }), false);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(6000);
		});
		expect(fetchMock).not.toHaveBeenCalled();
		cleanup();
		renderList(cfp({ items: rows, newCount: 0, readUpTo: rows[0].roundupAt }));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(6000);
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('a later scroll retries after a failed write', async () => {
		const fetchMock = stubFetch(false);
		let top = 0;
		renderList(cfp({ items: rows, newCount: 2, readUpTo: read }));
		layout(5000, () => top, () => 300 - top);
		await fireEvent.scroll(window);
		await userScrollTo(400, (v) => (top = v));
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(screen.getByRole('heading', { name: /\+2/ })).toBeVisible();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1500);
		});
		await userScrollTo(500, (v) => (top = v));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1500);
		});
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('keeps +N when the write fails', async () => {
		const fetchMock = stubFetch(false);
		const root = document.documentElement;
		Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => 800 });
		Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 800 });
		renderList(cfp({ items: rows, newCount: 3 }));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(5200);
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(screen.getByRole('heading', { name: /\+3/ })).toBeVisible();
	});
});

describe('the shorter CFP box on Home (NEWS-382)', () => {
	function renderCompact(value: Cfp) {
		return render(CfpList, { props: { cfp: value, hasAccount: true, compact: true } });
	}

	it('opens with 5 rows and Show all when nothing is new', () => {
		renderCompact(cfp({ items: many(12), readUpTo: local(0, 14, 59) }));
		expect(screen.getAllByRole('listitem')).toHaveLength(5);
		expect(screen.getByRole('button', { name: 'Show all' })).toBeVisible();
	});

	it('still shows every new row and the first read one, so the +N edge is on screen', () => {
		const items = many(12);
		renderCompact(cfp({ items, newCount: 7, readUpTo: items[7]?.roundupAt ?? null }));
		// 7 new rows, the read-up-to line and the first read row.
		expect(screen.getAllByText(/^Title i/)).toHaveLength(8);
		expect(screen.getByText(/^read up to/)).toBeVisible();
		expect(screen.getByRole('heading', { name: /\+7/ })).toBeVisible();
	});
});
