import { describe, expect, it } from 'vitest';
import {
	cardPageHref,
	cardSummary,
	dayLabel,
	etTime,
	isMorningAnswer,
	marketView,
	onTheCard,
	pillOrder,
	recentStrip,
	safeHref,
	sectionsOf,
	weatherView,
} from './morningModel';

export const ANSWER = {
	ok: true,
	card: 'osint',
	requestedDate: '2026-11-12',
	date: '2026-11-12',
	asOf: false,
	item: {
		id: 'grok:morning:osint:2026-11-12',
		body: 'Washington is pairing diplomacy with force protection on Iran.',
		link: null,
		postedAt: '2026-11-12T12:00:00.000Z',
		data: { watch: 'whether US aircraft return to UK bases.' },
	},
	writtenBy: { name: 'News Desk Bot' },
	prevDate: '2026-11-11',
	nextDate: null,
	sameDay: { bluf: '2026-11-12', weather: '2026-11-12', market: '2026-11-11' },
	recentDays: ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'],
};

describe('Morning detail page helpers (NEWS-368)', () => {
	it('accepts the read answer and refuses a malformed one', () => {
		expect(isMorningAnswer(ANSWER)).toBe(true);
		expect(isMorningAnswer({ ...ANSWER, card: 'sports' })).toBe(false);
		expect(isMorningAnswer({ ...ANSWER, date: '2026-02-30' })).toBe(false);
		expect(isMorningAnswer({ ...ANSWER, recentDays: ['x'] })).toBe(false);
		expect(isMorningAnswer({ ...ANSWER, writtenBy: { name: 3 } })).toBe(false);
		expect(isMorningAnswer({ ...ANSWER, breaking: [{ id: 'b' }] })).toBe(false);
		expect(isMorningAnswer({ ...ANSWER, writtenBy: null, breaking: [] })).toBe(true);
	});

	it('labels days in the calendar and posted times in New York, in any zone', () => {
		expect(dayLabel('2026-11-12')).toBe('Thu Nov 12');
		expect(dayLabel('2026-03-01')).toBe('Sun Mar 1');
		expect(etTime('2026-11-12T12:00:00.000Z')).toBe('7:00 AM ET');
		expect(etTime('2026-07-01T11:32:00.000Z')).toBe('7:32 AM ET');
	});

	it('links a dashboard card to the day its id names, else its New York posted date', () => {
		expect(cardPageHref('osint', { id: 'grok:morning:osint:2026-11-10', postedAt: '2026-11-12T12:00:00Z' })).toBe(
			'/shell/morning/osint/2026-11-10',
		);
		expect(cardPageHref('osint', { id: 'grok:morning:osint:2026-11-10:c1', postedAt: '2026-11-12T12:00:00Z' })).toBe(
			'/shell/morning/osint/2026-11-10',
		);
		// 11:30 PM ET on Nov 11 is Nov 12 in UTC.
		expect(cardPageHref('weather', { id: 'qa-weather-1', postedAt: '2026-11-12T04:30:00Z' })).toBe(
			'/shell/morning/weather/2026-11-11',
		);
		expect(cardPageHref('weather', { id: 'osint:2026-11-10', postedAt: '2026-11-12T12:00:00Z' })).toBe(
			'/shell/morning/weather/2026-11-12',
		);
		expect(cardPageHref('bluf', { id: 'x', postedAt: 'not a time' })).toBeNull();
	});

	it('reads sections as plain text, and links a source only when its url is http(s)', () => {
		const sections = sectionsOf({
			sections: [
				{
					heading: 'Intel',
					body: 'First paragraph.\n\nSecond <b>not bold</b>.',
					sources: [
						{ label: 'Reuters', url: 'https://example.com/r' },
						{ label: 'IRNA' },
						{ label: 'Bad', url: 'javascript:alert(1)' },
						{ label: 'Upper', url: 'HTTPS://example.com' },
					],
				},
				{ heading: '', body: 'skipped' },
			],
		});
		expect(sections).toEqual([
			{
				heading: 'Intel',
				paragraphs: ['First paragraph.', 'Second <b>not bold</b>.'],
				sources: [
					{ label: 'Reuters', href: 'https://example.com/r' },
					{ label: 'IRNA', href: null },
					{ label: 'Bad', href: null },
					{ label: 'Upper', href: null },
				],
			},
		]);
		expect(sectionsOf(null)).toEqual([]);
		expect(sectionsOf({ watch: 'x' })).toEqual([]);
		expect(safeHref('http://e.com')).toBe('http://e.com');
		expect(safeHref('ftp://e.com')).toBeNull();
	});

	it('builds the 7 days ending at the requested date, dashing days with no post', () => {
		const strip = recentStrip('2026-11-12', ['2026-11-09', '2026-11-12']);
		expect(strip.map((d) => `${d.weekday} ${d.dayOfMonth}${d.posted ? '' : '-'}${d.current ? '*' : ''}`)).toEqual([
			'Fri 06-',
			'Sat 07-',
			'Sun 08-',
			'Mon 09',
			'Tue 10-',
			'Wed 11-',
			'Thu 12*',
		]);
		expect(recentStrip('2026-03-01', []).map((d) => d.date)).toEqual([
			'2026-02-23', '2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', '2026-03-01',
		]);
		// Across the November DST change, the days still step one calendar day at a time.
		expect(recentStrip('2026-11-03', []).map((d) => d.date)).toEqual([
			'2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03',
		]);
	});

	it('shapes the full weather grid with now lines, alerts and notes', () => {
		const view = weatherView({
			unit: 'F',
			days: ['2026-11-12', '2026-11-13'],
			locations: [
				{ name: 'Jefferson', now: { temp: 52, conditions: 'clear', rainChancePct: 7 }, days: [{ high: 64, low: 54 }, { high: 55, low: 42 }], note: 'Fri night 35' },
				{ name: 'Dahlonega', days: [{ high: 57, low: 51 }], alert: 'Freeze Watch' },
			],
		});
		expect(view).toEqual({
			unit: '°F',
			headings: [
				{ weekday: 'Thu', day: '12' },
				{ weekday: 'Fri', day: '13' },
			],
			places: [
				{ name: 'Jefferson', now: '52° clear · rain 7%', cells: ['64/54', '55/42'], alert: null, note: 'Fri night 35' },
				{ name: 'Dahlonega', now: null, cells: ['57/51', null], alert: 'Freeze Watch', note: null },
			],
		});
		expect(weatherView({ days: ['Fri'], locations: [] })).toBeNull();
		expect(cardSummary('weather', { body: 'b', data: { unit: 'F', days: ['2026-11-12'], locations: [{ name: 'Dahlonega', days: [{ high: 1, low: 0 }], alert: 'Freeze Watch' }, { name: 'X', days: [{ high: 1, low: 0 }] }] } })).toBe(
			'2 places · Freeze Watch (Dahlonega)',
		);
	});

	it('lists every quote with the card three marked, and every note', () => {
		const view = marketView({
			quotes: [
				{ label: 'S&P', value: 7520.93, changePct: -0.38 },
				{ label: 'Dow', value: 48310.12, changePct: -0.21 },
				{ label: 'VIX', value: 18.65 },
			],
			notes: ['Needs attention: SPG, RSI 79.6, trim candidate.', 'Notable holding: NVDA +3.7% premarket.'],
		});
		expect(view.quotes).toEqual([
			{ label: 'S&P', value: '7,520.93', change: '-0.38%', onCard: true },
			{ label: 'Dow', value: '48,310.12', change: '-0.21%', onCard: false },
			{ label: 'VIX', value: '18.65', change: null, onCard: true },
		]);
		expect(view.notes).toHaveLength(2);
		expect(
			onTheCard('market', {
				body: 'Indices slipped.',
				data: { quotes: [{ label: 'S&P', value: 7520.93, changePct: -0.38 }, { label: 'Nasdaq', value: 1, changePct: -0.74 }, { label: 'VIX', value: 18.65 }] },
			}),
		).toEqual(['Indices slipped.', 'S&P 7,520.93 -0.38% · Nasdaq -0.74% · VIX 18.65']);
	});

	it('repeats the card short version, with the OSINT Watch line', () => {
		expect(onTheCard('osint', ANSWER.item)).toEqual([ANSWER.item.body, 'Watch: whether US aircraft return to UK bases.']);
		expect(onTheCard('bluf', { body: 'Freeze Watch for Lumpkin.', data: null })).toEqual(['Freeze Watch for Lumpkin.']);
	});

	it('puts this card first in the switch pills', () => {
		expect(pillOrder('osint')).toEqual(['osint', 'weather', 'market']);
		expect(pillOrder('weather')).toEqual(['weather', 'market']);
		// A past BLUF (NEWS-559) or OSINT brief (NEWS-419) still leads to the cards that go on; they do not lead back.
		expect(pillOrder('bluf')).toEqual(['bluf', 'weather', 'market']);
	});
});
