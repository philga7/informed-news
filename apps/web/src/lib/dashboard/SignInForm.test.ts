import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import SignInPage from '../../routes/shell/sign-in/+page.svelte';
import SignInForm, { SIGN_IN_FAILED, SIGN_IN_NETWORK, SIGN_IN_PASSWORD_ONLY_HINT } from './SignInForm.svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
}));

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;

function install(handler: Parameters<typeof installBriefFetchMock>[0]): Mock {
	const mock = installBriefFetchMock(handler);
	active = mock;
	return mock;
}

afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
	vi.mocked(goto).mockClear();
});

async function fill(email: string, password: string): Promise<void> {
	await fireEvent.input(screen.getByLabelText('Email'), { target: { value: email } });
	await fireEvent.input(screen.getByLabelText('Password'), { target: { value: password } });
}

async function submit(): Promise<void> {
	await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

async function flush(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('SignInForm', () => {
	it('has labelled email and password fields', () => {
		render(SignInForm, { onSignedIn: () => {} });
		const email = screen.getByLabelText('Email');
		expect(email).toHaveAttribute('type', 'email');
		expect(email).toHaveAttribute('autocomplete', 'email');
		const password = screen.getByLabelText('Password');
		expect(password).toHaveAttribute('type', 'password');
		expect(password).toHaveAttribute('autocomplete', 'current-password');
	});

	it('posts email and password as typed and calls onSignedIn on 200', async () => {
		const mock = install(() => jsonResponse(200, { ok: true }));
		const onSignedIn = vi.fn();
		render(SignInForm, { onSignedIn });

		await fill('Reader@Example.COM', 'secret');
		await submit();
		await flush();

		expect(mock.calls).toEqual([
			{
				url: '/api/login',
				method: 'POST',
				body: { email: 'Reader@Example.COM', password: 'secret' },
				credentials: 'include',
			},
		]);
		expect(onSignedIn).toHaveBeenCalledTimes(1);
	});

	it('shows the server error on 401, keeps the email and clears the password', async () => {
		install(() => jsonResponse(401, { ok: false, error: 'Invalid email or password' }));
		const onSignedIn = vi.fn();
		render(SignInForm, { onSignedIn });

		await fill('a@b.co', 'wrong');
		await submit();
		await flush();

		expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
		expect(onSignedIn).not.toHaveBeenCalled();
		expect(screen.getByLabelText('Email')).toHaveValue('a@b.co');
		expect(screen.getByLabelText('Password')).toHaveValue('');
	});

	it('shows the server text on 503', async () => {
		install(() => jsonResponse(503, { ok: false, error: 'Accounts are unavailable' }));
		render(SignInForm, { onSignedIn: () => {} });
		await fill('a@b.co', 'pw');
		await submit();
		expect(await screen.findByRole('alert')).toHaveTextContent('Accounts are unavailable');
	});

	it('shows the fallback line when the response has no error text', async () => {
		install(() => jsonResponse(500, { ok: false }));
		render(SignInForm, { onSignedIn: () => {} });
		await fill('a@b.co', 'pw');
		await submit();
		expect(await screen.findByRole('alert')).toHaveTextContent(SIGN_IN_FAILED);
		expect(SIGN_IN_FAILED).toBe('Sign in failed. Try again.');
	});

	it('shows the network line when fetch rejects', async () => {
		install(() => Promise.reject(new TypeError('network')));
		const onSignedIn = vi.fn();
		render(SignInForm, { onSignedIn });
		await fill('a@b.co', 'pw');
		await submit();
		expect(await screen.findByRole('alert')).toHaveTextContent(SIGN_IN_NETWORK);
		expect(SIGN_IN_NETWORK).toBe(
			"Can't reach the news service, so you weren't signed in. Your password wasn't checked. Try again shortly.",
		);
		expect(onSignedIn).not.toHaveBeenCalled();
	});

	it.each([502, 503, 504])('says the service is unreachable on a bare %i (NEWS-462)', async (status) => {
		install(() => new Response('<html>Bad gateway</html>', { status, headers: { 'content-type': 'text/html' } }));
		render(SignInForm, { onSignedIn: () => {} });
		await fill('a@b.co', 'pw');
		await submit();
		expect(await screen.findByRole('alert')).toHaveTextContent(SIGN_IN_NETWORK);
	});

	it('keeps "Sign in failed" for a wrong password and for other server errors, apart from a network failure (NEWS-462)', async () => {
		install(() => jsonResponse(401, { ok: false }));
		render(SignInForm, { onSignedIn: () => {} });
		await fill('a@b.co', 'pw');
		await submit();
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent(SIGN_IN_FAILED);
		expect(alert).not.toHaveTextContent(/Can't reach/);
	});

	it('sends nothing without a password', async () => {
		const mock = install(() => jsonResponse(200, { ok: true }));
		render(SignInForm, { onSignedIn: () => {} });
		await submit();
		await fill('a@b.co', '');
		await submit();
		expect(mock.calls).toEqual([]);
	});

	it('signs in with the site password alone when the email is left blank (NEWS-465)', async () => {
		const mock = install(() => jsonResponse(200, { ok: true }));
		const onSignedIn = vi.fn();
		render(SignInForm, { onSignedIn });

		await fill('   ', 'site-pw');
		await submit();
		await flush();

		expect(mock.calls).toEqual([
			{ url: '/api/login', method: 'POST', body: { password: 'site-pw' }, credentials: 'include' },
		]);
		expect(onSignedIn).toHaveBeenCalledTimes(1);
	});

	it('says under the email field that a blank email uses the site password (NEWS-465)', () => {
		render(SignInForm, { onSignedIn: () => {} });
		expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(SIGN_IN_PASSWORD_ONLY_HINT);
		expect(screen.getByText(SIGN_IN_PASSWORD_ONLY_HINT)).toBeInTheDocument();
	});

	it('sends nothing on a second submit while a request runs', async () => {
		let resolve: (response: Response) => void = () => {};
		const pending = new Promise<Response>((r) => {
			resolve = r;
		});
		const mock = install(() => pending);
		render(SignInForm, { onSignedIn: () => {} });
		await fill('a@b.co', 'pw');
		await submit();
		expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
		await fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')!);
		expect(mock.calls).toHaveLength(1);
		resolve(jsonResponse(200, { ok: true }));
		await flush();
	});
});

describe('sign-in page', () => {
	it('shows the Home and Topics header and the form, and goes to /shell on 200', async () => {
		install(() => jsonResponse(200, { ok: true }));
		render(SignInPage);

		expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/shell');
		expect(screen.getByRole('link', { name: 'Topics' })).toHaveAttribute('href', '/shell/topics');
		expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();

		await fill('a@b.co', 'pw');
		await submit();
		await flush();

		expect(goto).toHaveBeenCalledWith('/shell');
	});
});

function stubHint(): Map<string, string> {
	const map = new Map<string, string>();
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
		removeItem: (k: string) => void map.delete(k),
	} as Storage);
	return map;
}

describe('SignInForm and the signed-in hint (NEWS-457)', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('leaves the hint after a good sign in', async () => {
		const map = stubHint();
		install(() => jsonResponse(200, { ok: true }));
		render(SignInForm, { onSignedIn: () => {} });
		await fill('a@b.c', 'right');
		await submit();
		await flush();
		expect(map.get('informed-news:signed-in')).toBe('true');
	});

	it('leaves no hint after a refusal', async () => {
		const map = stubHint();
		install(() => jsonResponse(401, { ok: false, error: 'Wrong password.' }));
		render(SignInForm, { onSignedIn: () => {} });
		await fill('a@b.c', 'nope');
		await submit();
		await flush();
		expect(map.has('informed-news:signed-in')).toBe(false);
	});
});
