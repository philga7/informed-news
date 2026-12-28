import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { etDateOf } from '$lib/morning/morningModel';
import { goToRows, parseSearchAnswer, searchRows, storyMeta, type SearchAnswer } from './searchClient';
import ShellHeader from './ShellHeader.svelte';

const goto = vi.fn(async () => {});
vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: (...args: unknown[]) => goto(...(args as [])),
}));

const NOW = new Date('2026-12-12T15:00:00.000Z');
const ANSWER = {
	ok: true,
	q: 'iran',
	stories: [
		{
			id: 's1',
			title: 'Iran-US-Israel war and hostilities',
			status: 'active',
			role: 'hub',
			hubTitle: null,
			newCount: 1,
			latestEntryAt: '2026-12-12T02:00:00.000Z',
			latestEntryPrecision: 'time',
		},
		{
			id: 's2',
			title: 'US strike decision on Iran',
			status: 'developing',
			role: 'branch',
			hubTitle: 'Iran-US-Israel war and hostilities',
			newCount: 0,
			latestEntryAt: '2026-12-11T12:00:00.000Z',
			latestEntryPrecision: 'time',
		},
	],
	updates: [] as unknown[],
	topics: [{ topicId: 'iran-war', name: 'Iran war', shown: 9 }],
	sources: [{ name: 'Iran International', citations: 3 }],
};

const UPDATE = { kind: 'entry', label: 'Update', id: 'e 1', title: 'Talks stall', at: '2026-12-12T02:00:00.000Z', precision: 'time', storyId: 's1', entryId: 'e 1', url: null };
const CFP = { ...UPDATE, kind: 'cfp_item', label: 'CFP', id: 'c1', title: 'Iran warns', storyId: null, entryId: null, url: 'https://cnn.com/iran' };

let restore: (() => void) | null = null;
let calls: { url: string; method: string }[] = [];

function serve(handler: (url: string) => Response = () => jsonResponse(200, ANSWER)) {
	const mock = installBriefFetchMock(({ url }) => handler(url));
	restore = mock.restore;
	calls = mock.calls;
}

const searches = () => calls.filter((call) => call.url.startsWith('/api/search'));

beforeEach(() => {
	vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
	goto.mockClear();
});

afterEach(() => {
	cleanup();
	restore?.();
	restore = null;
	vi.useRealTimers();
	vi.restoreAllMocks();
});

async function flush() {
	for (let i = 0; i < 5; i += 1) {
		await Promise.resolve();
		await tick();
	}
}

function key(init: KeyboardEventInit, target: EventTarget = window) {
	const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
	target.dispatchEvent(event);
	return event;
}

const box = () => screen.getByRole('combobox', { name: 'Search stories, topics, sources' });
const dialog = () => screen.queryByRole('dialog', { name: 'Search' });

async function typeQuery(text: string) {
	await fireEvent.input(box(), { target: { value: text } });
	await vi.advanceTimersByTimeAsync(150);
	await flush();
}

describe('searchClient (NEWS-387)', () => {
	it('builds Go to with the four pages and today\'s four Morning pages in ET, with no read', () => {
		// 03:30 UTC on Dec 13 is still Dec 12 in New York.
		const late = new Date('2026-12-13T03:30:00.000Z');
		const rows = goToRows(late);
		expect(rows.map((row) => row.title)).toEqual([
			'Home',
			'Stories',
			'Topics',
			'Sources',
			'BLUF · Sat Dec 12',
			'Weather · Sat Dec 12',
			'Market brief · Sat Dec 12',
			'OSINT brief · Sat Dec 12',
		]);
		expect(rows[5].href).toBe(`/shell/morning/weather/${etDateOf(late)}`);
		expect(rows[5].href).toBe('/shell/morning/weather/2026-12-12');
	});

	it('draws rows as the CmdK artboard: status and age, +N new, N shown, N citations', () => {
		const answer = parseSearchAnswer(ANSWER) as SearchAnswer;
		const rows = searchRows('iran', answer, NOW);
		expect(rows.map((row) => [row.group, row.title, row.extra, row.meta, row.href])).toEqual([
			['stories', 'Iran-US-Israel war and hostilities', '+1 new', 'Active · 13 h ago', '/shell/story/s1'],
			['stories', 'US strike decision on Iran', null, 'Branch · 1 d ago', '/shell/story/s2'],
			['topics', 'Iran war', null, 'Topic · 9 shown', '/shell/topics/iran-war'],
			['sources', 'Iran International', null, 'Outlet · 3 citations', '/shell/sources?open=Iran%20International'],
		]);
		expect(storyMeta({ ...ANSWER.stories[0], latestEntryPrecision: 'day', latestEntryAt: '2026-12-10T00:00:00.000Z' }, NOW)).toBe(
			'Active · Thu Dec 10',
		);
		expect(storyMeta({ ...ANSWER.stories[0], latestEntryAt: null }, NOW)).toBe('Active');
	});

	it('refuses an answer that is not the search shape', () => {
		expect(parseSearchAnswer({ ok: false })).toBeNull();
		expect(parseSearchAnswer({ ...ANSWER, stories: [{ id: 1 }] })).toBeNull();
		expect(parseSearchAnswer({ ...ANSWER, topics: [{ topicId: 't', name: 'T', shown: -1 }] })).toBeNull();
	});
});

describe('Updates in search (NEWS-533)', () => {
	it('draws each update with its label and age, opening its entry, its story or its source', () => {
		const filing = { ...UPDATE, kind: 'filing', label: 'Filing', entryId: null, precision: 'day' };
		const answer = parseSearchAnswer({ ...ANSWER, updates: [UPDATE, filing, CFP] }) as SearchAnswer;
		const rows = searchRows('iran', answer, NOW);
		expect(rows.map((row) => row.group)).toEqual(['stories', 'stories', 'updates', 'updates', 'updates', 'topics', 'sources']);
		expect(rows.slice(2, 5).map((row) => [row.title, row.meta, row.href, row.external])).toEqual([
			['Talks stall', 'Update · 13 h ago', '/shell/story/s1?entry=e%201', undefined],
			// A kind the shell has never heard of needs no change here.
			['Talks stall', 'Filing · Sat Dec 12', '/shell/story/s1', undefined],
			['Iran warns', 'CFP · 13 h ago ↗', 'https://cnn.com/iran', true],
		]);
	});

	it('reads an older server with no updates, and leaves out only an update that opens nowhere or runs a script', () => {
		const { updates: _updates, ...older } = ANSWER;
		expect(parseSearchAnswer(older)?.updates).toEqual([]);
		for (const url of [null, 'javascript:alert(1)', 'https://[bad/x']) {
			const answer = parseSearchAnswer({ ...ANSWER, updates: [{ ...CFP, url }, UPDATE] });
			expect(answer?.updates).toEqual([UPDATE]);
			expect(answer?.stories).toEqual(ANSWER.stories);
		}
	});

	it('Enter opens an update on the page, and another site in a new tab with search left open', async () => {
		serve(() => jsonResponse(200, { ...ANSWER, stories: [], updates: [CFP, UPDATE] }));
		const opened = vi.spyOn(window, 'open').mockImplementation(() => null);
		render(ShellHeader, { props: { signedIn: true } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		await typeQuery('iran');
		expect(screen.getByText('Updates')).toBeInTheDocument();
		const cfp = screen.getByRole('option', { name: /Iran warns/ });
		expect(cfp).toHaveAttribute('target', '_blank');
		expect(cfp).toHaveAttribute('rel', 'noopener noreferrer');
		// A click is left to the link itself.
		expect(await fireEvent.click(cfp)).toBe(true);
		expect(box()).toHaveFocus();
		await fireEvent.keyDown(box(), { key: 'Enter' });
		expect(opened).toHaveBeenCalledWith('https://cnn.com/iran', '_blank', 'noopener,noreferrer');
		expect(goto).not.toHaveBeenCalled();
		expect(dialog()).not.toBeNull();
		await fireEvent.keyDown(box(), { key: 'ArrowDown' });
		await fireEvent.keyDown(box(), { key: 'Enter' });
		expect(goto).toHaveBeenCalledWith('/shell/story/s1?entry=e%201');
		expect(dialog()).toBeNull();
	});
});

describe('Cmd-K search overlay (NEWS-387)', () => {
	it('opens on ⌘K and Ctrl-K when signed in, and not at all signed out', async () => {
		serve();
		const { rerender } = render(ShellHeader, { props: { signedIn: false } });
		const plain = key({ key: 'k', ctrlKey: true });
		await tick();
		expect(dialog()).toBeNull();
		expect(plain.defaultPrevented).toBe(false);
		expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();

		await rerender({ signedIn: true });
		const ctrl = key({ key: 'k', ctrlKey: true });
		await tick();
		expect(ctrl.defaultPrevented).toBe(true);
		expect(dialog()).not.toBeNull();
		expect(box()).toHaveFocus();
		key({ key: 'Escape' }, box());
		await tick();
		expect(dialog()).toBeNull();

		// Off a Mac, ⌘ is not the chord; a layout whose K key types another letter still works.
		const meta = key({ key: 'k', metaKey: true });
		await tick();
		expect(meta.defaultPrevented).toBe(false);
		expect(dialog()).toBeNull();
		key({ key: 'л', code: 'KeyK', ctrlKey: true });
		await tick();
		expect(dialog()).not.toBeNull();
	});

	it('on a Mac opens on ⌘K and leaves Ctrl-K to the text field', async () => {
		vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
		serve();
		render(ShellHeader, { props: { signedIn: true } });
		await tick();
		const ctrl = key({ key: 'k', ctrlKey: true });
		await tick();
		expect(ctrl.defaultPrevented).toBe(false);
		expect(dialog()).toBeNull();
		key({ key: 'K', metaKey: true });
		await tick();
		expect(dialog()).not.toBeNull();
		expect(screen.getByRole('button', { name: 'Search' })).toHaveTextContent('⌘K');
	});

	it('drops a late answer for an older query, and Enter waits for the typed one', async () => {
		const pending: Record<string, (r: Response) => void> = {};
		const mock = installBriefFetchMock(({ url }) =>
			new Promise<Response>((resolve) => {
				pending[url] = resolve;
			}),
		);
		restore = mock.restore;
		render(ShellHeader, { props: { signedIn: true } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		await fireEvent.input(box(), { target: { value: 'iran' } });
		await vi.advanceTimersByTimeAsync(150);
		await fireEvent.input(box(), { target: { value: 'qatar' } });
		await vi.advanceTimersByTimeAsync(150);
		pending['/api/search?q=qatar'](jsonResponse(200, { ok: true, q: 'qatar', stories: [], topics: [], sources: [] }));
		await flush();
		pending['/api/search?q=iran'](jsonResponse(200, ANSWER));
		await flush();
		expect(screen.queryByRole('option', { name: /Iran-US-Israel/ })).toBeNull();
		expect(screen.getByText('No matches for “qatar”')).toBeInTheDocument();

		// Rows of an answered query stay drawn while the next one is read, but Enter does not open them.
		await fireEvent.input(box(), { target: { value: 'iran' } });
		await vi.advanceTimersByTimeAsync(150);
		pending['/api/search?q=iran'](jsonResponse(200, ANSWER));
		await flush();
		expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
		await fireEvent.input(box(), { target: { value: 'iranx' } });
		await fireEvent.keyDown(box(), { key: 'Enter' });
		expect(goto).not.toHaveBeenCalled();
		expect(dialog()).not.toBeNull();
	});

	it('leaves other keys alone, in a text field and out of one', async () => {
		serve();
		render(ShellHeader, { props: { signedIn: true } });
		const field = document.createElement('input');
		document.body.append(field);
		field.focus();
		for (const init of [{ key: 'k' }, { key: '/' }, { key: 's', ctrlKey: true }, { key: 'k', ctrlKey: true, shiftKey: true }]) {
			const event = key(init, field);
			expect(event.defaultPrevented).toBe(false);
		}
		await tick();
		expect(dialog()).toBeNull();
		field.remove();
	});

	it('the header Search button opens it; Esc closes and focus returns to the button', async () => {
		serve();
		render(ShellHeader, { props: { signedIn: true } });
		const button = screen.getByRole('button', { name: 'Search' });
		button.focus();
		await fireEvent.click(button);
		expect(dialog()).toHaveAttribute('aria-modal', 'true');
		expect(button).toHaveAttribute('aria-expanded', 'true');
		expect(box()).toHaveFocus();
		await fireEvent.keyDown(box(), { key: 'Escape' });
		expect(dialog()).toBeNull();
		expect(button).toHaveFocus();
	});

	it('an empty box shows Go to only, with no read', async () => {
		serve();
		render(ShellHeader, { props: { signedIn: true } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		const list = screen.getByRole('listbox');
		expect(within(list).getAllByRole('group')).toHaveLength(1);
		expect(screen.getByText('Go to')).toBeInTheDocument();
		expect(within(list).getAllByRole('option')).toHaveLength(8);
		expect(within(list).getByRole('option', { name: /Weather · Sat Dec 12/ })).toHaveAttribute(
			'href',
			'/shell/morning/weather/2026-12-12',
		);
		await vi.advanceTimersByTimeAsync(500);
		expect(searches()).toHaveLength(0);
	});

	it('waits 150 ms after typing, then reads once, and draws Stories, Topics, Sources', async () => {
		serve();
		render(ShellHeader, { props: { signedIn: true } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		await fireEvent.input(box(), { target: { value: 'ir' } });
		await vi.advanceTimersByTimeAsync(100);
		await fireEvent.input(box(), { target: { value: 'iran' } });
		await vi.advanceTimersByTimeAsync(149);
		expect(searches()).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(1);
		await flush();
		expect(searches().map((call) => call.url)).toEqual(['/api/search?q=iran']);
		// Search only reads: no read place, +N or follow state is written.
		expect(calls.every((call) => call.method === 'GET')).toBe(true);
		const groups = screen.getAllByRole('group').map((group) => group.getAttribute('aria-labelledby'));
		expect(groups).toEqual(['search-group-stories', 'search-group-topics', 'search-group-sources']);
		expect(screen.getByRole('option', { name: /Iran-US-Israel war/ })).toHaveTextContent('+1 new');
		expect(screen.getByRole('option', { name: /Iran war/ })).toHaveTextContent('Topic · 9 shown');
		expect(screen.getByText('4 results')).toBeInTheDocument();
	});

	it('↑ ↓ move across the groups, Enter opens, ⌘/Ctrl-Enter opens a new tab', async () => {
		serve();
		const opened = vi.spyOn(window, 'open').mockImplementation(() => null);
		render(ShellHeader, { props: { signedIn: true } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		await typeQuery('iran');
		const options = screen.getAllByRole('option');
		expect(box()).toHaveAttribute('aria-activedescendant', options[0].id);
		expect(options[0]).toHaveAttribute('aria-selected', 'true');
		await fireEvent.keyDown(box(), { key: 'ArrowDown' });
		await fireEvent.keyDown(box(), { key: 'ArrowDown' });
		expect(box()).toHaveAttribute('aria-activedescendant', options[2].id);
		expect(options[2]).toHaveTextContent('Iran war');
		await fireEvent.keyDown(box(), { key: 'ArrowUp' });
		await fireEvent.keyDown(box(), { key: 'ArrowUp' });
		await fireEvent.keyDown(box(), { key: 'ArrowUp' });
		// Up from the first row wraps to the last.
		expect(box()).toHaveAttribute('aria-activedescendant', options[3].id);

		await fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true });
		expect(opened).toHaveBeenCalledWith('/shell/sources?open=Iran%20International', '_blank', 'noopener');
		expect(dialog()).not.toBeNull();
		await fireEvent.keyDown(box(), { key: 'Enter', metaKey: true });
		expect(opened).toHaveBeenCalledTimes(2);

		await fireEvent.keyDown(box(), { key: 'ArrowDown' });
		await fireEvent.keyDown(box(), { key: 'Enter' });
		expect(goto).toHaveBeenCalledWith('/shell/story/s1');
		expect(dialog()).toBeNull();
	});

	it('keeps Tab inside the dialog', async () => {
		serve();
		render(ShellHeader, { props: { signedIn: true } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		await fireEvent.keyDown(box(), { key: 'Tab' });
		expect(dialog()?.contains(document.activeElement)).toBe(true);
		await fireEvent.keyDown(document.activeElement as Element, { key: 'Tab', shiftKey: true });
		expect(dialog()?.contains(document.activeElement)).toBe(true);
	});

	it('says No matches for “q” when nothing matches', async () => {
		serve(() => jsonResponse(200, { ok: true, q: 'zzq', stories: [], topics: [], sources: [] }));
		render(ShellHeader, { props: { signedIn: true } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		await typeQuery('zzq');
		expect(screen.getByText('No matches for “zzq”')).toBeInTheDocument();
		expect(screen.queryAllByRole('option')).toHaveLength(0);
	});

	it('says Search failed. Try again. when the read fails', async () => {
		serve(() => jsonResponse(503, { ok: false }));
		render(ShellHeader, { props: { signedIn: true } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		await typeQuery('iran');
		expect(screen.getByText('Search failed. Try again.')).toBeInTheDocument();
		expect(screen.queryAllByRole('option')).toHaveLength(0);
		// Go to needs no read, so its matching pages stay.
		await fireEvent.input(box(), { target: { value: 'sources' } });
		await vi.advanceTimersByTimeAsync(150);
		await flush();
		expect(screen.getByText('Search failed. Try again.')).toBeInTheDocument();
		expect(screen.getAllByRole('option').map((o) => o.getAttribute('href'))).toEqual(['/shell/sources']);
	});

	it('Go to keeps the pages whose name matches the query', async () => {
		serve(() => jsonResponse(200, { ok: true, q: 'weather', stories: [], topics: [], sources: [] }));
		render(ShellHeader, { props: { signedIn: true } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		await typeQuery('weather');
		const options = screen.getAllByRole('option');
		expect(options).toHaveLength(1);
		expect(options[0]).toHaveTextContent('Weather · Sat Dec 12 Morning page');
		// By name, not by the "Page" label; "morning" finds the four Morning pages.
		expect(searchRows('page', { stories: [], updates: [], topics: [], sources: [] }, NOW)).toEqual([]);
		expect(searchRows('ing', { stories: [], updates: [], topics: [], sources: [] }, NOW)).toEqual([]);
		expect(searchRows('morning', { stories: [], updates: [], topics: [], sources: [] }, NOW).map((row) => row.key)).toEqual([
			'morning:bluf',
			'morning:weather',
			'morning:market',
			'morning:osint',
		]);
	});

	it('fades in 150 ms or less, and not at all under reduced motion; a phone gets the sheet and 52px rows', () => {
		const source = readFileSync(join(import.meta.dirname, 'SearchPalette.svelte'), 'utf8');
		const fade = /animation:\s*search-fade\s+(\d+)ms/.exec(source);
		expect(Number(fade?.[1])).toBeLessThanOrEqual(150);
		expect(source).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.search-backdrop\s*\{\s*animation:\s*none/);
		const phone = source.slice(source.indexOf('@media (max-width: 39.99rem)'));
		expect(phone).toMatch(/\.res\s*\{[^}]*min-height:\s*52px/);
		expect(phone).toMatch(/\.close\s*\{[^}]*min-height:\s*44px/);
		const header = readFileSync(join(import.meta.dirname, 'ShellHeader.svelte'), 'utf8');
		const headerPhone = header.slice(header.indexOf('@media (max-width: 39.99rem)'));
		expect(headerPhone).toMatch(/\.search-btn\s*\{[^}]*min-height:\s*44px/);
	});
});
