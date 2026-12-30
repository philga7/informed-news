import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { page } from '$app/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import ConnectPage from './ConnectPage.svelte';

/** The page that lets a Claude app in (NEWS-545). */

const ME = { ok: true, user: { id: 'u1', email: 'you@example.com' }, passwordOnly: false };
const ASK = { ok: true, app: 'Claude', returnsTo: 'claude.ai' };
const BACK = 'https://claude.ai/api/mcp/auth_callback?code=c&state=s';

type Reply = { status: number; body: object };
type Replies = { me?: Reply; ask?: Reply; answer?: Reply; login?: Reply };

function open(replies: Replies, query = '?request=signed.text') {
	page.url.href = `http://localhost/shell/connect${query}`;
	const assign = vi.fn();
	vi.stubGlobal('location', { ...window.location, origin: 'http://localhost', assign });
	const mock = installBriefFetchMock(({ url, method }) => {
		const answer = (reply: Reply | undefined, otherwise: object) => jsonResponse(reply?.status ?? 200, reply?.body ?? otherwise);
		if (url === '/api/me') return answer(replies.me, ME);
		if (url === '/api/login') return answer(replies.login, { ok: true });
		if (url === '/api/logout') return jsonResponse(200, { ok: true });
		if (method === 'POST') return answer(replies.answer, { ok: true, redirect: BACK });
		return answer(replies.ask, ASK);
	});
	render(ConnectPage);
	return { mock, assign };
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('letting Claude in (NEWS-545)', () => {
	it.each([
		['Allow', true],
		["Don't allow", false],
	])('says who asks and where the answer goes, and %s sends it there', async (button, allow) => {
		const { mock, assign } = open({});
		await heading('Let Claude read Informed News for you?');
		expect(mock.calls.at(-1)?.url).toBe('/api/me/assistant-connect?request=signed.text');
		expect(screen.getByText('you@example.com')).toBeTruthy();
		expect(screen.getByText('claude.ai').tagName).toBe('STRONG');
		await click(button);
		await waitFor(() => expect(assign).toHaveBeenCalledWith(BACK));
		await heading('Going back to Claude');
		const sent = mock.calls.filter((call) => call.method === 'POST');
		expect(sent.map((call) => call.body)).toEqual([{ request: 'signed.text', account: 'u1', allow }]);
	});

	it('asks a signed-out reader to sign in first, with an email', async () => {
		const replies: Replies = { me: { status: 401, body: { ok: false } } };
		const { mock } = open(replies);
		await heading('Sign in to connect Claude');
		expect(screen.queryByText(/site password/)).toBeNull();
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'pw' } });
		await click('Sign in');
		await screen.findByText('Enter your email.');
		expect(mock.calls.some((call) => call.method === 'POST')).toBe(false);
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'you@example.com' } });
		replies.me = undefined;
		await click('Sign in');
		const title = await heading('Let Claude read Informed News for you?');
		await waitFor(() => expect(document.activeElement).toBe(title));
	});

	it.each([
		{ ok: true, user: null },
		{ ...ME, passwordOnly: true },
	])('asks a site-password session to sign in with an email', async (body) => {
		open({ me: { status: 200, body } });
		await heading('Sign in to connect Claude');
	});

	it('Not you? signs out and asks who it is', async () => {
		const { mock } = open({});
		await heading('Let Claude read Informed News for you?');
		await click('Not you?');
		await heading('Sign in to connect Claude');
		expect(mock.calls.some((call) => call.url === '/api/logout')).toBe(true);
	});

	it.each([
		[410, "This request can't be used"],
		[404, 'Not available for this account yet'],
		[503, "Can't reach the news service"],
	])('says so when the request answers %i', async (status, title) => {
		open({ ask: { status, body: { ok: false } } });
		await heading(title);
		expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
	});

	it('says a page opened without a request has nothing to use, and asks nothing', async () => {
		const { mock } = open({}, '');
		await heading("This request can't be used");
		expect(mock.calls).toHaveLength(0);
	});

	it('coming back to the tab signed out keeps the sign-in form as it is, and replaces an open question', async () => {
		const replies: Replies = { me: { status: 401, body: { ok: false } } };
		const { mock } = open(replies);
		await heading('Sign in to connect Claude');
		const password = screen.getByLabelText('Password');
		password.focus();
		const back = async () => {
			const before = mock.calls.length;
			document.dispatchEvent(new Event('visibilitychange'));
			await waitFor(() => expect(mock.calls.length).toBe(before + 1));
			await new Promise((resolve) => setTimeout(resolve, 0));
		};
		await back();
		expect(document.activeElement).toBe(password);
		cleanup();

		replies.me = undefined;
		render(ConnectPage);
		await heading('Let Claude read Informed News for you?');
		replies.me = { status: 401, body: { ok: false } };
		await back();
		await heading('Sign in to connect Claude');
	});

	it('asks again when another account signed in meanwhile', async () => {
		const { mock, assign } = open({ answer: { status: 409, body: { ok: false } } });
		await heading('Let Claude read Informed News for you?');
		const before = mock.calls.length;
		await click('Allow');
		await waitFor(() => expect(mock.calls.slice(before).map((call) => call.url)).toContain('/api/me'));
		expect(assign).not.toHaveBeenCalled();
	});

	it('keeps the question when the answer does not go through, and moves on when it ran out', async () => {
		const replies: Replies = { answer: { status: 503, body: { ok: false } } };
		const { assign } = open(replies);
		await heading('Let Claude read Informed News for you?');
		await click('Allow');
		expect((await screen.findByRole('alert')).textContent).toBe("That didn't go through. Try again.");
		replies.answer = { status: 410, body: { ok: false } };
		await click('Allow');
		await heading("This request can't be used");
		expect(assign).not.toHaveBeenCalled();
	});
});
