import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import NewStoryPage from './NewStoryPage.svelte';
import WriteStoryPage from './WriteStoryPage.svelte';
import { localNow, showsAt } from './writeForm';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
	beforeNavigate: vi.fn(),
	replaceState: vi.fn(),
}));

const ME = { ok: true, user: { id: 'u1', email: 'u1@example.com' } };
const STORIES = { ok: true, stories: [], hidden: [], categories: [{ id: 'courts', name: 'Courts', count: 0 }] };

function entry(id: string, partial: Record<string, unknown> = {}) {
	return {
		id,
		occurredAt: '2026-12-07T14:00:00.000Z',
		occurredUntil: null,
		precision: 'time',
		label: 'reported',
		headline: `Headline ${id}`,
		body: null,
		changes: [],
		citations: [{ outlet: 'Reuters', url: 'https://r.example/1' }],
		tags: [],
		corrects: null,
		correctedBy: null,
		...partial,
	};
}

const TIMELINE = {
	ok: true,
	id: 's1',
	role: 'hub',
	status: 'developing',
	title: 'My watch',
	nowSummary: 'Waiting',
	nowUpdatedAt: null,
	cadence: null,
	hubId: null,
	hubTitle: null,
	categories: [],
	private: true,
	hasAccount: true,
	followState: null,
	readUpTo: null,
	lastOpenedAt: null,
	unchangedNote: null,
	earlierSummary: null,
	writable: true,
	entries: [
		entry('e2', { corrects: 'e1', headline: 'Fixed headline' }),
		{ id: 'gone', removed: true, text: 'Removed on 2026-12-07: Posted twice' },
		entry('e1', { correctedBy: 'e2' }),
		entry('e0'),
	],
};

const DETAILS = {
	ok: true,
	story: { id: 's1', title: 'My watch', status: 'developing', nowSummary: 'Waiting', nowUpdatedAt: null, categoryIds: ['courts'] },
};

function install(over: { me?: unknown; details?: [number, unknown]; post?: [number, unknown]; timeline?: () => unknown } = {}) {
	return installBriefFetchMock(({ url, method }) => {
		if (url === '/api/me') return jsonResponse(200, over.me ?? ME);
		if (url === '/api/stories') return jsonResponse(200, STORIES);
		if (url === '/api/my-stories/s1' && method === 'GET') return jsonResponse(...(over.details ?? [200, DETAILS]));
		if (url === '/api/stories/s1/timeline?ahead=1') return jsonResponse(200, over.timeline?.() ?? TIMELINE);
		if (method === 'POST' || method === 'PUT') return jsonResponse(...(over.post ?? [201, { ok: true, id: 'new-id' }]));
		return jsonResponse(404, { ok: false });
	});
}

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.mocked(goto).mockClear();
});

describe('New private story (NEWS-343)', () => {
	it('creates the story with what was typed and goes to its writing screen', async () => {
		page.url.href = 'http://localhost/shell/stories/new';
		const mock = install();
		render(NewStoryPage);
		const title = await screen.findByLabelText('TITLE · REQUIRED');
		const create = screen.getByRole('button', { name: 'Create story' });
		expect(create).toBeDisabled();
		await fireEvent.input(title, { target: { value: 'My filing watch' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Courts' }));
		await fireEvent.click(create);
		await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/shell/story/new-id/write'));
		const sent = mock.calls.find((call) => call.url === '/api/my-stories' && call.method === 'POST');
		expect(sent?.body).toEqual({ title: 'My filing watch', status: 'developing', nowSummary: null, categoryIds: ['courts'] });
	});

	it('the password-only sign-in is told to sign in with an email, with no form', async () => {
		page.url.href = 'http://localhost/shell/stories/new';
		install({ me: { ...ME, passwordOnly: true } });
		render(NewStoryPage);
		expect(await screen.findByText(/needs an email sign-in/)).toBeVisible();
		expect(screen.queryByLabelText('TITLE · REQUIRED')).toBeNull();
	});

	it('shows the server refusal and stays on the page', async () => {
		page.url.href = 'http://localhost/shell/stories/new';
		install({ post: [422, { ok: false, error: 'category nope does not exist' }] });
		render(NewStoryPage);
		await fireEvent.input(await screen.findByLabelText('TITLE · REQUIRED'), { target: { value: 'T' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create story' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('category nope does not exist');
		expect(goto).not.toHaveBeenCalled();
	});
});

describe('Writing screen (NEWS-343)', () => {
	it('draws the header, NOW, Add an entry and the timeline with Correct and Remove on each live entry', async () => {
		page.params.id = 's1';
		page.url.href = 'http://localhost/shell/story/s1/write';
		install();
		render(WriteStoryPage);
		expect(await screen.findByRole('heading', { level: 1, name: 'My watch' })).toBeVisible();
		expect(screen.getByText('PRIVATE')).toBeVisible();
		expect(screen.getByRole('button', { name: 'Edit details' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Remove story' })).toBeVisible();
		expect(screen.getByText('ADD AN ENTRY')).toBeVisible();
		const rows = document.querySelectorAll('[data-write-timeline] article');
		expect(rows).toHaveLength(4);
		const fixed = within(rows[0] as HTMLElement);
		expect(fixed.getByText('Corrects: Headline e1')).toBeVisible();
		expect(fixed.queryByRole('button', { name: 'Correct' })).toBeNull();
		expect(within(rows[1] as HTMLElement).getByText('Removed on 2026-12-07: Posted twice')).toBeVisible();
		expect(within(rows[2] as HTMLElement).getByText('Corrected by a later entry')).toBeVisible();
		const plain = within(rows[3] as HTMLElement);
		expect(plain.getByRole('button', { name: 'Correct' })).toBeVisible();
		expect(plain.getByRole('button', { name: 'Remove' })).toBeVisible();
		expect(plain.getByText('your entry')).toBeVisible();
	});

	it('adds an entry with the typed fields and reloads', async () => {
		page.params.id = 's1';
		page.url.href = 'http://localhost/shell/story/s1/write';
		const mock = install();
		render(WriteStoryPage);
		await fireEvent.input(await screen.findByLabelText('HEADLINE · REQUIRED'), { target: { value: 'A filing' } });
		await fireEvent.input(screen.getByLabelText('WHAT CHANGED'), { target: { value: 'Filed\nServed' } });
		await fireEvent.input(screen.getByLabelText('SOURCE LINK'), { target: { value: 'https://a.example/1' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add entry' }));
		await vi.waitFor(() => expect(mock.calls.some((c) => c.url === '/api/my-stories/s1/entries')).toBe(true));
		const sent = mock.calls.find((c) => c.url === '/api/my-stories/s1/entries')?.body as Record<string, unknown>;
		expect(sent).toMatchObject({
			precision: 'time',
			headline: 'A filing',
			label: 'reported',
			changes: ['Filed', 'Served'],
			sources: [{ url: 'https://a.example/1', label: '' }],
			corrects: null,
		});
		expect(typeof sent.occurredAt).toBe('string');
	});

	it('Correct fills the form from the old entry and sends corrects', async () => {
		page.params.id = 's1';
		page.url.href = 'http://localhost/shell/story/s1/write';
		const mock = install();
		render(WriteStoryPage);
		await screen.findByRole('heading', { level: 1, name: 'My watch' });
		const rows = document.querySelectorAll('[data-write-timeline] article');
		await fireEvent.click(within(rows[3] as HTMLElement).getByRole('button', { name: 'Correct' }));
		expect(await screen.findByText('Correcting: Headline e0')).toBeVisible();
		expect(screen.getByLabelText('HEADLINE · REQUIRED')).toHaveValue('Headline e0');
		await fireEvent.click(screen.getByRole('button', { name: 'Add correction' }));
		await vi.waitFor(() => expect(mock.calls.some((c) => c.url === '/api/my-stories/s1/entries')).toBe(true));
		expect(mock.calls.find((c) => c.url === '/api/my-stories/s1/entries')?.body).toMatchObject({ corrects: 'e0' });
	});

	it('Correct carries the artifacts, keeps the form on a refusal, and Cancel then Correct brings one back (NEWS-517)', async () => {
		page.params.id = 's1';
		page.url.href = 'http://localhost/shell/story/s1/write';
		const report = { id: 'a1', type: 'report', title: 'Report', issuer: 'IAEA', url: 'https://iaea.example/1', date: null, reference: null };
		const filing = { ...report, id: 'a2', title: 'Filing', url: 'https://court.example/2' };
		const refusal = "A source has the same link as one of this entry's artifacts. Leave one of them out.";
		const mock = install({
			post: [422, { ok: false, error: refusal }],
			timeline: () => ({ ...TIMELINE, entries: [entry('e0', { artifacts: [report, filing] })] }),
		});
		render(WriteStoryPage);
		await screen.findByText('Headline e0');
		await fireEvent.click(screen.getByRole('button', { name: 'Correct' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Remove Report' }));
		await fireEvent.input(screen.getByLabelText('HEADLINE · REQUIRED'), { target: { value: 'Typed again' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add correction' }));
		expect(await screen.findByRole('alert')).toHaveTextContent(refusal);
		expect(mock.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ artifactIds: ['a2'], corrects: 'e0' });
		expect(screen.getByLabelText('HEADLINE · REQUIRED')).toHaveValue('Typed again');
		expect(screen.queryByRole('button', { name: 'Remove Report' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Correct' }));
		expect(await screen.findByRole('button', { name: 'Remove Report' })).toBeVisible();
	});

	it('names an artifact removed while the form was open as the form lists it (NEWS-517)', async () => {
		page.params.id = 's1';
		page.url.href = 'http://localhost/shell/story/s1/write';
		const report = { id: 'a1', type: 'report', title: 'Report', issuer: 'IAEA', url: 'https://iaea.example/1', date: null, reference: 'GOV/1' };
		const other = { ...report, id: 'a2', url: 'https://iaea.example/2', reference: 'GOV/2' };
		install({
			post: [422, { ok: false, error: 'An artifact of this entry has been removed.', artifactId: 'a2' }],
			timeline: () => ({ ...TIMELINE, entries: [entry('e0', { artifacts: [report, other] })] }),
		});
		render(WriteStoryPage);
		await screen.findByText('Headline e0');
		await fireEvent.click(screen.getByRole('button', { name: 'Correct' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Add correction' }));
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'The artifact “Report (GOV/2)” has been removed. Remove it from this correction and save again.',
		);
	});

	it('with every artifact left out, the heading goes and the post names none (NEWS-517)', async () => {
		page.params.id = 's1';
		page.url.href = 'http://localhost/shell/story/s1/write';
		const report = { id: 'a1', type: 'report', title: 'Report', issuer: 'IAEA', url: 'https://iaea.example/1', date: null, reference: 'GOV/1' };
		const mock = install({ timeline: () => ({ ...TIMELINE, entries: [entry('e0', { artifacts: [report] })] }) });
		render(WriteStoryPage);
		await screen.findByText('Headline e0');
		await fireEvent.click(screen.getByRole('button', { name: 'Correct' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Remove Report (GOV/1)' }));
		expect(screen.queryByText('ARTIFACTS')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Add correction' }));
		await vi.waitFor(() => expect(mock.calls.some((c) => c.method === 'POST')).toBe(true));
		const sent = mock.calls.find((c) => c.method === 'POST')?.body;
		expect(sent).not.toHaveProperty('artifactIds');
		expect(sent).toMatchObject({ corrects: 'e0', sources: [{ url: 'https://r.example/1', label: 'Reuters' }] });
	});

	it('Remove asks for a reason on that row before sending', async () => {
		page.params.id = 's1';
		page.url.href = 'http://localhost/shell/story/s1/write';
		const mock = install({ post: [200, { ok: true, id: 'e0', outcome: 'removed' }] });
		render(WriteStoryPage);
		await screen.findByRole('heading', { level: 1, name: 'My watch' });
		const row = within(document.querySelectorAll('[data-write-timeline] article')[3] as HTMLElement);
		await fireEvent.click(row.getByRole('button', { name: 'Remove' }));
		await fireEvent.click(row.getByRole('button', { name: 'Remove entry' }));
		expect(await row.findByRole('alert')).toHaveTextContent('Give a reason.');
		expect(mock.calls.some((c) => c.url.endsWith('/remove'))).toBe(false);
		await fireEvent.input(row.getByLabelText('REASON · REQUIRED'), { target: { value: 'Wrong story' } });
		await fireEvent.click(row.getByRole('button', { name: 'Remove entry' }));
		await vi.waitFor(() => expect(mock.calls.some((c) => c.url === '/api/my-stories/s1/entries/e0/remove')).toBe(true));
		expect(mock.calls.find((c) => c.url.endsWith('/e0/remove'))?.body).toEqual({ reason: 'Wrong story' });
	});

	it('another user, or the admin, sees the server answer and no form', async () => {
		page.params.id = 's1';
		page.url.href = 'http://localhost/shell/story/s1/write';
		install({ details: [403, { ok: false, error: 'only the owner can change a private story' }] });
		render(WriteStoryPage);
		expect(await screen.findByText('only the owner can change a private story')).toBeVisible();
		expect(screen.queryByText('ADD AN ENTRY')).toBeNull();
	});
});

describe('Entries dated ahead on the writing screen (NEWS-361)', () => {
	// 08:00 on Dec 9 in Tokyo: a day-only entry for Dec 9 is stored an hour after now.
	const NOW = new Date('2026-12-08T23:00:00.000Z');
	const AT = '2026-12-09T00:00:00.000Z';
	const AHEAD = entry('ahead', { occurredAt: AT, precision: 'day', headline: 'Dated ahead' });
	const mark = () => `shows at ${showsAt(AT, { now: NOW })}`;
	const row = (id: string) => document.querySelector(`[data-write-timeline] [data-entry-id="${id}"]`) as HTMLElement;

	async function open(timeline: () => unknown) {
		vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
		page.params.id = 's1';
		page.url.href = 'http://localhost/shell/story/s1/write';
		const mock = install({ timeline });
		render(WriteStoryPage);
		await screen.findByRole('heading', { level: 1, name: 'My watch' });
		return mock;
	}

	it('lists them with the others, marked with when they show, with Correct and Remove', async () => {
		const mock = await open(() => ({ ...TIMELINE, entries: [AHEAD, ...TIMELINE.entries] }));
		expect([...document.querySelectorAll('[data-write-timeline] article')].map((el) => el.getAttribute('data-entry-id'))).toEqual([
			'ahead', 'e2', 'gone', 'e1', 'e0',
		]);
		expect(within(row('ahead')).getByText(mark())).toBeVisible();
		expect(screen.getAllByText(/shows at/)).toHaveLength(1);
		expect(within(row('ahead')).getByRole('button', { name: 'Remove' })).toBeVisible();
		await fireEvent.click(within(row('ahead')).getByRole('button', { name: 'Correct' }));
		expect(await screen.findByText('Correcting: Dated ahead')).toBeVisible();
		expect(screen.getByLabelText('HEADLINE · REQUIRED')).toHaveValue('Dated ahead');
		// Reading the screen writes nothing: no read place, no opened time.
		expect(mock.calls.every((call) => call.method === 'GET')).toBe(true);
	});

	it('drops the mark once its time comes, with no reload', async () => {
		const mock = await open(() => ({ ...TIMELINE, entries: [AHEAD, ...TIMELINE.entries] }));
		const reads = () => mock.calls.filter((call) => call.url.includes('/timeline')).length;
		expect(reads()).toBe(1);
		vi.advanceTimersByTime(59 * 60 * 1000);
		await tick();
		expect(within(row('ahead')).getByText(mark())).toBeVisible();
		vi.advanceTimersByTime(60 * 1000);
		await tick();
		expect(screen.queryByText(/shows at/)).toBeNull();
		expect(within(row('ahead')).getByRole('button', { name: 'Correct' })).toBeVisible();
		expect(reads()).toBe(1);
	});

	it('says after Save that it is listed below and when it shows, until that entry is removed', async () => {
		// A minute ahead is allowed in every zone, so this runs whatever the test zone is.
		const soon = new Date(NOW.getTime() + 60_000);
		const { time } = localNow(soon);
		const saved = entry('new-id', { occurredAt: soon.toISOString(), headline: 'Dated ahead' });
		let entries: unknown[] = [saved, ...TIMELINE.entries];
		const mock = await open(() => ({ ...TIMELINE, entries }));
		await fireEvent.input(screen.getByLabelText('HEADLINE · REQUIRED'), { target: { value: 'Dated ahead' } });
		await fireEvent.input(screen.getByLabelText(/^TIME/), { target: { value: time } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add entry' }));
		const at = showsAt(soon.toISOString(), { now: NOW });
		const note = `Saved. It is dated ahead: it is listed below and shows at ${at}.`;
		expect(await screen.findByRole('status')).toHaveTextContent(note);
		expect(within(row('new-id')).getByText(`shows at ${at}`)).toBeVisible();
		expect(mock.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ occurredAt: soon.toISOString(), precision: 'time' });

		async function remove(id: string): Promise<void> {
			await fireEvent.click(within(row(id)).getByRole('button', { name: 'Remove' }));
			await fireEvent.input(within(row(id)).getByLabelText('REASON · REQUIRED'), { target: { value: 'Wrong day' } });
			entries = entries.map((item) =>
				(item as { id: string }).id === id ? { id, removed: true, text: `Removed ${id}` } : item,
			);
			await fireEvent.click(within(row(id)).getByRole('button', { name: 'Remove entry' }));
			expect(await screen.findByText(`Removed ${id}`)).toBeVisible();
		}
		await remove('e0');
		expect(screen.getByRole('status')).toHaveTextContent(note);
		await remove('new-id');
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('Correct can keep the date of an entry dated ahead, also where that date has not begun', async () => {
		const mock = await open(() => ({ ...TIMELINE, entries: [AHEAD, ...TIMELINE.entries] }));
		await fireEvent.click(within(row('ahead')).getByRole('button', { name: 'Correct' }));
		await screen.findByText('Correcting: Dated ahead');
		await fireEvent.input(screen.getByLabelText('HEADLINE · REQUIRED'), { target: { value: 'Fixed' } });
		await fireEvent.submit(screen.getByLabelText('HEADLINE · REQUIRED').closest('form')!);
		await vi.waitFor(() => expect(mock.calls.some((c) => c.method === 'POST')).toBe(true));
		expect(mock.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ occurredAt: '2026-12-09', corrects: 'ahead' });
	});

	it('a slow earlier reload does not drop the entry just saved', async () => {
		let entries: unknown[] = TIMELINE.entries;
		await open(() => ({ ...TIMELINE, entries }));
		const quick = globalThis.fetch;
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		let reloads = 0;
		let slowDone = false;
		vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
			const response = await quick(...args);
			if (String(args[0]).includes('/timeline') && ++reloads === 1) {
				await held;
				slowDone = true;
			}
			return response;
		});
		await fireEvent.click(within(row('e0')).getByRole('button', { name: 'Remove' }));
		await fireEvent.input(within(row('e0')).getByLabelText('REASON · REQUIRED'), { target: { value: 'Wrong day' } });
		await fireEvent.click(within(row('e0')).getByRole('button', { name: 'Remove entry' }));
		await vi.waitFor(() => expect(reloads).toBe(1));

		entries = [entry('new-id', { headline: 'Just saved' }), ...entries];
		await fireEvent.input(screen.getByLabelText('HEADLINE · REQUIRED'), { target: { value: 'Just saved' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add entry' }));
		await vi.waitFor(() => expect(row('new-id')).not.toBeNull());
		release();
		await vi.waitFor(() => expect(slowDone).toBe(true));
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(row('new-id')).not.toBeNull();
	});

	it('a day-only entry for today: 8:00 AM in Tokyo says 9:00 AM; a zone where it is still Dec 8 refuses it', async () => {
		const mock = await open(() => ({ ...TIMELINE, entries: [AHEAD, ...TIMELINE.entries] }));
		await fireEvent.input(screen.getByLabelText('HEADLINE · REQUIRED'), { target: { value: 'Dated ahead' } });
		await fireEvent.input(screen.getByLabelText('DATE · REQUIRED'), { target: { value: '2026-12-09' } });
		await fireEvent.input(screen.getByLabelText(/^TIME/), { target: { value: '' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add entry' }));
		if (NOW.getDate() !== 9) {
			expect(await screen.findByText('That date is in the future.')).toBeVisible();
			return;
		}
		expect(await screen.findByRole('status')).toHaveTextContent(`shows at ${showsAt(AT, { now: NOW })}.`);
		expect(mock.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ occurredAt: '2026-12-09', precision: 'day' });
	});
});
