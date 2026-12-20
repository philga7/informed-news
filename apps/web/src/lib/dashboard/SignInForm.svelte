<script lang="ts" module>
	import { apiUrl } from '$lib/api/apiUrl';
	import { writeSignedInHint } from '$lib/landing/signedInHint';
	import { statusClass } from '$lib/api/reachability';
	export const SIGN_IN_FAILED = 'Sign in failed. Try again.';
	/** NEWS-462 (Unreachable drawing): a network failure, a 502, 503 or 504, or an offline device; the password was never checked. */
	export const SIGN_IN_NETWORK =
		"Can't reach the news service, so you weren't signed in. Your password wasn't checked. Try again shortly.";
	/** NEWS-465: with Edit topics moved into Admin, this form is the one door for the site password alone. */
	export const SIGN_IN_PASSWORD_ONLY_HINT = 'Leave the email blank to sign in with the site password.';
</script>

<script lang="ts">
	let { onSignedIn }: { onSignedIn: () => void } = $props();

	let email = $state('');
	let password = $state('');
	let busy = $state(false);
	let message = $state<string | null>(null);

	function errorText(body: unknown): string {
		if (typeof body === 'object' && body !== null && 'error' in body) {
			const error = (body as { error: unknown }).error;
			if (typeof error === 'string' && error.trim() !== '') return error;
		}
		return SIGN_IN_FAILED;
	}

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy || password === '') return;
		const trimmed = email.trim();
		busy = true;
		message = null;
		try {
			const response = await fetch(apiUrl('/api/login'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				credentials: 'include',
				// A blank email sends the password alone: the server's site-password sign-in (no `email` key).
				body: JSON.stringify(trimmed === '' ? { password } : { email, password }),
			});
			const body: unknown = await response.json().catch(() => null);
			// A 502, 503 or 504 with no reason from the API is a proxy's answer: the account check never ran.
			// When the API itself gives a reason (for example accounts are off), that reason shows as before.
			if (statusClass(response.status) === 'unreachable' && errorText(body) === SIGN_IN_FAILED) {
				message = SIGN_IN_NETWORK;
				password = '';
				return;
			}
			const refused =
				typeof body === 'object' && body !== null && (body as { ok?: unknown }).ok === false;
			if (response.ok && !refused) {
				// NEWS-457: `/` goes to Home for this browser even when the API is down later.
				writeSignedInHint(true);
				onSignedIn();
				return;
			}
			message = errorText(body);
			password = '';
		} catch {
			// A fetch that throws, online or off: the account check never ran.
			message = SIGN_IN_NETWORK;
			password = '';
		} finally {
			busy = false;
		}
	}
</script>

<form onsubmit={submit}>
	<label>
		Email
		<input type="email" autocomplete="email" aria-describedby="sign-in-email-hint" bind:value={email} />
	</label>
	<p class="hint" id="sign-in-email-hint">{SIGN_IN_PASSWORD_ONLY_HINT}</p>
	<label>
		Password
		<input type="password" autocomplete="current-password" bind:value={password} />
	</label>
	<button type="submit" disabled={busy}>Sign in</button>
	{#if message}
		<p role="alert">{message}</p>
	{/if}
</form>

<style>
	form {
		max-width: 22rem;
	}

	label {
		display: block;
		margin: 0.75rem 0;
		font-size: 0.875rem;
	}

	input {
		display: block;
		box-sizing: border-box;
		width: 100%;
		margin-top: 0.25rem;
		font: inherit;
		color: #e6e2d8;
		background: transparent;
		border: 1px solid #3c414b;
		padding: 0.3rem 0.5rem;
	}

	.hint {
		margin: -0.5rem 0 0.75rem;
		font-size: 0.75rem;
		color: #b7b2a6;
	}

	button {
		font: inherit;
		font-family: var(--font-mono);
		color: #f3efe6;
		background: transparent;
		border: 1px solid #3c414b;
		border-radius: 999px;
		padding: 0.2rem 0.7rem;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.45;
		cursor: default;
	}

	p {
		margin: 0.75rem 0 0;
		color: #b7b2a6;
	}
</style>
