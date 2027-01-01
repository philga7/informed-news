/**
 * The Morning detail page (NEWS-368): one card's post for one ET day, from
 * `GET /api/morning/<card>/<date>` (NEWS-367). Pure helpers: check the answer,
 * label days and times, and shape each card's own block, its sections and the
 * 7-day strip. The Round 3 mockup (`news-225-mockup-round3-detail.pdf`) draws it.
 */

export const MORNING_CARDS = ['bluf', 'weather', 'market', 'osint'] as const;
export type MorningCard = (typeof MORNING_CARDS)[number];

/**
 * The cards still posted. The BLUF (NEWS-559) and the OSINT brief (NEWS-419) ended: their past days
 * keep their pages, but only a past BLUF's page links to an OSINT brief.
 */
export const CURRENT_CARDS = ['weather', 'market'] as const satisfies readonly MorningCard[];

/** The cards a past BLUF was built from. */
export const BLUF_CARDS = ['weather', 'market', 'osint'] as const satisfies readonly MorningCard[];

/** True for a card that is no longer written. */
export function isEndedCard(card: MorningCard): boolean {
	return !(CURRENT_CARDS as readonly string[]).includes(card);
}

/** The card names as the Morning row titles them. */
export const CARD_TITLE: Record<MorningCard, string> = {
	bluf: 'BLUF',
	weather: 'Weather',
	market: 'Market brief',
	osint: 'OSINT brief',
};

/** Short names for the card switch pills. */
export const CARD_PILL: Record<MorningCard, string> = {
	bluf: 'BLUF',
	weather: 'Weather',
	market: 'Market',
	osint: 'OSINT',
};

const ZONE = 'America/New_York';
const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
/** The same rule as the server's morningDayOfId (NEWS-367): `[<prefix>:]<card>:<YYYY-MM-DD>[:c<n>]`. */
const ID_DAY = /^(?:.*:)?(bluf|weather|market|osint):([1-9]\d{3}-\d{2}-\d{2})(?::c[1-9]\d*)?$/;
const HTTP_URL = /^https?:\/\//;

export type BreakingRow = {
	id: string;
	occurredAt: string;
	headline: string;
	sourceName: string | null;
	via: string | null;
	/** A second report of the event; `via` is then its link text (NEWS-553). */
	viaUrl?: string;
	/** Set when no one but the admin gets this item. */
	adminOnly?: true;
	url: string | null;
	storyId: string | null;
	entryId: string | null;
	removed?: { text: string };
};

export type MorningAnswer = {
	card: MorningCard;
	requestedDate: string;
	date: string;
	asOf: boolean;
	item: { id: string; body: string; link: string | null; postedAt: string; data: unknown };
	writtenBy: { name: string } | null;
	prevDate: string | null;
	nextDate: string | null;
	sameDay: Partial<Record<MorningCard, string | null>>;
	recentDays: string[];
	breaking?: BreakingRow[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOrNull(value: unknown): string | null {
	return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function finiteNumber(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function isMorningCard(value: string): value is MorningCard {
	return (MORNING_CARDS as readonly string[]).includes(value);
}

/** A real calendar date, `YYYY-MM-DD`. */
export function isCalendarDate(value: string): boolean {
	if (!DATE_SHAPE.test(value)) return false;
	const parsed = Date.parse(`${value}T00:00:00Z`);
	return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function isDateOrNull(value: unknown): boolean {
	return value === null || (typeof value === 'string' && isCalendarDate(value));
}

function isBreakingRow(value: unknown): value is BreakingRow {
	return (
		isRecord(value) &&
		typeof value.id === 'string' &&
		typeof value.occurredAt === 'string' &&
		typeof value.headline === 'string' &&
		(value.storyId === null || typeof value.storyId === 'string') &&
		(value.entryId === null || typeof value.entryId === 'string')
	);
}

/** Check the read's answer; anything else is drawn as "data unavailable". */
export function isMorningAnswer(value: unknown): value is MorningAnswer {
	if (!isRecord(value)) return false;
	if (typeof value.card !== 'string' || !isMorningCard(value.card)) return false;
	if (typeof value.requestedDate !== 'string' || !isCalendarDate(value.requestedDate)) return false;
	if (typeof value.date !== 'string' || !isCalendarDate(value.date)) return false;
	if (typeof value.asOf !== 'boolean') return false;
	const item = value.item;
	if (!isRecord(item) || typeof item.id !== 'string' || typeof item.body !== 'string') return false;
	if (typeof item.postedAt !== 'string' || Number.isNaN(Date.parse(item.postedAt))) return false;
	if (item.link !== null && typeof item.link !== 'string') return false;
	const writer = value.writtenBy;
	if (writer !== null && !(isRecord(writer) && typeof writer.name === 'string')) return false;
	if (!isDateOrNull(value.prevDate) || !isDateOrNull(value.nextDate)) return false;
	if (!isRecord(value.sameDay)) return false;
	for (const day of Object.values(value.sameDay)) if (!isDateOrNull(day)) return false;
	if (!Array.isArray(value.recentDays) || !value.recentDays.every((d) => typeof d === 'string' && isCalendarDate(d))) {
		return false;
	}
	if (value.breaking !== undefined && !(Array.isArray(value.breaking) && value.breaking.every(isBreakingRow))) {
		return false;
	}
	return true;
}

/** "Thu Nov 12" for a calendar date. UTC, so the date itself does not move. */
export function dayLabel(date: string): string {
	const at = new Date(`${date}T12:00:00Z`);
	const weekday = at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
	const month = at.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
	return `${weekday} ${month} ${at.getUTCDate()}`;
}

/** "7:00 AM ET": a time in New York, where the Morning cards are posted. */
export function etTime(iso: string): string {
	const time = new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: ZONE });
	return `${time} ET`;
}

/** The America/New_York date of an instant. */
export function etDateOf(instant: Date): string {
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone: ZONE,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	}).formatToParts(instant);
	const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
	return `${part('year')}-${part('month')}-${part('day')}`;
}

export function morningHref(card: MorningCard, date: string): string {
	return `/shell/morning/${card}/${date}`;
}

/**
 * Where a Morning card on the dashboard links (NEWS-368): the day its post names in
 * its id, so "latest on file: Tue" opens Tue. An id with no day falls back to the
 * post's New York date; the page then shows that card's latest post on or before it.
 */
export function cardPageHref(card: MorningCard, item: { id: string; postedAt: string }): string | null {
	const day = idDay(card, item.id);
	if (day !== null) return morningHref(card, day);
	const posted = new Date(item.postedAt);
	if (Number.isNaN(posted.getTime())) return null;
	return morningHref(card, etDateOf(posted));
}

/**
 * The day a post covers, from its id (`[<prefix>:]<card>:<YYYY-MM-DD>[:c<n>]`), or null when the
 * id names none. A correction keeps its day even when it is posted later (NEWS-396).
 */
export function idDay(card: MorningCard, id: string): string | null {
	const match = ID_DAY.exec(id);
	return match !== null && match[1] === card && isCalendarDate(match[2] ?? '') ? (match[2] ?? null) : null;
}

/** A correction's id ends `:c<n>` (Grok Bot's export brief); it replaces the day's earlier post. */
export function isCorrectionId(id: string): boolean {
	return /:c[1-9]\d*$/.test(id);
}

/** An http(s) address to link, or null to show plain text. */
export function safeHref(url: unknown): string | null {
	return typeof url === 'string' && HTTP_URL.test(url) ? url : null;
}

export type SectionView = {
	heading: string;
	paragraphs: string[];
	sources: { label: string; href: string | null }[];
};

/** `data.sections` as sent: a newline starts a paragraph; text is never read as HTML. */
export function sectionsOf(data: unknown): SectionView[] {
	if (!isRecord(data) || !Array.isArray(data.sections)) return [];
	const out: SectionView[] = [];
	for (const raw of data.sections) {
		if (!isRecord(raw)) continue;
		const heading = textOrNull(raw.heading);
		const body = textOrNull(raw.body);
		if (heading === null || body === null) continue;
		const sources: SectionView['sources'] = [];
		if (Array.isArray(raw.sources)) {
			for (const source of raw.sources) {
				if (!isRecord(source)) continue;
				const label = textOrNull(source.label);
				if (label !== null) sources.push({ label, href: safeHref(source.url) });
			}
		}
		const paragraphs = body
			.split(/\n+/)
			.map((line) => line.trim())
			.filter((line) => line !== '');
		out.push({ heading, paragraphs, sources });
	}
	return out;
}

export type StripDay = { date: string; weekday: string; dayOfMonth: string; posted: boolean; current: boolean };

/**
 * The 7-day strip (NEWS-368): the 7 days ending at the requested date. A day with a
 * post is solid; one without is dashed and opens the latest earlier day with "as of".
 */
export function recentStrip(requestedDate: string, recentDays: readonly string[]): StripDay[] {
	const posted = new Set(recentDays);
	const days: StripDay[] = [];
	for (let back = 6; back >= 0; back -= 1) {
		const day = new Date(`${requestedDate}T12:00:00Z`);
		day.setUTCDate(day.getUTCDate() - back);
		const date = day.toISOString().slice(0, 10);
		days.push({
			date,
			weekday: day.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
			dayOfMonth: date.slice(8, 10),
			posted: posted.has(date),
			current: date === requestedDate,
		});
	}
	return days;
}

export type WeatherPlace = {
	name: string;
	now: string | null;
	cells: (string | null)[];
	alert: string | null;
	note: string | null;
};

export type WeatherView = { unit: string; headings: { weekday: string; day: string }[]; places: WeatherPlace[] };

/** The full forecast grid: every place and every day sent (up to 12 × 10). */
export function weatherView(data: unknown): WeatherView | null {
	if (!isRecord(data) || !Array.isArray(data.days) || !Array.isArray(data.locations)) return null;
	const headings: WeatherView['headings'] = [];
	for (const day of data.days) {
		if (typeof day !== 'string' || !isCalendarDate(day)) return null;
		const at = new Date(`${day}T12:00:00Z`);
		headings.push({
			weekday: at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
			day: day.slice(8, 10),
		});
	}
	const places: WeatherPlace[] = [];
	for (const raw of data.locations) {
		if (!isRecord(raw)) continue;
		const name = textOrNull(raw.name);
		if (name === null) continue;
		const rawDays = Array.isArray(raw.days) ? raw.days : [];
		const cells = headings.map((_, index) => {
			const cell = rawDays[index];
			const high = isRecord(cell) ? finiteNumber(cell.high) : null;
			const low = isRecord(cell) ? finiteNumber(cell.low) : null;
			return high === null || low === null ? null : `${high}/${low}`;
		});
		let now: string | null = null;
		if (isRecord(raw.now)) {
			const temp = finiteNumber(raw.now.temp);
			if (temp !== null) {
				const parts = [`${temp}°`];
				const conditions = textOrNull(raw.now.conditions);
				if (conditions !== null) parts.push(conditions);
				const rain = finiteNumber(raw.now.rainChancePct);
				now = parts.join(' ') + (rain === null ? '' : ` · rain ${rain}%`);
			}
		}
		const alert = textOrNull(raw.alert);
		places.push({ name, now, cells, alert, note: textOrNull(raw.note) });
	}
	const unit = data.unit === 'C' ? '°C' : '°F';
	return { unit, headings, places };
}

export type QuoteRow = { label: string; value: string; change: string | null; onCard: boolean };
export type MarketView = { quotes: QuoteRow[]; notes: string[] };

/** The quotes the dashboard's Market card shows (NEWS-269). */
const ON_CARD = new Set(['S&P', 'Nasdaq', 'VIX']);

function grouped(value: number): string {
	return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function changeText(change: number): string {
	const sign = change < 0 ? '-' : '+';
	return `${sign}${grouped(Math.abs(change))}%`;
}

/** Every quote and every note, with S&P, Nasdaq and VIX marked "on card". */
export function marketView(data: unknown): MarketView {
	const quotes: QuoteRow[] = [];
	const notes: string[] = [];
	if (!isRecord(data)) return { quotes, notes };
	if (Array.isArray(data.quotes)) {
		for (const raw of data.quotes) {
			if (!isRecord(raw)) continue;
			const label = textOrNull(raw.label);
			const value = finiteNumber(raw.value);
			if (label === null || value === null) continue;
			const change = finiteNumber(raw.changePct);
			quotes.push({ label, value: grouped(value), change: change === null ? null : changeText(change), onCard: ON_CARD.has(label) });
		}
	}
	if (Array.isArray(data.notes)) {
		for (const note of data.notes) if (textOrNull(note) !== null) notes.push(note as string);
	}
	return { quotes, notes };
}

/**
 * "On the card": the short version as the dashboard card has it, so the page reads on
 * its own. Weather's card shows only the grid, so its written summary shows here.
 */
export function onTheCard(card: MorningCard, item: { body: string; data: unknown }): string[] {
	const lines = [item.body];
	if (card === 'osint' && isRecord(item.data)) {
		const watch = textOrNull(item.data.watch);
		if (watch !== null) lines.push(`Watch: ${watch}`);
	}
	if (card === 'market') {
		const { quotes } = marketView(item.data);
		const pick = (label: string) => quotes.find((quote) => quote.label === label) ?? null;
		const parts: string[] = [];
		const sp = pick('S&P');
		if (sp !== null) parts.push(`S&P ${sp.value}${sp.change === null ? '' : ` ${sp.change}`}`);
		const nasdaq = pick('Nasdaq');
		if (nasdaq !== null && nasdaq.change !== null) parts.push(`Nasdaq ${nasdaq.change}`);
		const vix = pick('VIX');
		if (vix !== null) parts.push(`VIX ${vix.value}`);
		if (parts.length > 0) lines.push(parts.join(' · '));
	}
	return lines.filter((line) => line.trim() !== '');
}

/** One line for another card on BLUF's page ("That day's cards"). */
export function cardSummary(card: MorningCard, item: { body: string; data: unknown }): string {
	if (card === 'weather') {
		const view = weatherView(item.data);
		if (view === null) return item.body;
		const count = view.places.length;
		const parts = [`${count} ${count === 1 ? 'place' : 'places'}`];
		const alerted = view.places.find((place) => place.alert !== null);
		if (alerted !== undefined) parts.push(`${alerted.alert} (${alerted.name})`);
		return parts.join(' · ');
	}
	return item.body;
}

/** The pills: this card first, then the others still posted, in the Morning row's order. */
export function pillOrder(card: MorningCard): MorningCard[] {
	return [card, ...CURRENT_CARDS.filter((other) => other !== card)];
}
