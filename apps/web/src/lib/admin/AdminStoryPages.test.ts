import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import AdminEditStoryBody from './AdminEditStoryBody.svelte';
import AdminNewStoryBody from './AdminNewStoryBody.svelte';
import DraftActions from './DraftActions.svelte';
import { changesOf, emptyForm, formFrom, type EditableStory } from './storyEditClient';

/** The New story and Edit pages and the draft bar (NEWS-522). */

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
	beforeNavigate: vi.fn(),
}));

const STORY: EditableStory = {
	id: 's1',
	title: 'Fed rates',
	status: 'active',
	nowSummary: 'Rates rose.',
	categoryIds: ['law'],
	cadence: 'Weekly, Mondays 9 AM',
	watchInstructions: null,
	kept: ['title'],
	draft: false,
	hub: null,
	agentName: 'Story Desk',
	nextCheckAt: new Date(Date.now() + 3_600_000).toISOString(),
	writers: { e1: 'Story Desk' },
};

const TIMELINE = {
	ok: true, id: 's1', role: 'hub', status: 'active', title: 'Fed rates', nowSummary: 'Rates rose.', nowUpdatedAt: null,
	cadence: null, hubId: null, hubTitle: null, categories: [], private: false, hasAccount: true, followState: null,
	readUpTo: null, lastOpenedAt: null, unchangedNote: null, earlierSummary: null,
	entries: [
		{
			id: 'e1', occurredAt: '2026-12-07T14:00:00.000Z', occurredUntil: null, precision: 'time', label: 'official',
			headline: 'The Fed met', body: null, changes: [], citations: [], tags: [], corrects: null, correctedBy: null,
		},
	],
};

const CATEGORIES = ['law', 'gas', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'].map((id) => ({ id, name: `Cat ${id}`, count: 0 }));

const listed = (over: Record<string, unknown>) => ({
	id: 'x', title: 'x', role: 'hub', status: 'active', visibility: 'shared', draft: false, removed: null, ...over,
});

function install(over: { story?: Partial<EditableStory>; passwordOnly?: boolean; refuse?: [number, string] } = {}) {
	let story = { ...STORY, ...over.story };
	return installBriefFetchMock(({ url, method, body }) => {
		if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: true, passwordOnly: over.passwordOnly });
		if (url === '/api/stories') return jsonResponse(200, { ok: true, stories: [], hidden: [], categories: CATEGORIES });
		if (url === '/api/stories/s1/timeline?ahead=1') return jsonResponse(200, TIMELINE);
		if (method === 'GET' && url === '/api/admin/stories') {
			return jsonResponse(200, {
				ok: true,
				counts: {},
				stories: [
					listed({ id: 'hub1', title: 'Big story' }),
					listed({ id: 'b1', title: 'A branch', role: 'branch' }),
					listed({ id: 'shut', title: 'Shut', status: 'closed' }),
					listed({ id: 'd1', title: 'Draft', visibility: 'private', draft: true }),
				],
			});
		}
		if (method !== 'GET' && over.refuse) return jsonResponse(over.refuse[0], { ok: false, error: over.refuse[1] });
		if (method === 'POST' && url === '/api/admin/stories') return jsonResponse(201, { ok: true, id: 'new-id' });
		if (url === '/api/admin/stories/s1') {
			if (method === 'PATCH') story = { ...story, ...(body as object) };
			return jsonResponse(200, { ok: true, story });
		}
		if (method === 'POST') return jsonResponse(201, { ok: true, id: 'e2', story: { ...story, draft: false } });
		return jsonResponse(404, { ok: false, error: 'not found' });
	});
}

const sent = (mock: ReturnType<typeof install>) =>
	mock.calls.filter((call) => call.method !== 'GET').map((call) => [call.method, call.url, call.body]);

beforeEach(() => {
	page.params.id = 's1';
	page.url.href = 'http://localhost/shell/admin/stories/s1/edit';
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.mocked(goto).mockClear();
});

describe('New story', () => {
	it('creates a draft from the form and goes to its page', async () => {
		const mock = install();
		render(AdminNewStoryBody);
		await fireEvent.input(await screen.findByLabelText('TITLE · REQUIRED'), { target: { value: ' The compact ' } });
		await fireEvent.change(screen.getByLabelText('CHECK SCHEDULE'), { target: { value: 'custom' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
		expect(screen.getByRole('alert')).toHaveTextContent('Say when to check');
		await fireEvent.input(screen.getByLabelText('Custom schedule'), { target: { value: 'Every 6 hours' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Cat law' }));
		await fireEvent.input(screen.getByLabelText('WATCH INSTRUCTIONS'), { target: { value: 'Bill numbers.' } });
		const hub = screen.getByLabelText('PART OF A LARGER STORY');
		// Only open shared stories that are not branches themselves.
		expect(within(hub).getAllByRole('option').map((option) => option.textContent)).toEqual(['No, it stands alone', 'Big story']);
		await fireEvent.change(hub, { target: { value: 'hub1' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/shell/story/new-id'));
		expect(sent(mock)).toEqual([
			['POST', '/api/admin/stories', {
				title: 'The compact', status: 'developing', nowSummary: null, categoryIds: ['law'], cadence: 'Every 6 hours',
				watchInstructions: 'Bill numbers.', hubId: 'hub1',
			}],
		]);
	});

	it('folds a long category list, and shows a refusal', async () => {
		install({ refuse: [409, 'the agent "Claude runner" is off'] });
		render(AdminNewStoryBody);
		const title = await screen.findByLabelText('TITLE · REQUIRED');
		expect(screen.queryByRole('button', { name: 'Cat c8' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: '+ 2 more' }));
		expect(screen.getByRole('button', { name: 'Cat c8' })).toBeVisible();
		await fireEvent.input(title, { target: { value: 'T' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('is off');
		expect(goto).not.toHaveBeenCalled();
	});

	it('the password-only sign-in gets no form', async () => {
		install({ passwordOnly: true });
		render(AdminNewStoryBody);
		expect(await screen.findByText(/needs an email sign-in/)).toBeVisible();
	});
});

describe('Edit story', () => {
	it('says what is kept, and saves only what changed', async () => {
		const mock = install();
		render(AdminEditStoryBody);
		const title = await screen.findByLabelText('TITLE · REQUIRED');
		expect(screen.getByText('EVERYONE SEES THIS')).toBeVisible();
		expect(document.querySelector('[data-kept="title"]')).toHaveTextContent('KEPT: BOTS CAN’T CHANGE IT');
		expect(document.querySelector('[data-kept="cadence"]')).toHaveTextContent('KEPT ONCE YOU CHANGE IT');
		const save = screen.getByRole('button', { name: 'Save details' });
		expect(save).toBeDisabled();
		await fireEvent.input(title, { target: { value: 'Fed and rates' } });
		await fireEvent.change(screen.getByLabelText('CHECK SCHEDULE'), { target: { value: 'Daily, 9 AM' } });
		expect(document.querySelector('[data-schedule-hint]')).toHaveTextContent(/^Takes hold after the next check/);
		await fireEvent.click(save);
		expect(await screen.findByText('Saved.')).toBeVisible();
		expect(sent(mock)).toEqual([['PATCH', '/api/admin/stories/s1', { title: 'Fed and rates', cadence: 'Daily, 9 AM' }]]);
		expect(screen.getByRole('heading', { level: 1, name: 'Fed and rates' })).toBeVisible();
	});

	it('removes an entry with a reason; what was typed in the details stays', async () => {
		const mock = install();
		render(AdminEditStoryBody);
		await fireEvent.input(await screen.findByLabelText('TITLE · REQUIRED'), { target: { value: 'Typed' } });
		const entry = within(document.querySelector<HTMLElement>('[data-entry-id="e1"]')!);
		expect(entry.getByText('Story Desk')).toBeVisible();
		await fireEvent.click(entry.getByRole('button', { name: 'Remove' }));
		await fireEvent.input(entry.getByLabelText('REASON · REQUIRED'), { target: { value: 'Wrong story' } });
		await fireEvent.click(entry.getByRole('button', { name: 'Remove entry' }));
		await waitFor(() => expect(mock.calls.filter((call) => call.url === '/api/admin/stories/s1')).toHaveLength(2));
		expect(sent(mock)).toEqual([['POST', '/api/admin/stories/s1/entries/e1/remove', { reason: 'Wrong story' }]]);
		expect(screen.getByLabelText('TITLE · REQUIRED')).toHaveValue('Typed');
	});

	it('a re-read that fails keeps the page and what was typed, and can be tried again', async () => {
		install();
		render(AdminEditStoryBody);
		await fireEvent.input(await screen.findByLabelText('TITLE · REQUIRED'), { target: { value: 'Typed' } });
		const answers = globalThis.fetch;
		let down = true;
		vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
			down && (init?.method ?? 'GET') === 'GET' ? Promise.reject(new Error('down')) : answers(url, init),
		);
		const entry = within(document.querySelector<HTMLElement>('[data-entry-id="e1"]')!);
		await fireEvent.click(entry.getByRole('button', { name: 'Remove' }));
		await fireEvent.input(entry.getByLabelText('REASON · REQUIRED'), { target: { value: 'Wrong story' } });
		await fireEvent.click(entry.getByRole('button', { name: 'Remove entry' }));
		expect(await screen.findByText(/could not be read again/)).toBeVisible();
		expect(screen.getByLabelText('TITLE · REQUIRED')).toHaveValue('Typed');
		down = false;
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await waitFor(() => expect(screen.queryByText(/could not be read again/)).toBeNull());
		expect(screen.getByLabelText('TITLE · REQUIRED')).toHaveValue('Typed');
	});

	it('a closed story keeps its status, and a story it cannot edit shows the answer', async () => {
		install({ story: { status: 'closed', nextCheckAt: null } });
		render(AdminEditStoryBody);
		expect(await screen.findByLabelText('STATUS · REQUIRED')).toBeDisabled();
		cleanup();
		vi.unstubAllGlobals();
		page.params.id = 'nope';
		install();
		render(AdminEditStoryBody);
		expect(await screen.findByText('not found')).toBeVisible();
	});

	it('a draft can be published from here, and asks first when details are not saved', async () => {
		const mock = install({ story: { draft: true, nextCheckAt: null } });
		const confirm = vi.fn(() => false);
		vi.stubGlobal('confirm', confirm);
		render(AdminEditStoryBody);
		await fireEvent.input(await screen.findByLabelText('TITLE · REQUIRED'), { target: { value: 'Typed' } });
		expect(screen.queryByRole('button', { name: 'Remove story' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
		expect(confirm).toHaveBeenCalled();
		expect(sent(mock)).toEqual([]);
	});
});

describe('the draft bar', () => {
	it('publishes, and discards only after asking', async () => {
		const mock = install({ story: { draft: true } });
		const onPublished = vi.fn();
		render(DraftActions, { storyId: 's1', onPublished });
		expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', '/shell/admin/stories/s1/edit');
		await fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
		await waitFor(() => expect(onPublished).toHaveBeenCalled());
		cleanup();
		render(DraftActions, { storyId: 's1', onPublished });
		await fireEvent.click(screen.getByRole('button', { name: 'Discard…' }));
		expect(sent(mock)).toHaveLength(1);
		await fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/shell/admin/stories'));
		expect(sent(mock).map(([, url]) => url)).toEqual(['/api/admin/stories/s1/publish', '/api/admin/stories/s1/remove']);
	});

	it('shows a refused publish', async () => {
		install({ refuse: [409, 'the larger story was removed'] });
		const onPublished = vi.fn();
		render(DraftActions, { storyId: 's1', onPublished });
		await fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('the larger story was removed');
		expect(onPublished).not.toHaveBeenCalled();
	});
});

describe('the form', () => {
	it('fills from a schedule in other words, and sends nothing when nothing changed', () => {
		const form = formFrom({ ...STORY, cadence: 'every 6 hours' });
		expect([form.schedule, form.custom]).toEqual(['custom', 'every 6 hours']);
		expect(changesOf(form, formFrom({ ...STORY, cadence: 'every 6 hours' }))).toEqual({});
		expect(changesOf({ ...form, schedule: '' }, form)).toEqual({ cadence: null });
		expect(changesOf({ ...emptyForm(), nowSummary: ' ' }, emptyForm())).toEqual({});
	});
});
