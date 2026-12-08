import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import NewStoryPage from './NewStoryPage.svelte';
import WriteStoryPage from './WriteStoryPage.svelte';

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

function install(over: { me?: unknown; details?: [number, unknown]; post?: [number, unknown] } = {}) {
	return installBriefFetchMock(({ url, method }) => {
		if (url === '/api/me') return jsonResponse(200, over.me ?? ME);
		if (url === '/api/stories') return jsonResponse(200, STORIES);
		if (url === '/api/my-stories/s1' && method === 'GET') return jsonResponse(...(over.details ?? [200, DETAILS]));
		if (url === '/api/stories/s1/timeline') return jsonResponse(200, TIMELINE);
		if (method === 'POST' || method === 'PUT') return jsonResponse(...(over.post ?? [201, { ok: true, id: 'new-id' }]));
		return jsonResponse(404, { ok: false });
	});
}

afterEach(() => {
	cleanup();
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
