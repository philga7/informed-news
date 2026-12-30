import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import MorningCards from './MorningCards.svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
}));

// Thursday 26 Nov on the local clock in every zone from UTC-12 to UTC+13 (NEWS-319).
const NOW = new Date('2026-11-26T10:00:00.000Z');

type MorningItem = {
	id: string;
	postedAt: string;
	body: string;
	link: string | null;
	data: unknown;
};

type Morning = {
	bluf: MorningItem | null;
	weather: MorningItem | null;
	market: MorningItem | null;
	osint: MorningItem | null;
};

function localNoon(dayOffset: number): string {
	const now = new Date();
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, 12, 0, 0, 0).toISOString();
}

/** Short weekday of a local calendar day, as the latest-on-file line specifies. */
function localWeekday(dayOffset: number): string {
	const now = new Date();
	const local = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, 12, 0, 0, 0);
	return local.toLocaleDateString(undefined, { weekday: 'short' });
}

/** Short weekday of a date-only string, pinned to the UTC calendar date. */
function utcWeekday(day: string): string {
	return new Date(`${day}T00:00:00.000Z`).toLocaleDateString(undefined, {
		weekday: 'short',
		timeZone: 'UTC',
	});
}

function item(partial: Partial<MorningItem> & Pick<MorningItem, 'id' | 'body'>): MorningItem {
	return {
		postedAt: localNoon(0),
		link: null,
		data: null,
		...partial,
	};
}

function renderCards(morning: Partial<Morning> = {}, extra: { weatherNew?: boolean } = {}) {
	return render(MorningCards, {
		props: {
			morning: {
				bluf: null,
				weather: null,
				market: null,
				osint: null,
				...morning,
			},
			...extra,
		},
	});
}

function block(name: string) {
	const heading = screen.getByRole('heading', { name });
	// The card is its section; the heading sits in a header row inside it (NEWS-340).
	const region = heading.closest('section') ?? heading.parentElement;
	if (!(region instanceof HTMLElement)) throw new Error(`missing block for ${name}`);
	return within(region);
}

function follows(earlier: HTMLElement, later: HTMLElement): void {
	expect(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
		Node.DOCUMENT_POSITION_FOLLOWING,
	);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('MorningCards', () => {
	it('says nothing yet for a null BLUF, names an earlier local day, and skips latest on file for today', () => {
		renderCards();

		expect(block('BLUF').getByText('nothing yet')).toBeVisible();
		expect(block('Weather').getByText('nothing yet')).toBeVisible();
		expect(block('Market brief').getByText('nothing yet')).toBeVisible();
		expect(block('OSINT brief').getByText('nothing yet')).toBeVisible();
		follows(screen.getByRole('heading', { name: 'BLUF' }), screen.getByRole('heading', { name: 'Weather' }));
		follows(screen.getByRole('heading', { name: 'Weather' }), screen.getByRole('heading', { name: 'Market brief' }));
		follows(screen.getByRole('heading', { name: 'Market brief' }), screen.getByRole('heading', { name: 'OSINT brief' }));

		cleanup();
		renderCards({
			bluf: item({ id: 'bluf-earlier', body: 'Yesterday lead', postedAt: localNoon(-1) }),
		});

		expect(localWeekday(-1)).toBe('Wed');
		expect(block('BLUF').getByText('latest on file: Wed')).toBeVisible();
		expect(block('BLUF').getByText('Yesterday lead')).toBeVisible();
		expect(block('BLUF').queryByText('nothing yet')).not.toBeInTheDocument();

		cleanup();
		renderCards({
			bluf: item({ id: 'bluf-today', body: 'Today lead', postedAt: localNoon(0) }),
		});

		expect(block('BLUF').getByText('Today lead')).toBeVisible();
		expect(screen.queryByText(/latest on file/)).not.toBeInTheDocument();
		expect(block('BLUF').queryByText('nothing yet')).not.toBeInTheDocument();
	});

	it('says nothing yet when a card key is missing', () => {
		render(MorningCards, {
			props: {
				morning: { weather: null, market: null, osint: null } as Morning,
			},
		});

		expect(block('BLUF').getByText('nothing yet')).toBeVisible();
	});

	it('shows the weather grid and an alert, and keeps the note only when there is no alert', () => {
		renderCards({
			weather: item({
				id: 'weather-1',
				body: 'NWS discussion stays off the card',
				postedAt: localNoon(0),
				data: {
					unit: 'F',
					issuedAt: '2026-11-26T06:32:00-05:00',
					alertsAt: '2026-11-25T21:59:00-05:00',
					days: ['2026-11-26', '2026-11-27'],
					locations: [
						{
							name: 'Dahlonega',
							now: { temp: 53, conditions: 'clear', rainChancePct: 16 },
							days: [
								{ high: 57, low: 51 },
								{ high: 51, low: 40 },
							],
							alert: 'Freeze Watch: lows to 29, 2-8 AM Sat',
							note: 'NWS frost line stays hidden',
						},
						{
							name: 'Jefferson',
							days: [
								{ high: 64, low: 54 },
								{ high: 60, low: 42 },
							],
							note: 'Frost in the valleys',
						},
					],
				},
			}),
		});

		expect(utcWeekday('2026-11-26')).toBe('Thu');
		expect(utcWeekday('2026-11-27')).toBe('Fri');
		const weather = block('Weather');
		expect(weather.getByText('Thu')).toBeVisible();
		expect(weather.getByText('Fri')).toBeVisible();
		expect(weather.getByText('Dahlonega')).toBeVisible();
		expect(weather.getByRole('cell', { name: '57/51' })).toBeVisible();
		expect(weather.getByRole('cell', { name: '51/40' })).toBeVisible();
		expect(weather.getByText('now 53° clear rain 16% today')).toBeVisible();
		// NEWS-551: Open-Meteo's licence asks for this link beside its data.
		expect(weather.getByRole('link', { name: 'Weather data by Open-Meteo.com' })).toHaveAttribute('href', 'https://open-meteo.com/');
		expect(weather.getByText('Jefferson')).toBeVisible();
		expect(weather.getByRole('cell', { name: '64/54' })).toBeVisible();
		expect(weather.getByRole('cell', { name: '60/42' })).toBeVisible();

		const alert = weather.getByText('Freeze Watch: lows to 29, 2-8 AM Sat');
		expect(alert).toHaveAttribute('data-tone', 'alert');
		// The amber is a token in the style block, not an inline color (NEWS-373).
		expect(alert).not.toHaveAttribute('style');
		expect(document.querySelectorAll('[data-tone="alert"]')).toHaveLength(1);

		expect(weather.queryByText('NWS frost line stays hidden')).not.toBeInTheDocument();
		const note = weather.getByText('Frost in the valleys');
		expect(note).toBeVisible();
		expect(note).not.toHaveAttribute('data-tone', 'alert');
		expect(weather.queryByText('NWS discussion stays off the card')).not.toBeInTheDocument();
		expect(screen.queryByText('2026-11-26T06:32:00-05:00')).not.toBeInTheDocument();
	});

	it('puts the Freeze Watch with Dahlonega and the note with Jefferson', () => {
		renderCards({
			weather: item({
				id: 'weather-1',
				body: 'NWS discussion stays off the card',
				postedAt: localNoon(0),
				data: {
					unit: 'F',
					issuedAt: '2026-11-26T06:32:00-05:00',
					alertsAt: '2026-11-25T21:59:00-05:00',
					days: ['2026-11-26', '2026-11-27'],
					locations: [
						{
							name: 'Dahlonega',
							now: { temp: 53, conditions: 'clear', rainChancePct: 16 },
							days: [
								{ high: 57, low: 51 },
								{ high: 51, low: 40 },
							],
							alert: 'Freeze Watch: lows to 29, 2-8 AM Sat',
							note: 'NWS frost line stays hidden',
						},
						{
							name: 'Jefferson',
							days: [
								{ high: 64, low: 54 },
								{ high: 60, low: 42 },
							],
							note: 'Frost in the valleys',
						},
					],
				},
			}),
		});

		const weather = block('Weather');
		const dahlonega = weather.getByRole('rowheader', { name: 'Dahlonega' });
		const jefferson = weather.getByRole('rowheader', { name: 'Jefferson' });
		const dahlonegaBlock = dahlonega.closest('tbody');
		const jeffersonBlock = jefferson.closest('tbody');
		if (!(dahlonegaBlock instanceof HTMLElement) || !(jeffersonBlock instanceof HTMLElement)) {
			throw new Error('missing location block');
		}
		expect(dahlonegaBlock).not.toBe(jeffersonBlock);
		expect(within(dahlonegaBlock).getByText('Freeze Watch: lows to 29, 2-8 AM Sat')).toBeVisible();
		expect(within(dahlonegaBlock).getByText('now 53° clear rain 16% today')).toBeVisible();
		expect(within(dahlonegaBlock).queryByText('Frost in the valleys')).not.toBeInTheDocument();
		expect(within(jeffersonBlock).getByText('Frost in the valleys')).toBeVisible();
		expect(within(jeffersonBlock).queryByText(/Freeze Watch/)).not.toBeInTheDocument();
		expect(within(jeffersonBlock).queryByText('now 53° clear rain 16% today')).not.toBeInTheDocument();
	});

	it('shows S&P value and change, Nasdaq change, VIX value, the body, and the notes', () => {
		renderCards({
			market: item({
				id: 'market-1',
				body: 'Markets mixed',
				postedAt: localNoon(0),
				data: {
					quotes: [
						{ label: 'Oil', value: 71.5, changePct: 3.25 },
						{ value: 9999.5, changePct: 9.99 },
						{ label: 'VIX', value: 18, changePct: 1.5 },
						{ label: 'Nasdaq', value: 23110.4, changePct: 0.25 },
						{ label: 'S&P', value: 7520.93, changePct: -0.38 },
					],
					notes: ['Needs attention: SPG, RSI 79.6, trim candidate.', 'feed: CME settlement'],
				},
			}),
		});

		const market = block('Market brief');
		const body = market.getByText('Markets mixed');
		const sp = market.getByText('S&P 7,520.93');
		const nasdaq = market.getByText('Nasdaq +0.25%');
		const vix = market.getByText('VIX 18.00');
		const attention = market.getByText('Needs attention: SPG, RSI 79.6, trim candidate.');
		const feed = market.getByText('feed: CME settlement');

		follows(body, sp);
		follows(sp, nasdaq);
		follows(nasdaq, vix);
		follows(vix, attention);
		follows(attention, feed);

		expect(nasdaq).not.toHaveTextContent('23,110.40');
		expect(nasdaq).not.toHaveTextContent('23110');
		expect(vix).not.toHaveTextContent('%');
		expect(screen.queryByText('Oil')).not.toBeInTheDocument();
		expect(screen.queryByText(/71\.50/)).not.toBeInTheDocument();
		expect(screen.queryByText(/\+3\.25%/)).not.toBeInTheDocument();
		expect(screen.queryByText(/23,110\.40/)).not.toBeInTheDocument();
		expect(screen.queryByText(/23110/)).not.toBeInTheDocument();
		expect(screen.queryByText(/\+1\.50%/)).not.toBeInTheDocument();
		expect(screen.queryByText(/9,999\.50/)).not.toBeInTheDocument();
		expect(screen.queryByText(/\+9\.99%/)).not.toBeInTheDocument();
		expect(screen.getAllByText(/feed:/)).toHaveLength(1);
	});

	it('shows the OSINT body and Watch line, and omits Watch when it is missing', () => {
		renderCards({
			osint: item({
				id: 'osint-watch',
				body: 'Overnight collection',
				data: { watch: 'Whether US aircraft return to UK bases.' },
			}),
		});

		expect(block('OSINT brief').getByText('Overnight collection')).toBeVisible();
		expect(block('OSINT brief').getByText('Watch: Whether US aircraft return to UK bases.')).toBeVisible();

		cleanup();
		renderCards({
			osint: item({ id: 'osint-null', body: 'Quiet night', data: null }),
		});

		expect(block('OSINT brief').getByText('Quiet night')).toBeVisible();
		expect(screen.queryByText(/Watch:/)).not.toBeInTheDocument();

		cleanup();
		renderCards({
			osint: item({ id: 'osint-empty', body: 'No line', data: {} }),
		});

		expect(block('OSINT brief').getByText('No line')).toBeVisible();
		expect(screen.queryByText(/Watch:/)).not.toBeInTheDocument();

		cleanup();
		renderCards({
			osint: item({ id: 'osint-blank', body: 'Blank watch', data: { watch: '' } }),
		});

		expect(block('OSINT brief').getByText('Blank watch')).toBeVisible();
		expect(screen.queryByText(/Watch:/)).not.toBeInTheDocument();
	});

	describe('weather table fit', () => {
		// Resolved from this file, so the run folder does not matter (NEWS-319).
		const source = readFileSync(join(import.meta.dirname, 'MorningCards.svelte'), 'utf8');
		/** Whitespace collapsed, and one space after each comma, so a reformat keeps the lookups. */
		const tidy = (css: string): string => css.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ');
		const styles = tidy(source.slice(source.indexOf('<style>')));

		function rule(selector: string): string {
			const escaped = tidy(selector).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			const match = new RegExp(`(?:^|[}>/]) ?${escaped} ?\\{([^}]*)\\}`).exec(styles);
			if (match === null) throw new Error(`missing rule ${selector}`);
			return match[1];
		}

		it('gives the Weather card a wider column than the other three (NEWS-327)', () => {
			expect(rule('.row')).toMatch(/grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1\.45fr\) minmax\(0, 1fr\) minmax\(0, 1fr\)/);
		});

		it('stretches the weather table to the card width (NEWS-375)', () => {
			expect(rule('table')).toMatch(/width: 100%/);
		});

		it('keeps place names whole up to 14 characters and lets longer unspaced strings wrap (NEWS-327)', () => {
			renderCards({
				weather: item({
					id: 'weather-names',
					body: '',
					data: {
						days: ['2026-11-26'],
						locations: [
							{ name: 'Dahlonega', days: [{ high: 57, low: 51 }] },
							{ name: 'St Simons Island', days: [{ high: 60, low: 50 }] },
							{ name: 'Llanfairpwllgwyngyllgogerychwyrndrobwll', days: [{ high: 50, low: 40 }] },
						],
					},
				}),
			});
			const header = (name: string) => screen.getByRole('rowheader', { name });
			expect(header('Dahlonega').style.minWidth).toBe('9.5ch');
			expect(header('St Simons Island').style.minWidth).toBe('6.5ch');
			expect(header('Llanfairpwllgwyngyllgogerychwyrndrobwll').style.minWidth).toBe('14.5ch');
			expect(rule("th[scope='row']")).toMatch(/overflow-wrap: anywhere/);
		});

		it('puts the weather table in a keyboard-reachable wrapper', () => {
			renderCards({
				weather: item({
					id: 'weather-wrap',
					body: '',
					data: { days: ['2026-11-26'], locations: [{ name: 'Dahlonega', days: [{ high: 57, low: 51 }] }] },
				}),
			});

			const table = block('Weather').getByRole('table');
			const wrapper = table.parentElement;
			if (!(wrapper instanceof HTMLElement)) throw new Error('missing wrapper');
			expect(wrapper).toHaveClass('table-wrap');
			expect(wrapper).toHaveAttribute('tabindex', '0');
			expect(wrapper).toHaveAccessibleName('Weather forecast');
			expect(wrapper.closest('section')).toContainElement(table);
		});

		it('keeps the wrapper inside its card and scrolls inside it', () => {
			const css = rule('.table-wrap');
			expect(css).toMatch(/max-width:\s*100%/);
			expect(css).toMatch(/overflow-x:\s*auto/);
		});

		it('wraps long strings and keeps day headings and temperatures whole', () => {
			expect(rule('th[scope=\'row\']')).toMatch(/overflow-wrap:\s*anywhere/);
			const detail = rule('.detail p');
			expect(detail).toMatch(/overflow-wrap:\s*anywhere/);
			expect(detail).toMatch(/width:\s*0/);
			expect(detail).toMatch(/min-width:\s*100%/);
			expect(rule('th[scope=\'col\'],\n\t.cell')).toMatch(/white-space:\s*nowrap/);
		});

		it('stacks the cards below 44rem and keeps two columns up to 72rem (NEWS-327)', () => {
			// At 640px two columns are too narrow for the weather table, so one column starts below 44rem.
			expect(styles).toMatch(/@media \(max-width: 43\.99rem\) \{[^@]*grid-template-columns: minmax\(0, 1fr\);/);
			expect(styles).toMatch(/@media \(max-width: 72rem\) \{[^@]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);/);
			// Both blocks match below 640px, so the one-column block must come last to win.
			expect(styles.indexOf('max-width: 43.99rem')).toBeGreaterThan(styles.indexOf('max-width: 72rem'));
			expect(styles).toMatch(/@media \(max-width: 43\.99rem\)\s*\{[^@]*row-gap:\s*0\.75rem;/);
			// NEWS-344: a long word wraps instead of widening its card.
			expect(styles).toMatch(/p \{[^}]*overflow-wrap: anywhere;/);
		});
	});
});

describe('MorningCards clearing the Weather +1 (NEWS-347)', () => {
	const card = () => item({ id: 'w-1', body: 'Weather', postedAt: '2026-11-26T11:32:00.000Z' });

	function stubFetch(ok = true) {
		const fn = vi.fn(async () => new Response('{}', { status: ok ? 200 : 500 }));
		vi.stubGlobal('fetch', fn);
		return fn;
	}

	function renderWeather(opts: { hasAccount?: boolean; weatherNew?: boolean; onWeatherCleared?: () => void } = {}) {
		return render(MorningCards, {
			props: {
				morning: { bluf: null, weather: card(), market: null, osint: null },
				hasAccount: opts.hasAccount ?? true,
				weatherNew: opts.weatherNew ?? true,
				onWeatherCleared: opts.onWeatherCleared ?? (() => {}),
			},
		});
	}

	function layout(span: number, scrollTop: () => number, bottom: () => number) {
		const root = document.documentElement;
		Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => span + 800 });
		Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 800 });
		Object.defineProperty(root, 'scrollTop', { configurable: true, get: scrollTop });
		const weather = document.getElementById('morning-weather');
		if (!weather) throw new Error('no weather card');
		weather.getBoundingClientRect = () => ({ bottom: bottom() }) as DOMRect;
	}

	beforeEach(() => {
		vi.useRealTimers();
		vi.useFakeTimers();
	});

	afterEach(() => {
		const root = document.documentElement as unknown as Record<string, unknown>;
		delete root.scrollHeight;
		delete root.clientHeight;
		delete root.scrollTop;
		vi.unstubAllGlobals();
	});

	it('sends nothing on load or on a scroll with no user gesture (the Weather pill jump)', async () => {
		const fetchMock = stubFetch();
		let top = 0;
		renderWeather();
		layout(5000, () => top, () => 300 - top);
		await fireEvent.scroll(window);
		top = 400;
		await fireEvent.scroll(window);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(6000);
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('writes the card time once the reader scrolls past the card, then reports it cleared', async () => {
		const fetchMock = stubFetch();
		const cleared = vi.fn();
		let top = 0;
		renderWeather({ onWeatherCleared: cleared });
		layout(5000, () => top, () => 300 - top);
		await fireEvent.scroll(window);
		await fireEvent.wheel(window);
		top = 400;
		await fireEvent.scroll(window);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('/api/weather/read-marker');
		expect(init.method).toBe('PUT');
		expect(JSON.parse(init.body as string)).toEqual({ readUpTo: '2026-11-26T11:32:00.000Z' });
		expect(cleared).toHaveBeenCalledTimes(1);
	});

	it('clears after 5 seconds on a page that cannot scroll', async () => {
		const fetchMock = stubFetch();
		const root = document.documentElement;
		Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => 800 });
		Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 800 });
		renderWeather();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(4900);
		});
		expect(fetchMock).not.toHaveBeenCalled();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(200);
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('sends nothing with no account, or when Weather has nothing new', async () => {
		const fetchMock = stubFetch();
		const root = document.documentElement;
		Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => 800 });
		Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 800 });
		renderWeather({ hasAccount: false });
		await act(async () => {
			await vi.advanceTimersByTimeAsync(6000);
		});
		cleanup();
		renderWeather({ weatherNew: false });
		await act(async () => {
			await vi.advanceTimersByTimeAsync(6000);
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('a failed write does not report cleared', async () => {
		stubFetch(false);
		const cleared = vi.fn();
		const root = document.documentElement;
		Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => 800 });
		Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 800 });
		renderWeather({ onWeatherCleared: cleared });
		await act(async () => {
			await vi.advanceTimersByTimeAsync(5100);
		});
		expect(cleared).not.toHaveBeenCalled();
	});
});

describe('Morning card links to its detail page (NEWS-368)', () => {
	afterEach(() => {
		cleanup();
		vi.mocked(goto).mockClear();
	});

	it('each card has a quiet "Full page ›" link for the day its post names', () => {
		renderCards({
			bluf: item({ id: 'grok:morning:bluf:2026-11-12', body: 'BLUF text' }),
			weather: item({ id: 'grok:morning:weather:2026-11-12', body: 'w', data: null }),
			market: item({ id: 'grok:morning:market:2026-11-11', body: 'Indices slipped.' }),
			osint: item({ id: 'grok:morning:osint:2026-11-10:c1', body: 'Washington is pairing.' }),
		});
		expect(block('BLUF').getByRole('link', { name: /Full page/ })).toHaveAttribute('href', '/shell/morning/bluf/2026-11-12');
		expect(block('Weather').getByRole('link', { name: /Full page/ })).toHaveAttribute('href', '/shell/morning/weather/2026-11-12');
		expect(block('Market brief').getByRole('link', { name: /Full page/ })).toHaveAttribute('href', '/shell/morning/market/2026-11-11');
		expect(block('OSINT brief').getByRole('link', { name: /Full page/ })).toHaveAttribute('href', '/shell/morning/osint/2026-11-10');
		expect(block('OSINT brief').getByText('Washington is pairing.')).toBeVisible();
	});

	it('a card with nothing yet has no link', () => {
		renderCards();
		expect(screen.queryByRole('link', { name: /Full page/ })).toBeNull();
	});

	it('clicking anywhere on a card opens its page; a link inside the card or selecting text does not', async () => {
		renderCards({
			osint: item({ id: 'grok:morning:osint:2026-11-10', body: 'Washington is pairing.' }),
		});
		await fireEvent.click(block('OSINT brief').getByText('Washington is pairing.'));
		expect(goto).toHaveBeenCalledWith('/shell/morning/osint/2026-11-10');
		vi.mocked(goto).mockClear();
		const link = block('OSINT brief').getByRole('link', { name: /Full page/ });
		link.addEventListener('click', (event) => event.preventDefault());
		await fireEvent.click(link);
		expect(goto).not.toHaveBeenCalled();
		const selection = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'pairing', isCollapsed: false } as unknown as Selection);
		await fireEvent.click(block('OSINT brief').getByText('Washington is pairing.'));
		expect(goto).not.toHaveBeenCalled();
		selection.mockRestore();
	});
});

describe('MorningCards in the Geist style (NEWS-373)', () => {
	const weatherData = (lows: number[]) => ({
		issuedAt: '2026-11-26T06:32:00-05:00',
		alertsAt: '2026-11-25T21:59:00-05:00',
		days: lows.map((_, index) => `2026-11-${26 + index}`),
		locations: [
			{
				name: 'Dahlonega',
				now: { temp: 52, conditions: 'clear', rainChancePct: 7 },
				days: lows.map((low) => ({ high: 54, low })),
				note: 'Fri night 35, patchy frost (NWS)',
			},
		],
	});

	it('shows "+1" before the Weather times while the tracker has news, and not otherwise', () => {
		const weather = item({ id: 'weather-1', body: 'w', data: weatherData([40]) });
		renderCards({ weather }, { weatherNew: true });
		const head = screen.getByRole('heading', { name: 'Weather' }).parentElement as HTMLElement;
		expect(head.textContent?.replace(/\s+/g, ' ')).toMatch(/Weather\s*·\s*\+1 .*\d:\d\d.* · alerts /);
		cleanup();
		renderCards({ weather }, { weatherNew: false });
		const quiet = screen.getByRole('heading', { name: 'Weather' }).parentElement as HTMLElement;
		expect(quiet).not.toHaveTextContent('+1');
		expect(quiet).toHaveTextContent('alerts');
	});

	it('splits each temperature into a bright high and a dim "/low", blue at 32 or under', () => {
		renderCards({ weather: item({ id: 'weather-1', body: 'w', data: weatherData([32, 33, 27]) }) });
		const weather = block('Weather');
		for (const [text, cold] of [['/32', true], ['/33', false], ['/27', true]] as const) {
			const low = weather.getByText(text);
			expect(low.closest('td')).toHaveTextContent(`54${text}`);
			if (cold) expect(low).toHaveAttribute('data-tone', 'cold');
			else expect(low).not.toHaveAttribute('data-tone');
		}
		expect(weather.getAllByText('54')).toHaveLength(3);
	});

	it('draws the now line and the note as dim mono text', () => {
		renderCards({ weather: item({ id: 'weather-1', body: 'w', data: weatherData([40]) }) });
		const weather = block('Weather');
		expect(weather.getByText('now 52° clear rain 7% today')).toHaveAttribute('data-tone', 'dim');
		expect(weather.getByText('Fri night 35, patchy frost (NWS)')).toHaveAttribute('data-tone', 'dim');
	});

	it('writes a down S&P with a true minus and the red token, and leaves up moves plain', () => {
		renderCards({
			market: item({
				id: 'market-1',
				body: 'Markets mixed',
				data: {
					quotes: [
						{ label: 'S&P', value: 7520.93, changePct: -0.38 },
						{ label: 'Nasdaq', value: 23000, changePct: -0.74 },
						{ label: 'VIX', value: 18.65, changePct: 1 },
					],
				},
			}),
		});
		const market = block('Market brief');
		const change = market.getByText('−0.38%');
		expect(change).toHaveAttribute('data-tone', 'down');
		expect(change.closest('p')).toHaveTextContent('S&P 7,520.93 −0.38%');
		expect(market.getByText('Nasdaq −0.74%').closest('p')).toBe(market.getByText('VIX 18.65').closest('p'));
		expect(market.queryByText(/-0\.38/)).toBeNull();
		cleanup();
		renderCards({
			market: item({ id: 'market-2', body: 'Up', data: { quotes: [{ label: 'S&P', value: 7600, changePct: 0.5 }] } }),
		});
		expect(block('Market brief').getByText('+0.50%')).not.toHaveAttribute('data-tone');
	});

	it('hides only the missing part of the Nasdaq and VIX line', () => {
		renderCards({
			market: item({ id: 'market-1', body: 'm', data: { quotes: [{ label: 'VIX', value: 18.65, changePct: null }] } }),
		});
		expect(block('Market brief').getByText('VIX 18.65')).toBeVisible();
		expect(screen.queryByText(/Nasdaq/)).toBeNull();
		cleanup();
		renderCards({
			market: item({ id: 'market-1', body: 'm', data: { quotes: [{ label: 'Nasdaq', value: 1, changePct: -0.74 }] } }),
		});
		expect(block('Market brief').getByText('Nasdaq −0.74%')).toBeVisible();
		expect(screen.queryByText(/VIX/)).toBeNull();
	});

	it('marks a stale label amber, notes as one dim block, Watch dim, and the OSINT body at full strength', () => {
		renderCards({
			market: item({ id: 'market-1', body: 'm', postedAt: localNoon(-1), data: { notes: ['First note.', 'Second note.'] } }),
			osint: item({ id: 'osint-1', body: 'Overnight', postedAt: localNoon(-1), data: { watch: 'Hormuz' } }),
		});
		expect(block('Market brief').getByText(/latest on file/)).toHaveAttribute('data-tone', 'stale');
		expect(block('OSINT brief').getByText(/latest on file/)).toHaveAttribute('data-tone', 'stale');
		const first = block('Market brief').getByText('First note.');
		expect(first.parentElement).toBe(block('Market brief').getByText('Second note.').parentElement);
		expect(first.parentElement).toHaveAttribute('data-tone', 'dim');
		expect(block('OSINT brief').getByText('Watch: Hormuz')).toHaveAttribute('data-tone', 'dim');
		expect(block('OSINT brief').getByText('Overnight')).not.toHaveAttribute('data-tone');
	});

	it('keeps the old warm colors out of the style block', () => {
		const source = readFileSync(join(import.meta.dirname, 'MorningCards.svelte'), 'utf8');
		for (const old of ['#9c978c', '#d9d4c8', '#c4841d', '#8fb3ff']) expect(source).not.toContain(old);
		expect(source).not.toMatch(/style="color/);
	});
});

describe('MorningCards "Full page" link line (NEWS-373)', () => {
	const label = (name: string): string =>
		(block(name).getByRole('link', { name: /Full page/ }).textContent ?? '').replace(/\s+/g, ' ').trim();

	it('says what the page adds', () => {
		renderCards({
			bluf: item({ id: 'grok:morning:bluf:2026-11-26', body: 'b' }),
			weather: item({ id: 'grok:morning:weather:2026-11-26', body: 'w' }),
		});
		expect(label('BLUF')).toBe('Full page ›');
		expect(label('Weather')).toBe('Full page: all locations, all days ›');
	});

	it('names the day of a card showing an earlier day (ET date, short weekday and month)', () => {
		renderCards({
			market: item({ id: 'grok:morning:market:2026-11-11', body: 'm', postedAt: '2026-11-11T12:00:00.000Z' }),
		});
		expect(label('Market brief')).toBe('Full page · Wed Nov 11 ›');
	});

	it('counts the sections a post carries, and skips the count when there are none', () => {
		const sections = [1, 2, 3, 4].map((n) => ({ heading: `H${n}`, body: `Body ${n}` }));
		renderCards({
			osint: item({
				id: 'grok:morning:osint:2026-11-10',
				body: 'o',
				postedAt: '2026-11-10T12:00:00.000Z',
				data: { sections },
			}),
			bluf: item({ id: 'grok:morning:bluf:2026-11-26', body: 'b', data: { sections: [] } }),
		});
		expect(label('OSINT brief')).toBe('Full page · Tue Nov 10 · 4 sections ›');
		expect(label('BLUF')).toBe('Full page ›');
	});

	it('sits under a hairline in the palette blue', () => {
		const source = readFileSync(join(import.meta.dirname, 'MorningCards.svelte'), 'utf8');
		const css = source.slice(source.indexOf('<style>')).replace(/\s+/g, ' ');
		expect(css).toMatch(/\.full \{[^}]*border-top: 1px solid var\(--line\);[^}]*color: var\(--blue\)/);
		expect(css).toMatch(/--blue: #8fb0ff/);
		expect(css).toMatch(/--line: #242428/);
		expect(css).toMatch(/\.full:hover, \.full:focus-visible \{[^}]*color: var\(--blue\)/);
		expect(css).toMatch(/@media \(max-width: 39\.99rem\) \{ \.full \{ min-height: 2\.75rem;/);
	});
});

describe('the slim Morning strip on Home (NEWS-382)', () => {
	function renderStrip(morning: Partial<Morning>) {
		return render(MorningCards, {
			props: { morning: { bluf: null, weather: null, market: null, osint: null, ...morning }, strip: true },
		});
	}

	const places = (count: number) =>
		Array.from({ length: count }, (_, index) => ({
			name: `Place ${index + 1}`,
			now: { temp: 50 + index, conditions: 'clear', rainChancePct: 5 },
			days: [
				{ high: 60 + index, low: 40 + index },
				{ high: 61, low: 41 },
			],
			...(index === 1 ? { alert: 'Freeze Watch: lows to 29, 2-8 AM Sat' } : {}),
		}));

	it('cuts BLUF and OSINT to their first two sentences and keeps the OSINT watch line', () => {
		renderStrip({
			bluf: item({ id: 'bluf-1', body: 'Freeze Watch tonight. Iran strike reported. Nvidia CEO out.' }),
			osint: item({ id: 'osint-1', body: 'Diplomacy and force. Not yet likely. Third line.', data: { watch: 'UK bases' } }),
		});
		expect(block('BLUF').getByText('Freeze Watch tonight. Iran strike reported.')).toBeVisible();
		expect(block('BLUF').queryByText(/Nvidia CEO out/)).not.toBeInTheDocument();
		expect(block('OSINT brief').getByText('Diplomacy and force. Not yet likely.')).toBeVisible();
		expect(block('OSINT brief').getByText('Watch: UK bases')).toBeVisible();
	});

	it('shows the first three places with now and today, then the first alert in amber, and no four-day table', () => {
		renderStrip({
			weather: item({ id: 'weather-1', body: 'w', data: { days: ['2026-11-26', '2026-11-27'], locations: places(4) } }),
		});
		const weather = block('Weather');
		expect(weather.queryByRole('table')).not.toBeInTheDocument();
		expect(weather.getByText('Place 1')).toBeVisible();
		expect(weather.getByText('Place 3')).toBeVisible();
		expect(weather.queryByText('Place 4')).not.toBeInTheDocument();
		expect(weather.getByText('51° now')).toBeVisible();
		expect(weather.getByText('/41').closest('[data-today]')).toHaveTextContent('61/41');
		expect(weather.getByText('Freeze Watch: lows to 29, 2-8 AM Sat')).toHaveAttribute('data-tone', 'alert');
		expect(weather.getByRole('link', { name: /Full page/ })).toBeVisible();
	});

	it('shows only the Market quotes, with no body and no notes', () => {
		renderStrip({
			market: item({
				id: 'market-1',
				body: 'Indices slipped; chips jumped.',
				data: {
					quotes: [
						{ label: 'S&P', value: 7520.93, changePct: -0.38 },
						{ label: 'Nasdaq', value: 25065, changePct: -0.74 },
						{ label: 'VIX', value: 18.65, changePct: null },
					],
					notes: ['Needs attention: SPG'],
				},
			}),
		});
		const market = block('Market brief');
		expect(market.getByText(/7,520\.93/)).toBeVisible();
		expect(market.getByText('VIX 18.65')).toBeVisible();
		expect(market.queryByText('Indices slipped; chips jumped.')).not.toBeInTheDocument();
		expect(market.queryByText('Needs attention: SPG')).not.toBeInTheDocument();
	});

	it('keeps a Market body when the card has none of the three figures', () => {
		renderStrip({ market: item({ id: 'market-2', body: 'Markets closed for the holiday. Back Monday. Third.', data: null }) });
		expect(block('Market brief').getByText('Markets closed for the holiday. Back Monday.')).toBeVisible();
	});
});

describe('a correction keeps the market day its post covers (NEWS-396)', () => {
	/** A YYYY-MM-DD day in ET, `offset` days from today. */
	function etDay(offset: number): string {
		const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
		const date = new Date(`${today}T12:00:00.000Z`);
		date.setUTCDate(date.getUTCDate() + offset);
		return date.toISOString().slice(0, 10);
	}

	it("a correction posted today for yesterday's market says latest on file and links that day", () => {
		const day = etDay(-1);
		renderCards({
			market: item({ id: `grok:morning:market:${day}:c1`, body: 'Corrected close', postedAt: new Date().toISOString() }),
		});
		expect(block('Market brief').getByText(`latest on file: ${utcWeekday(day)}`)).toBeVisible();
		const link = block('Market brief').getByRole('link', { name: /Full page/ });
		expect(link).toHaveAttribute('href', `/shell/morning/market/${day}`);
		expect(link.textContent).toContain(utcWeekday(day));
	});

	it("a correction for today's market is not stale", () => {
		renderCards({
			market: item({ id: `grok:morning:market:${etDay(0)}:c2`, body: 'Corrected', postedAt: new Date().toISOString() }),
		});
		expect(screen.queryByText(/latest on file/)).not.toBeInTheDocument();
	});
});

describe('the covered day is compared with today in ET (NEWS-396)', () => {
	it('at 04:30 UTC (11:30 PM ET) the ET day still counts as today, in any zone', () => {
		vi.setSystemTime(new Date('2026-12-12T04:30:00.000Z'));
		renderCards({
			market: item({ id: 'grok:morning:market:2026-12-11:c1', body: 'Same ET day', postedAt: '2026-12-12T04:20:00.000Z' }),
		});
		expect(screen.queryByText(/latest on file/)).not.toBeInTheDocument();
		cleanup();
		renderCards({
			market: item({ id: 'grok:morning:market:2026-12-10:c1', body: 'Day before', postedAt: '2026-12-12T04:20:00.000Z' }),
		});
		expect(block('Market brief').getByText('latest on file: Thu')).toBeVisible();
	});

	it('a post dated ahead of today is not stale', () => {
		vi.setSystemTime(new Date('2026-12-12T15:00:00.000Z'));
		renderCards({ market: item({ id: 'market:2026-12-13', body: 'Ahead', postedAt: '2026-12-12T14:00:00.000Z' }) });
		expect(screen.queryByText(/latest on file/)).not.toBeInTheDocument();
	});
});
