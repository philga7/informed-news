import { describe, expect, it } from 'vitest';
import {
	emptyEntryForm,
	entryFormFrom,
	entryPayload,
	entryProblem,
	isEntryFormDirty,
	isStoryFormDirty,
	localNow,
	storyPayload,
	isDatedAhead,
	showsAt,
	storedMoment,
} from './writeForm';

const NOW = new Date(2026, 11, 8, 10, 26, 30); // local Dec 8, 2026, 10:26:30

describe('localNow (NEWS-343)', () => {
	it('gives the local date and minute, zero-padded', () => {
		expect(localNow(new Date(2026, 0, 5, 7, 3))).toEqual({ date: '2026-01-05', time: '07:03' });
	});
});

describe('entryPayload', () => {
	it('sends a local date and time as UTC with time precision', () => {
		const form = { ...emptyEntryForm(NOW), headline: ' A filing ', label: 'reported' as const };
		const body = entryPayload(form);
		expect(body.precision).toBe('time');
		expect(body.occurredAt).toBe(new Date(2026, 11, 8, 10, 26).toISOString());
		expect(body.headline).toBe('A filing');
	});

	it('an empty time is a day-only entry', () => {
		const form = { ...emptyEntryForm(NOW), time: '', headline: 'x', label: 'official' as const };
		expect(entryPayload(form)).toMatchObject({ occurredAt: '2026-12-08', precision: 'day' });
	});

	it('splits bullets by line and tags by comma, drops empty sources, and names a correction', () => {
		const form = {
			...emptyEntryForm(NOW),
			headline: 'h',
			label: 'working' as const,
			body: '  ',
			changes: 'One\n\n Two \n',
			tags: 'Courts, , Filing ',
			sources: [
				{ url: ' https://a.example/x ', label: 'A' },
				{ url: '  ', label: 'ignored' },
			],
			corrects: 'e1',
		};
		expect(entryPayload(form)).toEqual({
			occurredAt: new Date(2026, 11, 8, 10, 26).toISOString(),
			precision: 'time',
			headline: 'h',
			label: 'working',
			body: null,
			changes: ['One', 'Two'],
			tags: ['Courts', 'Filing'],
			sources: [{ url: 'https://a.example/x', label: 'A' }],
			corrects: 'e1',
		});
	});
});

describe('entryProblem: the required fields and the future-time rule (DECISIONS 2026-12-08)', () => {
	const ok = { ...emptyEntryForm(NOW), headline: 'h', label: 'reported' as const };

	it('needs a date, a label and a headline', () => {
		expect(entryProblem({ ...ok, date: '' }, NOW)).toBe('Enter a date.');
		expect(entryProblem({ ...ok, label: '' }, NOW)).toBe('Choose a label.');
		expect(entryProblem({ ...ok, headline: '  ' }, NOW)).toBe('Enter a headline.');
		expect(entryProblem(ok, NOW)).toBeNull();
	});

	it('refuses a time more than 2 minutes ahead and a date after today', () => {
		expect(entryProblem({ ...ok, time: '10:28' }, NOW)).toBeNull();
		expect(entryProblem({ ...ok, time: '10:30' }, NOW)).toBe('That time is in the future.');
		expect(entryProblem({ ...ok, time: '', date: '2026-12-08' }, NOW)).toBeNull();
		expect(entryProblem({ ...ok, time: '', date: '2026-12-09' }, NOW)).toBe('That date is in the future.');
	});

	it('lets a correction keep the date it starts with, but not move further ahead (NEWS-361)', () => {
		const ahead = { ...ok, time: '', date: '2026-12-09' };
		expect(entryProblem(ahead, NOW, ahead)).toBeNull();
		expect(entryProblem({ ...ahead, date: '2026-12-10' }, NOW, ahead)).toBe('That date is in the future.');
	});

	it('refuses a source link that is not http or https', () => {
		expect(entryProblem({ ...ok, sources: [{ url: 'ftp://x', label: '' }] }, NOW)).toBe(
			'A source link must start with http:// or https://.',
		);
	});
});

describe('dirty checks: unsaved typing warns before leaving', () => {
	it('a fresh entry form is clean; any typing makes it dirty', () => {
		const fresh = emptyEntryForm(NOW);
		expect(isEntryFormDirty(fresh, fresh)).toBe(false);
		expect(isEntryFormDirty({ ...fresh, headline: 'x' }, fresh)).toBe(true);
		expect(isEntryFormDirty({ ...fresh, sources: [...fresh.sources, { url: '', label: '' }] }, fresh)).toBe(false);
	});

	it('a story form compares with what it started from', () => {
		const start = { title: 'T', status: 'developing' as const, nowSummary: '', categoryIds: ['a'] };
		expect(isStoryFormDirty({ ...start }, start)).toBe(false);
		expect(isStoryFormDirty({ ...start, categoryIds: ['a', 'b'] }, start)).toBe(true);
		expect(isStoryFormDirty({ ...start, title: 'T2' }, start)).toBe(true);
	});
});

describe('entryFormFrom: Correct fills the form from the old entry', () => {
	it('copies its fields and names it', () => {
		const form = entryFormFrom(
			{
				id: 'e1',
				occurredAt: new Date(2026, 11, 7, 9, 0).toISOString(),
				precision: 'time',
				label: 'single_outlet',
				headline: 'Old',
				body: 'b',
				changes: ['c1', 'c2'],
				citations: [{ outlet: 'Reuters', url: 'https://r.example/1' }],
				tags: [{ slug: 'x', name: 'X' }],
			},
			NOW,
		);
		expect(form).toMatchObject({
			date: '2026-12-07',
			time: '09:00',
			label: 'single_outlet',
			headline: 'Old',
			body: 'b',
			changes: 'c1\nc2',
			tags: 'X',
			sources: [{ url: 'https://r.example/1', label: 'Reuters' }],
			corrects: 'e1',
		});
	});

	const old = {
		id: 'e3', occurredAt: '2026-12-07T00:00:00.000Z', precision: 'day' as const, label: 'official' as const, headline: 'D', body: null, changes: [],
		citations: [{ outlet: 'Reuters', url: 'https://r.example/1' }], tags: [],
		artifacts: [
			{ id: 'b', type: 'Filing', title: 'Complaint', issuer: 'District Court', url: 'https://court.example/b', date: null, reference: '24-cv-1' },
			{ id: 'gone', removed: { text: 'Removed on 2026-12-26: wrong' } },
			{ id: 'a', type: 'report', title: 'Report', issuer: 'IAEA', url: 'https://iaea.example/1', date: null, reference: null },
		],
	};

	it("carries the old entry's live artifacts as artifacts, in order, and only its citations as sources (NEWS-517)", () => {
		const form = entryFormFrom(old, NOW);
		expect(form.artifacts).toEqual([
			{ id: 'b', title: 'Complaint (24-cv-1)' },
			{ id: 'a', title: 'Report' },
		]);
		expect(form.sources).toEqual([{ url: 'https://r.example/1', label: 'Reuters' }]);
		expect(entryPayload(form).artifactIds).toEqual(['b', 'a']);
	});

	it('leaving an artifact out drops its id and counts as an unsaved change (NEWS-517)', () => {
		const start = entryFormFrom(old, NOW);
		expect(isEntryFormDirty({ ...start }, start)).toBe(false);
		const left = { ...start, artifacts: start.artifacts.filter((artifact) => artifact.id !== 'b') };
		expect(isEntryFormDirty(left, start)).toBe(true);
		expect(entryPayload(left).artifactIds).toEqual(['a']);
	});

	it('sends no artifactIds when there are none, so an older server still takes the entry (NEWS-517)', () => {
		const form = entryFormFrom({ ...old, artifacts: undefined }, NOW);
		expect(form.artifacts).toEqual([]);
		expect(entryPayload(form)).not.toHaveProperty('artifactIds');
		expect(entryPayload({ ...entryFormFrom(old, NOW), artifacts: [] })).not.toHaveProperty('artifactIds');
		expect(entryPayload(emptyEntryForm(NOW))).not.toHaveProperty('artifactIds');
	});

	it('a day entry keeps its UTC calendar day and no time', () => {
		const form = entryFormFrom(
			{ id: 'e2', occurredAt: '2026-12-07T00:00:00.000Z', precision: 'day', label: 'official', headline: 'D', body: null, changes: [], citations: [], tags: [] },
			NOW,
		);
		expect(form.date).toBe('2026-12-07');
		expect(form.time).toBe('');
	});
});

describe('storyPayload', () => {
	it('trims and sends an empty summary as null', () => {
		expect(storyPayload({ title: ' T ', status: 'active', nowSummary: ' ', categoryIds: ['a'] })).toEqual({
			title: 'T',
			status: 'active',
			nowSummary: null,
			categoryIds: ['a'],
		});
	});
});

describe('isDatedAhead (NEWS-344)', () => {
	const now = new Date('2026-12-08T23:00:00.000Z');
	const form = (date: string, time: string) => ({ ...emptyEntryForm(now), date, time });

	it('is true only for a moment stored after now', () => {
		const at = new Date(now.getTime() + 60_000);
		const pad = (n: number) => String(n).padStart(2, '0');
		const localDate = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
		const localTime = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
		expect(isDatedAhead(storedMoment(form(localDate, localTime)), now.getTime())).toBe(true);
		// A day-only entry is stored at 00:00 UTC of its date.
		expect(isDatedAhead(storedMoment(form('2026-12-09', '')), now.getTime())).toBe(true);
		expect(isDatedAhead(storedMoment(form('2026-12-08', '')), now.getTime())).toBe(false);
	});
});

describe('entries dated ahead for the writer (NEWS-361)', () => {
	// The ticket's case: 08:00 on Dec 9 in Tokyo, a day-only entry for that day.
	const now = new Date('2026-12-08T23:00:00.000Z');
	const at = '2026-12-09T00:00:00.000Z';
	const shown = (iso: string, timeZone: string, from = now) => showsAt(iso, { now: from, timeZone, locale: 'en-US' });

	it('stores a day-only entry at 00:00 UTC of its date, in every zone', () => {
		expect(storedMoment({ ...emptyEntryForm(now), date: '2026-12-09', time: '' })).toBe(at);
	});

	it('says the time and zone, with the date when it is not today there', () => {
		expect(shown(at, 'Asia/Tokyo')).toBe('9:00 AM GMT+9');
		expect(shown(at, 'America/New_York')).toBe('7:00 PM ET');
		expect(shown(at, 'UTC')).toBe('Wed Dec 9 12:00 AM UTC');
		expect(shown(at, 'America/New_York', new Date('2026-12-08T04:30:00.000Z'))).toBe('Tue Dec 8 7:00 PM ET');
	});
});
