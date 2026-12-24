import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import SignInPage from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

let restore: (() => void) | null = null;

function open(query: string): void {
	page.url.href = `http://localhost/shell/sign-in${query}`;
	const mock = installBriefFetchMock(({ url }) => {
		if (url === '/api/login') return jsonResponse(200, { ok: true });
		return jsonResponse(404, { ok: false });
	});
	restore = mock.restore;
	render(SignInPage);
}

async function signIn(): Promise<void> {
	await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'a@b.c' } });
	await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'pw' } });
	await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

afterEach(() => {
	cleanup();
	restore?.();
	restore = null;
	vi.mocked(goto).mockClear();
	page.url.href = 'http://localhost/shell/sign-in';
});

describe('sign-in return (NEWS-301)', () => {
	it('goes back to the story and entry named by next', async () => {
		open('?next=%2Fshell%2Fstory%2Fs1%3Fentry%3De2%26from%3Dtelegram');
		await signIn();
		await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/shell/story/s1?entry=e2&from=telegram'));
	});

	it('goes back to an old story link (NEWS-506)', async () => {
		open('?next=%2Flatest%2Fworld%2F1');
		await signIn();
		await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/latest/world/1'));
	});

	it('goes home when next is missing or leaves the site', async () => {
		for (const query of ['', '?next=https%3A%2F%2Fevil.example%2Fshell', '?next=%2F%2Fevil.example']) {
			open(query);
			await signIn();
			await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/shell'));
			cleanup();
			restore?.();
			vi.mocked(goto).mockClear();
		}
	});
});
