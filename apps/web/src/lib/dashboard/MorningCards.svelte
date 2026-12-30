<script lang="ts" module>
	import { apiUrl } from '$lib/api/apiUrl';
	import { OPEN_METEO } from '$lib/morning/weatherCredit';
	import { cardPageHref, etDateOf, idDay, sectionsOf } from '$lib/morning/morningModel';
	import Sparkline from './Sparkline.svelte';
	import type { MarketSeriesView } from './sparkline';

	/**
	 * The four Morning cards. A null item keeps its title and says nothing yet.
	 * An earlier local day names that short weekday. Weather draws the grid
	 * and not the body. Market shows S&P, Nasdaq, and VIX only.
	 */

	export type MorningItem = {
		id: string;
		postedAt: string;
		body: string;
		link: string | null;
		data: unknown;
	};

	export type MorningDeck = {
		bluf: MorningItem | null;
		weather: MorningItem | null;
		market: MorningItem | null;
		osint: MorningItem | null;
	};

	const CARDS = [
		{ key: 'bluf', title: 'BLUF' },
		{ key: 'weather', title: 'Weather' },
		{ key: 'market', title: 'Market brief' },
		{ key: 'osint', title: 'OSINT brief' },
	] as const;

	type MorningKey = (typeof CARDS)[number]['key'];

	/** A change as drawn: a true minus, and `down` for the red token (down moves only). */
	type Change = { text: string; down: boolean };

	type Quote = { label: string; value: number; changePct: number | null };

	/** A temperature cell: the high, and the "/low" in its own span (blue at 32 or under). */
	type CellView = { high: string; low: string; cold: boolean };

	type WeatherLocationView = {
		name: string;
		cells: (CellView | null)[];
		now: string | null;
		/** The "now" temperature alone, for the strip's "52° now" (NEWS-382). */
		nowTemp: number | null;
		alert: string | null;
		note: string | null;
	};

	type WeatherGridView = { headings: string[]; locations: WeatherLocationView[] };

	type CardView = {
		/** The card's detail page (NEWS-368), or null for an empty card. */
		href: string | null;
		/** Weather only: "6:32 AM · alerts 9:59 PM" from the card's issuedAt and alertsAt (NEWS-340). */
		times?: string | null;
		title: string;
		stale: string | null;
		/** What follows "Full page" on the link line (NEWS-373), before the ›. */
		fullPage: string;
		kind: 'empty' | MorningKey;
		body: string | null;
		grid: WeatherGridView | null;
		sp: { value: string; change: Change | null } | null;
		nasdaq: Change | null;
		vix: string | null;
		notes: string[];
		watch: string | null;
	};

	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	function finiteNumber(value: unknown): number | null {
		return typeof value === 'number' && Number.isFinite(value) ? value : null;
	}

	function textOrNull(value: unknown): string | null {
		return typeof value === 'string' && value.length > 0 ? value : null;
	}

	function readItem(morning: MorningDeck, key: MorningKey): MorningItem | null {
		const value: unknown = morning[key];
		if (!isRecord(value)) return null;
		if (typeof value.id !== 'string' || typeof value.postedAt !== 'string' || typeof value.body !== 'string') {
			return null;
		}
		if (value.link !== null && value.link !== undefined && typeof value.link !== 'string') return null;
		return {
			id: value.id,
			postedAt: value.postedAt,
			body: value.body,
			link: typeof value.link === 'string' ? value.link : null,
			data: value.data === undefined ? null : value.data,
		};
	}

	/** Short weekday when postedAt is an earlier local calendar day than today. */
	function earlierLocalWeekday(postedAt: string, now: Date): string | null {
		const posted = new Date(postedAt);
		if (Number.isNaN(posted.getTime())) return null;
		const year = posted.getFullYear();
		const month = posted.getMonth();
		const date = posted.getDate();
		const nowYear = now.getFullYear();
		const nowMonth = now.getMonth();
		const nowDate = now.getDate();
		const earlier =
			year < nowYear || (year === nowYear && month < nowMonth) || (year === nowYear && month === nowMonth && date < nowDate);
		if (!earlier) return null;
		return posted.toLocaleDateString(undefined, { weekday: 'short' });
	}

	/** Weekday of a YYYY-MM-DD calendar date. UTC so the date itself does not shift. */
	function calendarWeekday(day: string): string | null {
		const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
		if (match === null) return null;
		const year = Number(match[1]);
		const month = Number(match[2]);
		const date = Number(match[3]);
		const utc = new Date(Date.UTC(year, month - 1, date));
		if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== date) return null;
		return utc.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
	}

	function formatGrouped(value: number): string {
		return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	}

	function formatChangePct(change: number): Change {
		const digits = Math.abs(change).toLocaleString('en-US', {
			minimumFractionDigits: 2,
			maximumFractionDigits: 2,
		});
		// A move that rounds to 0.00% is not a down move.
		const down = change < 0 && Number(digits.replace(/,/g, '')) !== 0;
		return { text: `${down ? '\u2212' : '+'}${digits}%`, down };
	}

	function quotesOf(data: unknown): Quote[] {
		if (!isRecord(data) || !Array.isArray(data.quotes)) return [];
		const quotes: Quote[] = [];
		for (const raw of data.quotes) {
			if (!isRecord(raw)) continue;
			const label = textOrNull(raw.label);
			const value = finiteNumber(raw.value);
			if (label === null || value === null) continue;
			quotes.push({ label, value, changePct: finiteNumber(raw.changePct) });
		}
		return quotes;
	}

	function quoteByLabel(quotes: Quote[], label: string): Quote | null {
		return quotes.find((quote) => quote.label === label) ?? null;
	}

	function notesOf(data: unknown): string[] {
		if (!isRecord(data) || !Array.isArray(data.notes)) return [];
		return data.notes.filter((note): note is string => typeof note === 'string');
	}

	function spLine(quote: Quote): { value: string; change: Change | null } {
		return {
			value: `S&P ${formatGrouped(quote.value)}`,
			change: quote.changePct === null ? null : formatChangePct(quote.changePct),
		};
	}

	const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

	/** "Wed Nov 11" for a YYYY-MM-DD calendar date, or null when it is not one. */
	function shortCalendarDay(day: string): string | null {
		const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
		if (match === null) return null;
		const weekday = calendarWeekday(day);
		const month = SHORT_MONTHS[Number(match[2]) - 1];
		if (weekday === null || month === undefined) return null;
		return `${weekday} ${month} ${Number(match[3])}`;
	}

	/**
	 * The link line says what the page adds (NEWS-373): the day of a card showing an earlier day
	 * (its page's ET date), Weather's all places and days, and the post's section count.
	 */
	function fullPageSuffix(key: MorningKey, href: string | null, stale: string | null, data: unknown): string {
		let suffix = '';
		const day = stale !== null && href !== null ? shortCalendarDay(href.slice(href.lastIndexOf('/') + 1)) : null;
		if (day !== null) suffix = ` \u00b7 ${day}`;
		else if (key === 'weather') suffix = ': all locations, all days';
		const sections = sectionsOf(data).length;
		if (sections > 0) suffix += ` \u00b7 ${sections} ${sections === 1 ? 'section' : 'sections'}`;
		return suffix;
	}

	/** Words a period does not end a sentence after (titles, months, common short forms). */
	const ABBREVIATIONS = new Set(
		'mr mrs ms dr gen col lt sgt rep sen gov pres st jr sr inc corp co ltd dept govt vs etc no jan feb mar apr jun jul aug sep sept oct nov dec'.split(
			' ',
		),
	);
	const STRIP_MAX_CHARS = 220;

	/**
	 * The first `count` sentences of a card body, for Home's slim strip (NEWS-382). A sentence ends
	 * at ".", "!" or "?" followed by a space and a capital letter or digit, but not after a single
	 * letter ("U.S.") or a known short form ("Dept.", "Jan."). The result is capped at about 220
	 * characters with "…", so a body with no sentence ends stays short.
	 */
	export function firstSentences(text: string, count: number): string {
		const clean = text.trim().replace(/\s+/g, ' ');
		let end = clean.length;
		let found = 0;
		const ends = /[.!?](?= [A-Z0-9"“‘'(])/g;
		for (let match = ends.exec(clean); match !== null; match = ends.exec(clean)) {
			const before = clean.slice(0, match.index).split(' ').pop() ?? '';
			const word = before.replace(/^[("“‘']+/, '').toLowerCase();
			if (match[0] === '.' && (/^[a-z]$/i.test(word) || /\.[a-z]$/i.test(word) || ABBREVIATIONS.has(word))) continue;
			found += 1;
			if (found === count) {
				end = match.index + 1;
				break;
			}
		}
		const cut = clean.slice(0, end);
		if (cut.length <= STRIP_MAX_CHARS) return cut;
		const room = cut.slice(0, STRIP_MAX_CHARS);
		const space = room.lastIndexOf(' ');
		return `${(space > STRIP_MAX_CHARS * 0.6 ? room.slice(0, space) : room).replace(/[\s,;:]+$/, '')}…`;
	}

	function weatherGrid(data: unknown): WeatherGridView | null {
		if (!isRecord(data) || !Array.isArray(data.days) || !Array.isArray(data.locations)) return null;
		const headings: string[] = [];
		for (const day of data.days) {
			if (typeof day !== 'string') return null;
			const heading = calendarWeekday(day);
			if (heading === null) return null;
			headings.push(heading);
		}
		const locations: WeatherLocationView[] = [];
		for (const raw of data.locations) {
			if (!isRecord(raw) || typeof raw.name !== 'string' || raw.name.length === 0) continue;
			const cells: (CellView | null)[] = [];
			const rawDays = Array.isArray(raw.days) ? raw.days : [];
			for (let index = 0; index < headings.length; index += 1) {
				const cell = rawDays[index];
				const high = isRecord(cell) ? finiteNumber(cell.high) : null;
				const low = isRecord(cell) ? finiteNumber(cell.low) : null;
				cells.push(high === null || low === null ? null : { high: `${high}`, low: `/${low}`, cold: low <= 32 });
			}
			let now: string | null = null;
			const nowTemp = isRecord(raw.now) ? finiteNumber(raw.now.temp) : null;
			if (isRecord(raw.now)) {
				const temp = nowTemp;
				const rain = finiteNumber(raw.now.rainChancePct);
				if (temp !== null && rain !== null && typeof raw.now.conditions === 'string') {
					now = `now ${temp}° ${raw.now.conditions} rain ${rain}% today`;
				}
			}
			const alert = textOrNull(raw.alert);
			locations.push({
				name: raw.name,
				cells,
				now,
				nowTemp,
				alert,
				note: alert === null ? textOrNull(raw.note) : null,
			});
		}
		return { headings, locations };
	}

	function watchLine(data: unknown): string | null {
		if (!isRecord(data)) return null;
		const watch = textOrNull(data.watch);
		if (watch === null) return null;
		return `Watch: ${watch}`;
	}

	function cardView(morning: MorningDeck, key: MorningKey, title: string, now: Date): CardView {
		const entry = readItem(morning, key);
		if (entry === null) {
			return {
				href: null,
				title,
				stale: null,
				fullPage: '',
				kind: 'empty',
				body: null,
				grid: null,
				sp: null,
				nasdaq: null,
				vix: null,
				notes: [],
				watch: null,
			};
		}
		// NEWS-396: a post whose id names its day is stale by that day (in ET, as the pages are), so a
		// correction posted later still reads as the day it covers. Other posts go by postedAt.
		const coveredDay = idDay(key, entry.id);
		const stale =
			coveredDay === null
				? earlierLocalWeekday(entry.postedAt, now)
				: coveredDay < etDateOf(now)
					? calendarWeekday(coveredDay)
					: null;
		const href = cardPageHref(key, entry);
		switch (key) {
			case 'bluf':
				return {
					href,
					title,
					stale,
					fullPage: fullPageSuffix(key, href, stale, entry.data),
					kind: 'bluf',
					body: entry.body,
					grid: null,
					sp: null,
					nasdaq: null,
					vix: null,
					notes: [],
					watch: null,
				};
			case 'weather':
				return {
					href,
					title,
					stale,
					fullPage: fullPageSuffix(key, href, stale, entry.data),
					kind: 'weather',
					times: weatherTimes(entry.data),
					body: null,
					grid: weatherGrid(entry.data),
					sp: null,
					nasdaq: null,
					vix: null,
					notes: [],
					watch: null,
				};
			case 'market': {
				const quotes = quotesOf(entry.data);
				const sp = quoteByLabel(quotes, 'S&P');
				const nasdaq = quoteByLabel(quotes, 'Nasdaq');
				const vix = quoteByLabel(quotes, 'VIX');
				return {
					href,
					title,
					stale,
					fullPage: fullPageSuffix(key, href, stale, entry.data),
					kind: 'market',
					body: entry.body,
					grid: null,
					sp: sp === null ? null : spLine(sp),
					nasdaq: nasdaq === null || nasdaq.changePct === null ? null : formatChangePct(nasdaq.changePct),
					vix: vix === null ? null : `VIX ${formatGrouped(vix.value)}`,
					notes: notesOf(entry.data),
					watch: null,
				};
			}
			case 'osint':
				return {
					href,
					title,
					stale,
					fullPage: fullPageSuffix(key, href, stale, entry.data),
					kind: 'osint',
					body: entry.body,
					grid: null,
					sp: null,
					nasdaq: null,
					vix: null,
					notes: [],
					watch: watchLine(entry.data),
				};
			default: {
				const unexpected: never = key;
				return unexpected;
			}
		}
	}

	function clockOf(value: unknown): string | null {
		if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null;
		return new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	}

	/** The weather card's issued and alerts times for its header, local time. */
	function weatherTimes(data: unknown): string | null {
		if (typeof data !== 'object' || data === null) return null;
		const record = data as Record<string, unknown>;
		const issued = clockOf(record.issuedAt);
		const alerts = clockOf(record.alertsAt);
		const parts = [issued, alerts === null ? null : `alerts ${alerts}`].filter((part) => part !== null);
		return parts.length === 0 ? null : parts.join(' · ');
	}

	function viewsFor(morning: MorningDeck, now: Date): CardView[] {
		return CARDS.map((card) => cardView(morning, card.key, card.title, now));
	}

	/**
	 * A place name stays whole (NEWS-327): its row header is at least as wide as its
	 * longest word, up to 14 characters. A longer unspaced string still wraps.
	 */
	export function placeMinWidth(name: string): string {
		const longest = Math.max(0, ...name.split(/\s+/).map((word) => word.length));
		return `${Math.min(longest, 14) + 0.5}ch`;
	}
</script>

<script lang="ts">
	import { FIT_OPEN_MS, fitTimerArmed, markerPutInit, readUpToOnUserScroll } from './timelineClear';
	import { SCROLL_KEYS_VERTICAL, trackUserScroll } from './userScroll';
	import { goto } from '$app/navigation';

	/**
	 * NEWS-368: the whole card opens its detail page. A click on a link or control
	 * inside the card, a modified click, or a click that ends a text selection does not.
	 */
	function openCard(event: MouseEvent, href: string | null): void {
		if (href === null || event.defaultPrevented || event.button !== 0) return;
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		const target = event.target;
		if (target instanceof Element && target.closest('a, button, input, select, textarea, summary')) return;
		const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
		if (selection !== null && !selection.isCollapsed && selection.toString() !== '') return;
		void goto(href);
	}

	interface Props {
		morning: MorningDeck;
		/** Signed in with an account: only then is a read place written. */
		hasAccount?: boolean;
		/** The trackers line shows Weather +1 for this card. */
		weatherNew?: boolean;
		/** The weather read place was written (NEWS-347). */
		onWeatherCleared?: () => void;
		/**
		 * Home's slim strip (NEWS-382): BLUF and OSINT keep two sentences, Weather shows the first
		 * three places (now and today) and the first alert, Market shows only its quotes. The full
		 * text stays on each card's page.
		 */
		strip?: boolean;
		/**
		 * The Market series (NEWS-385), read after mount. Null is not read yet or a failed read:
		 * the strip then shows each figure alone in the same space. Only the strip draws lines.
		 */
		marketSeries?: MarketSeriesView | null;
	}

	let {
		morning,
		hasAccount = false,
		weatherNew = false,
		onWeatherCleared = () => {},
		strip = false,
		marketSeries = null,
	}: Props = $props();

	const STRIP_PLACES = 3;
	const STRIP_SENTENCES = 2;

	function bodyText(body: string): string {
		return strip ? firstSentences(body, STRIP_SENTENCES) : body;
	}

	function firstAlert(grid: WeatherGridView): string | null {
		return grid.locations.find((location) => location.alert !== null)?.alert ?? null;
	}

	const views = $derived(viewsFor(morning, new Date()));

	/**
	 * NEWS-347: the Weather +1 clears under the CFP rule. A scroll the reader makes that
	 * carries the card's bottom past the top of the screen, or reaching the end of the page,
	 * or five seconds on a page that cannot scroll, writes the card's `postedAt`. Loading
	 * the page or the Weather pill's jump writes nothing.
	 */
	$effect(() => {
		const card = morning.weather;
		if (!hasAccount || !weatherNew || card === null) return;
		const entries = [{ id: card.id, occurredAt: card.postedAt }];
		let alive = true;
		let done = false;
		let inFlight = false;
		let fitTimer: number | null = null;
		let bottomBefore = Number.NaN;

		const scrollSpan = (): number => {
			const root = document.documentElement;
			return root.scrollHeight - root.clientHeight;
		};
		const scrollRoom = (): number => scrollSpan() - document.documentElement.scrollTop;
		const edgeBottom = (): number | null => {
			const el = document.getElementById('morning-weather');
			return el instanceof HTMLElement ? el.getBoundingClientRect().bottom : null;
		};

		const send = async (keepalive = false): Promise<void> => {
			if (done || inFlight) return;
			inFlight = true;
			let ok = false;
			try {
				const response = await fetch(apiUrl('/api/weather/read-marker'), markerPutInit({ readUpTo: card.postedAt }, keepalive));
				ok = response.ok;
			} catch {
				ok = false;
			}
			inFlight = false;
			if (!alive || !ok) return;
			done = true;
			onWeatherCleared();
		};

		const onWindowScroll = (): void => {
			const bottomAfter = edgeBottom();
			if (bottomAfter === null) return;
			if (!user.gesture || done) {
				bottomBefore = bottomAfter;
				return;
			}
			const time = readUpToOnUserScroll({
				hasAccount,
				entryQuery: false,
				entries,
				readUpTo: null,
				bottomBefore: Number.isNaN(bottomBefore) ? bottomAfter : bottomBefore,
				bottomAfter,
				viewportTop: 0,
				scrollRoom: scrollRoom(),
				userScroll: true,
				pointerDrag: user.pointerDrag,
				scrollSpan: scrollSpan(),
			});
			bottomBefore = bottomAfter;
			user.hold();
			if (time !== null) void send();
		};

		bottomBefore = edgeBottom() ?? Number.NaN;
		if (fitTimerArmed({ hasAccount, entries, readUpTo: null, scrollSpan: scrollSpan() })) {
			fitTimer = window.setTimeout(() => {
				fitTimer = null;
				// The page may have grown since it opened (My topics loads later): check again.
				if (fitTimerArmed({ hasAccount, entries, readUpTo: null, scrollSpan: scrollSpan() })) void send();
			}, FIT_OPEN_MS);
		}
		const user = trackUserScroll({ keys: SCROLL_KEYS_VERTICAL, keyIgnore: 'controls' });
		window.addEventListener('scroll', onWindowScroll, { passive: true });

		return () => {
			alive = false;
			user.stop();
			if (fitTimer !== null) window.clearTimeout(fitTimer);
			window.removeEventListener('scroll', onWindowScroll);
		};
	});
</script>

<div class="row" class:strip data-strip={strip ? 'true' : undefined}>
{#each views as view (view.title)}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions, a11y_no_static_element_interactions -->
	<section
		id={view.title === 'Weather' ? 'morning-weather' : undefined}
		class:linked={view.href !== null}
		onclick={(event) => openCard(event, view.href)}
	>
		<div class="card-head">
			<h3>{view.title}</h3>
			{#if (view.kind === 'weather' && weatherNew) || view.times}
				<span class="times">·{#if view.kind === 'weather' && weatherNew} <span class="plus">+1</span>{/if}{#if view.times}{' '}{view.times}{/if}</span>
			{/if}
		</div>
		{#if view.kind === 'empty'}
			<p>nothing yet</p>
		{:else}
			{#if view.stale !== null}
				<p class="mono" data-tone="stale">latest on file: {view.stale}</p>
			{/if}
			{#if view.kind === 'bluf' && view.body !== null}
				<p>{bodyText(view.body)}</p>
			{:else if view.kind === 'weather' && view.grid !== null && strip}
				{@const alert = firstAlert(view.grid)}
				<div class="places mono">
					{#each view.grid.locations.slice(0, STRIP_PLACES) as location, index (`${location.name}-${index}`)}
						{@const today = location.cells[0] ?? null}
						<span class="place">{location.name}</span>
						<span data-tone="dim">{location.nowTemp === null ? '' : `${location.nowTemp}° now`}</span>
						<span data-today>{#if today !== null}<span class="hi">{today.high}</span><span class="lo" data-tone={today.cold ? 'cold' : undefined}>{today.low}</span>{/if}</span>
					{/each}
				</div>
				{#if alert !== null}
					<p class="mono" data-tone="alert">{alert}</p>
				{/if}
			{:else if view.kind === 'weather' && view.grid !== null}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="table-wrap" role="region" aria-label="Weather forecast" tabindex="0">
				<table>
					<thead>
						<tr>
							<td></td>
							{#each view.grid.headings as heading, index (index)}
								<th scope="col">{heading}</th>
							{/each}
						</tr>
					</thead>
					{#each view.grid.locations as location, index (`${location.name}-${index}`)}
						<tbody>
							<tr>
								<th scope="row" style:min-width={placeMinWidth(location.name)}>{location.name}</th>
								{#each location.cells as cell, cellIndex (`${location.name}-${cellIndex}`)}
									<td class="cell">{#if cell !== null}<span class="hi">{cell.high}</span><span class="lo" data-tone={cell.cold ? 'cold' : undefined}>{cell.low}</span>{/if}</td>
								{/each}
							</tr>
							{#if location.now !== null || location.alert !== null || location.note !== null}
								<tr>
									<td class="detail" colspan={view.grid.headings.length + 1}>
										{#if location.now !== null}
											<p class="mono" data-tone="dim">{location.now}</p>
										{/if}
										{#if location.alert !== null}
											<p class="mono" data-tone="alert">{location.alert}</p>
										{:else if location.note !== null}
											<p class="mono" data-tone="dim">{location.note}</p>
										{/if}
									</td>
								</tr>
							{/if}
						</tbody>
					{/each}
				</table>
				</div>
			{:else if view.kind === 'market'}
				{#if view.body !== null && (!strip || (view.sp === null && view.nasdaq === null && view.vix === null))}
					<p>{bodyText(view.body)}</p>
				{/if}
				{#if view.sp !== null}
					<p class="mono quote-line"><span class="q"><span>{view.sp.value}</span>{#if view.sp.change !== null}{' '}<span data-tone={view.sp.change.down ? 'down' : undefined}>{view.sp.change.text}</span>{/if}{#if strip}<Sparkline label="S&P" days={marketSeries?.days ?? []} values={marketSeries?.quotes['S&P'] ?? []} />{/if}</span></p>
				{/if}
				{#if view.nasdaq !== null || view.vix !== null}
					<p class="mono quote-line">
						{#if view.nasdaq !== null}<span class="q"><span data-tone={view.nasdaq.down ? 'down' : undefined}>Nasdaq {view.nasdaq.text}</span>{#if strip}<Sparkline label="Nasdaq" days={marketSeries?.days ?? []} values={marketSeries?.quotes.Nasdaq ?? []} />{/if}</span>{/if}{#if view.nasdaq !== null && view.vix !== null}{'  '}{/if}{#if view.vix !== null}<span class="q"><span>{view.vix}</span>{#if strip}<Sparkline label="VIX" days={marketSeries?.days ?? []} values={marketSeries?.quotes.VIX ?? []} />{/if}</span>{/if}
					</p>
				{/if}
				{#if view.notes.length > 0 && !strip}
					<div class="notes mono" data-tone="dim">
						{#each view.notes as note, index (`note-${index}`)}
							<p>{note}</p>
						{/each}
					</div>
				{/if}
			{:else if view.kind === 'osint'}
				{#if view.body !== null}
					<p>{bodyText(view.body)}</p>
				{/if}
				{#if view.watch !== null}
					<p class="mono" data-tone="dim">{view.watch}</p>
				{/if}
			{/if}
			{#if view.kind === 'weather' && view.grid !== null}
				<p class="credit"><a href={OPEN_METEO.href} target="_blank" rel="noopener noreferrer">{OPEN_METEO.text}</a></p>
			{/if}
			{#if view.href !== null}
				<a class="full" href={view.href}>Full page{view.fullPage} <span aria-hidden="true">›</span></a>
			{/if}
		{/if}
	</section>
{/each}
</div>

<style>
	/* The Weather card is wider than the other three, as in the mockup (NEWS-327). */
	.row {
		/* The Geist palette and the shell's own accents, as tokens (NEWS-373). */
		--blue: #8fb0ff;
		--red: #f0585d;
		--amber: #f2a93b;
		--dim: #8b8b93;
		--line: #242428;
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.45fr) minmax(0, 1fr) minmax(0, 1fr);
		gap: 1rem;
		align-items: start;
	}

	/* Boxed cards, as the Round 2 mockup draws them (NEWS-340). */
	section {
		min-width: 0;
		box-sizing: border-box;
		padding: 0.9rem 1rem 1rem;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
	}

	/* NEWS-368: the whole card opens its detail page; the keyboard uses "Full page ›". */
	section.linked {
		cursor: pointer;
	}

	section.linked:hover {
		border-color: #34343a;
	}

	/* The link line sits under a hairline, in blue (NEWS-373). */
	.full {
		display: flex;
		align-items: center;
		min-height: 2rem;
		margin-top: 0.6rem;
		border-top: 1px solid var(--line);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: var(--blue);
		text-decoration: none;
	}

	.full:hover,
	.full:focus-visible {
		color: var(--blue);
		text-decoration: underline;
	}

	/* The source's own link, beside its data (NEWS-551). */
	.credit {
		margin: 0.45rem 0 0;
		font-size: 0.72rem;
	}

	.credit a {
		color: var(--dim);
	}

	@media (max-width: 39.99rem) {
		.full {
			min-height: 2.75rem;
		}

		/* A finger's height to tap, without pushing the card apart. */
		.credit a {
			display: inline-block;
			padding: 0.5rem 0;
		}

		.credit {
			margin: 0;
		}
	}

	.card-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.2rem 0.4rem;
		margin: 0 0 0.6rem;
	}

	.card-head h3 {
		margin: 0;
	}

	.times {
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: var(--dim);
	}

	.plus {
		color: var(--blue);
	}

	h3 {
		font-family: var(--font-mono);
		margin: 0 0 0.45rem;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--dim);
	}

	p {
		margin: 0.2rem 0;
		overflow-wrap: anywhere;
	}

	.table-wrap {
		max-width: 100%;
		overflow-x: auto;
	}

	table {
		border-collapse: collapse;
		width: 100%;
		font-size: 0.8rem;
	}

	th,
	td {
		padding: 0.15rem 0.35rem 0.15rem 0;
		font-weight: 500;
		text-align: left;
	}

	th[scope='row'] {
		overflow-wrap: anywhere;
	}

	/* Day headings are dim, with a hairline under them and between places. */
	th[scope='col'] {
		color: var(--dim);
		border-bottom: 1px solid var(--line);
	}

	tbody tr:first-child > th,
	tbody tr:first-child > td {
		border-top: 1px solid var(--line);
	}

	.hi {
		color: #ededed;
	}

	.lo {
		color: var(--dim);
	}

	.lo[data-tone='cold'] {
		color: var(--blue);
	}

	th[scope='col'],
	.cell {
		white-space: nowrap;
	}

	.detail p {
		width: 0;
		min-width: 100%;
		overflow-wrap: anywhere;
	}

	/* Geist Mono data text, and its tones (NEWS-373). */
	.mono {
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	[data-tone='dim'] {
		color: var(--dim);
	}

	[data-tone='alert'],
	[data-tone='stale'] {
		color: var(--amber);
	}

	[data-tone='down'] {
		color: var(--red);
	}

	/* NEWS-385: a figure and its line stay together; a narrow card wraps between figures. */
	.quote-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.15rem 0.9rem;
	}

	.q {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		white-space: nowrap;
	}

	.notes {
		margin: 0.2rem 0;
	}

	.notes p {
		margin: 0;
	}

	/* Two columns before the weather table would have to scroll inside a four-column card. */
	@media (max-width: 72rem) {
		.row {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
	}

	/* Must stay after the 72rem block: both match below 44rem and the later rule wins. */
	@media (max-width: 43.99rem) {
		.row {
			grid-template-columns: minmax(0, 1fr);
			row-gap: 0.75rem;
		}
	}

	/* NEWS-344 (Dec 8): under 360px a tighter card and table, so the four-day table fits
	   its card at 320px. Nothing changes at 375px and up. */
	@media (max-width: 22.49rem) {
		section {
			padding: 0.75rem 0.6rem 0.8rem;
		}

		table {
			font-size: 0.72rem;
		}

		th,
		td {
			padding-right: 0.2rem;
		}
	}

	/* Home's slim strip (NEWS-382): the first three places, now and today, in one small grid. */
	.places {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		gap: 0.2rem 0.75rem;
		margin: 0.35rem 0 0;
		font-size: 0.78rem;
	}

	.place {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.strip section {
		padding: 0.75rem 0.9rem 0.8rem;
	}

	.strip p:not(.mono, .credit) {
		font-size: 0.85rem;
	}
</style>
