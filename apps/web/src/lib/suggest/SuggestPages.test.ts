import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminNewStoryBody from '$lib/admin/AdminNewStoryBody.svelte';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import AdminSuggestionsBody from './AdminSuggestionsBody.svelte';
import { queueCount } from './queueCount.svelte';
import SuggestionsLine from './SuggestionsLine.svelte';
import SuggestPage from './SuggestPage.svelte';

/** Suggest a story, and the admin's queue (NEWS-522). */

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
	beforeNavigate: vi.fn(),
}));

const THIS_YEAR = new Date().getFullYear();
type Row = Record<string, unknown>;
const row = (over: Row): Row => ({
	id: 'g1', subject: 'The compact', reason: 'It matters.', link: 'https://example.com/a', state: 'waiting',
	sentAt: `${THIS_YEAR}-03-10T17:00:00Z`, answeredAt: null, note: null, storyId: null, ...over,
});

function install(over: { rows?: Row[]; status?: number; refuse?: [number, string]; listFails?: () => boolean } = {}) {
	let rows = over.rows ?? [];
	return installBriefFetchMock(({ url, method, body }) => {
		if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: true });
		if (url === '/api/stories') return jsonResponse(200, { ok: true, stories: [], hidden: [], categories: [] });
		if (url === '/api/admin/stories' && !(over.refuse && method === 'POST')) return method === 'GET' ? jsonResponse(200, { ok: true, counts: {}, stories: [] }) : jsonResponse(201, { ok: true, id: 's1' });
		if (method === 'GET' && /^\/api(\/admin)?\/suggestions$/.test(url)) {
			if (over.listFails?.()) return jsonResponse(503, { ok: false });
			if (over.status) return jsonResponse(over.status, { ok: false });
			const count = (state: string) => rows.filter((item) => item.state === state).length;
			return jsonResponse(200, {
				ok: true, limit: 3, suggestions: rows,
				counts: { waiting: count('waiting'), added: count('added'), declined: count('declined') },
			});
		}
		if (url === '/api/admin/stories' && over.refuse) return jsonResponse(over.refuse[0], { ok: false, error: over.refuse[1] });
		if (method !== 'POST') return jsonResponse(404, { ok: false });
		if (over.refuse) return jsonResponse(over.refuse[0], { ok: false, error: over.refuse[1] });
		const id = url.split('/').at(-2);
		if (url.endsWith('/take-back')) rows = rows.filter((item) => item.id !== id);
		else if (url.endsWith('/decline')) rows = rows.map((item) => (item.id === id ? { ...item, state: 'declined', answeredAt: item.sentAt } : item));
		else rows = [row({ id: 'new', ...(body as object) }), ...rows];
		return jsonResponse(200, { ok: true });
	});
}

const posts = (mock: ReturnType<typeof install>) => mock.calls.filter((call) => call.method === 'POST').map((call) => [call.url, call.body]);

beforeEach(() => {
	page.url.href = 'http://localhost/shell/stories/suggest';
	queueCount.waiting = 0;
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.mocked(goto).mockClear();
});

describe('Suggest a story', () => {
	it('sends the form, clears it and lists the suggestion', async () => {
		const mock = install();
		render(SuggestPage);
		const subject = await screen.findByLabelText('SUBJECT · REQUIRED');
		await fireEvent.click(screen.getByRole('button', { name: 'Send suggestion' }));
		expect(screen.getByRole('alert')).toHaveTextContent('Enter a subject.');
		await fireEvent.input(subject, { target: { value: ' The compact ' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Send suggestion' }));
		expect(await screen.findByText(/^Sent\./)).toBeVisible();
		expect(posts(mock)).toEqual([['/api/suggestions', { subject: 'The compact', reason: null, link: null }]]);
		expect(screen.getByLabelText('SUBJECT · REQUIRED')).toHaveValue('');
		expect(document.querySelector('[data-waiting]')).toHaveTextContent('1 of 3 waiting');
		expect(screen.getByRole('heading', { level: 3, name: 'The compact' })).toBeVisible();
	});

	it('a refusal keeps what was typed', async () => {
		install({ refuse: [422, 'the link must start with http:// or https://'] });
		render(SuggestPage);
		await fireEvent.input(await screen.findByLabelText('SUBJECT · REQUIRED'), { target: { value: 'Typed' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Send suggestion' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('must start with http');
		expect(screen.getByLabelText('SUBJECT · REQUIRED')).toHaveValue('Typed');
	});

	it('with three waiting it cannot send until one is taken back', async () => {
		const mock = install({ rows: ['a', 'b', 'c'].map((id) => row({ id, subject: `Subject ${id}` })) });
		render(SuggestPage);
		const send = await screen.findByRole('button', { name: 'Send suggestion' });
		expect(send).toBeDisabled();
		await fireEvent.click(screen.getByRole('button', { name: 'Take back Subject b' }));
		await waitFor(() => expect(send).toBeEnabled());
		expect(posts(mock)).toEqual([['/api/suggestions/b/take-back', {}]]);
		expect(screen.queryByText('Subject b')).toBeNull();
		expect(screen.getByRole('status')).toHaveTextContent('Taken back.');
		expect(screen.getByRole('heading', { name: 'YOUR SUGGESTIONS' })).toHaveFocus();
	});

	it('shows the answers: Added opens the story, Declined has the note', async () => {
		const answeredAt = `${THIS_YEAR}-03-12T17:00:00Z`;
		install({ rows: [row({ id: 'a', state: 'added', answeredAt, storyId: 's9' }), row({ id: 'b', subject: 'Other', state: 'declined', answeredAt, note: 'Covered.' })] });
		render(SuggestPage);
		expect(await screen.findByRole('link', { name: 'Open the story from The compact' })).toHaveAttribute('href', '/shell/story/s9');
		expect(screen.getByText('sent Mar 10 · added Mar 12')).toBeVisible();
		expect(screen.getByText('sent Mar 10 · answered Mar 12')).toBeVisible();
		expect(screen.getByText('Note: “Covered.”')).toBeVisible();
	});

	it('the password-only sign-in gets no form', async () => {
		install({ status: 403 });
		render(SuggestPage);
		expect(await screen.findByText(/needs an email sign-in/)).toBeVisible();
	});

	it('a list that cannot be read again leaves the page up', async () => {
		let down = false;
		install({ rows: [row({})], listFails: () => down });
		render(SuggestPage);
		const back = await screen.findByRole('button', { name: /^Take back/ });
		down = true;
		await fireEvent.click(back);
		expect(await screen.findByRole('alert')).toHaveTextContent('could not be read again');
		expect(screen.getByLabelText('SUBJECT · REQUIRED')).toBeVisible();
	});
});

describe('the admin’s Suggestions', () => {
	it('approves into New story, and declines with a note', async () => {
		const mock = install({ rows: [{ ...row({}), from: 'Riley' }, { ...row({ id: 'g2', subject: 'Other' }), draftId: 's5' }] });
		render(AdminSuggestionsBody);
		const item = within((await screen.findByRole('heading', { name: 'The compact' })).closest('article')!);
		expect(item.getByText(/^Riley · Mar 10/)).toBeVisible();
		expect(item.getByRole('link', { name: /^Approve/ })).toHaveAttribute('href', '/shell/admin/stories/new?suggestion=g1');
		// One with a draft offers the draft alone.
		const drafted = within(screen.getByRole('heading', { name: 'Other' }).closest('article')!);
		expect(drafted.getByRole('link', { name: 'Open draft' })).toHaveAttribute('href', '/shell/story/s5');
		expect(drafted.queryByRole('button')).toBeNull();
		expect(queueCount.waiting).toBe(2);

		await fireEvent.click(item.getByRole('button', { name: /^Decline/ }));
		expect(posts(mock)).toEqual([]);
		await fireEvent.input(item.getByLabelText('NOTE TO THE READER'), { target: { value: 'Covered.' } });
		await fireEvent.click(item.getByRole('button', { name: 'Decline' }));
		await waitFor(() => expect(screen.queryByRole('heading', { name: 'The compact' })).toBeNull());
		expect(posts(mock)).toEqual([['/api/admin/suggestions/g1/decline', { note: 'Covered.' }]]);
		expect(queueCount.waiting).toBe(1);
		await fireEvent.click(screen.getByRole('button', { name: 'Declined 1' }));
		expect(screen.getByRole('heading', { name: 'The compact' })).toBeVisible();
	});

	it('New story starts from the suggestion and names it when it creates', async () => {
		page.url.href = 'http://localhost/shell/admin/stories/new?suggestion=g1';
		const mock = install({ rows: [{ ...row({}), from: 'Riley' }] });
		render(AdminNewStoryBody);
		expect(await screen.findByLabelText('TITLE · REQUIRED')).toHaveValue('The compact');
		expect(screen.getByLabelText('WATCH INSTRUCTIONS')).toHaveValue('Start from https://example.com/a');
		expect(screen.getByText(/Riley’s suggestion/)).toBeVisible();
		await fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/shell/story/s1'));
		expect(posts(mock)[0][1]).toMatchObject({ title: 'The compact', suggestionId: 'g1' });
	});

	it('a refused decline reads the list again and keeps the reason', async () => {
		const rows = [row({ from: 'Riley' })];
		install({ rows, refuse: [409, 'the suggestion was already answered'] });
		render(AdminSuggestionsBody);
		await fireEvent.click(await screen.findByRole('button', { name: /^Decline The/ }));
		rows.length = 0;
		await fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
		await waitFor(() => expect(screen.queryByRole('heading', { name: 'The compact' })).toBeNull());
		expect(screen.getByRole('alert')).toHaveTextContent('already answered');
	});

	it('New story lets go of a suggestion taken back meanwhile, and keeps the form', async () => {
		page.url.href = 'http://localhost/shell/admin/stories/new?suggestion=g1';
		const rows = [row({ from: 'Riley' })];
		install({ rows, refuse: [409, 'the suggestion was taken back'] });
		render(AdminNewStoryBody);
		await screen.findByText(/Riley’s suggestion/);
		rows.length = 0;
		await fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
		expect(await screen.findByText(/isn’t waiting any more/)).toBeVisible();
		expect(screen.getByRole('alert')).toHaveTextContent('taken back');
		expect(screen.getByLabelText('TITLE · REQUIRED')).toHaveValue('The compact');
	});

	it('New story says when the suggestion is no longer waiting', async () => {
		page.url.href = 'http://localhost/shell/admin/stories/new?suggestion=gone';
		install();
		render(AdminNewStoryBody);
		expect(await screen.findByText(/isn’t waiting any more/)).toBeVisible();
		expect(screen.getByLabelText('TITLE · REQUIRED')).toHaveValue('');
	});

	it('the Home line counts them, and is not drawn at none', () => {
		const { rerender } = render(SuggestionsLine, { waiting: 1 });
		expect(screen.getByText('1 story suggestion is waiting.')).toBeVisible();
		expect(screen.getByRole('link', { name: 'See it' })).toHaveAttribute('href', '/shell/admin/suggestions');
		void rerender({ waiting: 0 });
		return waitFor(() => expect(screen.queryByText(/suggestion/)).toBeNull());
	});
});
